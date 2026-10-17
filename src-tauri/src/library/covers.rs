//! Managed immutable artwork. SQLite owns references; staging owns new files
//! until commit. No caller-supplied path is ever used to serve an image.
use super::scan::{canonical, check_cancel, io_error, is_link, ScanPreview};
use image::{ImageFormat, ImageReader};
use lofty::{config::ParseOptions, file::TaggedFileExt, picture::PictureType, probe::Probe};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{Cursor, Read, Write},
    path::{Path, PathBuf},
    sync::{atomic::AtomicBool, Mutex, OnceLock},
};
use tauri::Manager;

pub const MAX_BYTES: usize = 10 * 1024 * 1024;
const MAX_PIXELS: u64 = 16_000_000;
// Extraction runs outside LibraryState.mutation. Collectors must retain files
// owned by a live batch, including when another window saves/removes a track.
fn active_stages() -> &'static Mutex<HashSet<PathBuf>> {
    static ACTIVE: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();
    ACTIVE.get_or_init(Mutex::default)
}
pub fn directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(super::store::storage)?
        .join("library-covers"))
}
pub fn path(directory: &Path, key: &str) -> Result<PathBuf, String> {
    let id = key
        .strip_suffix(".jpg")
        .or_else(|| key.strip_suffix(".png"))
        .ok_or("[permission] 非法封面标识")?;
    uuid::Uuid::parse_str(id).map_err(|_| "[permission] 非法封面标识")?;
    if id.len() != 36 {
        return Err("[permission] 非法封面标识".into());
    }
    Ok(directory.join(key))
}
pub fn normalize(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if bytes.len() > MAX_BYTES {
        return Err("[unsupported] 封面超过 10 MiB".into());
    }
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(io_error)?;
    if !matches!(reader.format(), Some(ImageFormat::Jpeg | ImageFormat::Png)) {
        return Err("[unsupported] 封面仅支持 JPEG/PNG".into());
    }
    let (width, height) = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(io_error)?
        .into_dimensions()
        .map_err(|_| "[invalid_response] 无法读取封面尺寸")?;
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err("[unsupported] 封面超过 1600 万像素".into());
    }
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(width);
    limits.max_image_height = Some(height);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|_| "[invalid_response] 封面图片损坏")?;
    let mut output = Cursor::new(Vec::new());
    image
        .thumbnail(500, 500)
        .to_rgb8()
        .write_to(&mut output, ImageFormat::Jpeg)
        .map_err(|_| "[storage] 无法生成封面缩略图")?;
    Ok(output.into_inner())
}
fn read_image(path: &Path) -> Result<Vec<u8>, String> {
    let metadata = fs::symlink_metadata(path).map_err(io_error)?;
    if is_link(&metadata) || !metadata.is_file() {
        return Err("[permission] 封面必须是普通图片文件".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(io_error)?
        .take((MAX_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(io_error)?;
    normalize(&bytes)
}
pub fn write(directory: &Path, bytes: &[u8]) -> Result<String, String> {
    fs::create_dir_all(directory).map_err(io_error)?;
    if is_link(&fs::symlink_metadata(directory).map_err(io_error)?) {
        return Err("[permission] 封面目录不能是链接".into());
    }
    let key = format!("{}.jpg", uuid::Uuid::new_v4());
    let target = path(directory, &key)?;
    let temporary = target.with_extension("tmp");
    let result = (|| {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(io_error)?;
        file.write_all(bytes).map_err(io_error)?;
        file.sync_all().map_err(io_error)?;
        drop(file);
        fs::rename(&temporary, &target).map_err(io_error)?;
        Ok(key)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}
pub fn manual(directory: &Path, selected: &Path) -> Result<(String, Staged), String> {
    // Check the chooser's original entry before canonicalization as well.
    let bytes = read_image(selected)?;
    let mut staged = Staged {
        directory: directory.to_path_buf(),
        keys: Vec::new(),
        committed: false,
    };
    let key = staged.add(&bytes)?;
    Ok((key, staged))
}

pub struct Staged {
    directory: PathBuf,
    keys: Vec<String>,
    committed: bool,
}
impl Staged {
    fn add(&mut self, bytes: &[u8]) -> Result<String, String> {
        // Register before a collector can see the final file or its tmp.
        let mut active = active_stages().lock().map_err(super::store::storage)?;
        let key = write(&self.directory, bytes)?;
        active.insert(path(&self.directory, &key)?);
        self.keys.push(key.clone());
        Ok(key)
    }
    pub fn commit(&mut self) {
        self.committed = true;
    }
}
impl Drop for Staged {
    fn drop(&mut self) {
        let mut active = active_stages()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        for key in &self.keys {
            if let Ok(path) = path(&self.directory, key) {
                if !self.committed {
                    let _ = fs::remove_file(&path);
                }
                active.remove(&path);
            }
        }
    }
}
fn sidecars(directory: &Path) -> Result<HashMap<String, Vec<PathBuf>>, String> {
    let mut index: HashMap<String, Vec<PathBuf>> = HashMap::new();
    for entry in fs::read_dir(directory).map_err(io_error)? {
        let entry = entry.map_err(io_error)?;
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if [".jpg", ".jpeg", ".png"]
            .iter()
            .any(|extension| name.ends_with(extension))
        {
            let metadata = fs::symlink_metadata(entry.path()).map_err(io_error)?;
            if metadata.is_file() && !is_link(&metadata) {
                index.entry(name).or_default().push(entry.path());
            }
        }
    }
    Ok(index)
}
pub fn extract(
    audio: &Path,
    index: &HashMap<String, Vec<PathBuf>>,
) -> (Option<(Vec<u8>, &'static str)>, usize) {
    let mut warnings = 0;
    match Probe::open(audio).and_then(|probe| {
        probe
            .options(ParseOptions::new().read_cover_art(true))
            .read()
    }) {
        Ok(tagged) => {
            let mut pictures: Vec<_> = tagged
                .tags()
                .iter()
                .flat_map(|tag| tag.pictures())
                .collect();
            pictures.sort_by_key(|picture| picture.pic_type() != PictureType::CoverFront);
            for picture in pictures {
                match normalize(picture.data()) {
                    Ok(bytes) => return (Some((bytes, "embedded")), warnings),
                    Err(_) => warnings += 1,
                }
            }
        }
        Err(_) => warnings += 1,
    }
    let stem = audio
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    for name in [stem.as_str(), "cover", "folder"] {
        for extension in ["jpg", "jpeg", "png"] {
            if let Some(paths) = index.get(&format!("{name}.{extension}")) {
                if paths.len() != 1 {
                    warnings += 1;
                    continue;
                }
                match read_image(&paths[0]) {
                    Ok(bytes) => return (Some((bytes, "sidecar")), warnings),
                    Err(_) => warnings += 1,
                }
            }
        }
    }
    (None, warnings)
}
pub fn stage(
    preview: &mut ScanPreview,
    directory: PathBuf,
    protected: &HashSet<String>,
    cancelled: &AtomicBool,
) -> Result<Staged, String> {
    let mut staged = Staged {
        directory,
        keys: Vec::new(),
        committed: false,
    };
    let mut indexes = HashMap::new();
    let mut total_bytes = 0;
    for candidate in &mut preview.candidates {
        check_cancel(cancelled)?;
        if protected.contains(&candidate.path_key) {
            continue;
        }
        let audio = Path::new(&candidate.canonical_path);
        let parent = audio.parent().ok_or("[permission] 曲目目录无效")?;
        if !indexes.contains_key(parent) {
            indexes.insert(parent.to_path_buf(), sidecars(parent)?);
        }
        let (image, warnings) = extract(audio, &indexes[parent]);
        candidate.cover_warning_count = warnings;
        if let Some((bytes, source)) = image {
            total_bytes += bytes.len();
            if total_bytes > 256 * 1024 * 1024 {
                return Err("[storage] 本批封面超过 256 MiB，请分批导入".into());
            }
            let key = staged.add(&bytes)?;
            candidate.cover_key = Some(key);
            candidate.cover_source = source.to_string();
        }
    }
    check_cancel(cancelled)?;
    Ok(staged)
}
pub fn readable(directory: &Path, key: &str) -> Result<PathBuf, String> {
    let target = path(directory, key)?;
    let metadata = fs::symlink_metadata(&target).map_err(io_error)?;
    if !metadata.is_file() || is_link(&metadata) {
        return Err("[permission] 封面不是普通文件".into());
    }
    let (resolved, _) = canonical(&target)?;
    let (root, _) = canonical(directory)?;
    if resolved.parent() != Some(root.as_path()) {
        return Err("[permission] 封面超出了管理目录".into());
    }
    Ok(resolved)
}

/// Recover an omitted cover lazily when the track is played. Staging keeps a
/// failed database write from leaving an unreferenced thumbnail behind.
pub fn recover(
    audio: &str,
    directory: PathBuf,
) -> Result<Option<(String, &'static str, Staged)>, String> {
    let audio = super::asset::readable(audio)?;
    let index = sidecars(audio.parent().ok_or("[permission] 音频目录无效")?)?;
    let (cover, _) = extract(&audio, &index);
    let Some((bytes, source)) = cover else {
        return Ok(None);
    };
    let mut staged = Staged {
        directory,
        keys: Vec::new(),
        committed: false,
    };
    let key = staged.add(&bytes)?;
    Ok(Some((key, source, staged)))
}
pub fn collect(directory: &Path, referenced: &HashSet<String>) -> Result<(), String> {
    let active = active_stages().lock().map_err(super::store::storage)?;
    if let Ok(metadata) = fs::symlink_metadata(directory) {
        if is_link(&metadata) {
            return Err("[permission] 封面目录不能是链接".into());
        }
    }
    let entries = match fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(io_error(error)),
    };
    for entry in entries {
        let entry = entry.map_err(io_error)?;
        let key = entry.file_name().to_string_lossy().into_owned();
        let png_key = if key.ends_with(".tmp") {
            key.replace(".tmp", ".png")
        } else {
            key.clone()
        };
        if path(directory, &png_key).is_ok_and(|path| !active.contains(&path))
            && !referenced.contains(&png_key)
        {
            let metadata = fs::symlink_metadata(entry.path()).map_err(io_error)?;
            if metadata.is_file() && !is_link(&metadata) {
                fs::remove_file(entry.path()).map_err(io_error)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::{
        store,
        test_support::{database, staged, wav, Folder},
        ScanTasks,
    };
    fn png(color: u8, width: u32, height: u32) -> Vec<u8> {
        let mut output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(
            width,
            height,
            image::Rgb([color, 0, 0]),
        ))
        .write_to(&mut output, ImageFormat::Png)
        .unwrap();
        output.into_inner()
    }
    #[test]
    fn image_limits_validation_and_thumbnail_dimensions() {
        let bytes = normalize(&png(10, 1200, 600)).unwrap();
        assert_eq!(image::load_from_memory(&bytes).unwrap().width(), 500);
        assert_eq!(image::load_from_memory(&bytes).unwrap().height(), 250);
        assert!(normalize(b"not an image").is_err());
        assert!(normalize(&vec![0; MAX_BYTES + 1])
            .unwrap_err()
            .contains("10 MiB"));
        assert!(normalize(&png(1, 4001, 4000)).unwrap_err().contains("1600"));
    }
    #[test]
    fn mp3_front_apic_precedes_back_and_sidecar() {
        use lofty::{
            config::WriteOptions,
            picture::{MimeType, Picture},
            tag::{Tag, TagExt, TagType},
        };
        let folder = Folder::new();
        let audio = folder.0.join("带封面.mp3");
        let mut frames = vec![0; 417 * 20];
        for frame in frames.chunks_mut(417) {
            frame[..4].copy_from_slice(&[0xff, 0xfb, 0x90, 0]);
        }
        fs::write(&audio, frames).unwrap();
        let mut tag = Tag::new(TagType::Id3v2);
        tag.push_picture(
            Picture::unchecked(png(10, 20, 20))
                .pic_type(PictureType::CoverBack)
                .mime_type(MimeType::Png)
                .build(),
        );
        tag.push_picture(
            Picture::unchecked(png(200, 20, 20))
                .pic_type(PictureType::CoverFront)
                .mime_type(MimeType::Png)
                .build(),
        );
        tag.save_to_path(&audio, WriteOptions::default()).unwrap();
        fs::write(folder.0.join("cover.jpg"), b"corrupt").unwrap();
        let (image, warnings) = extract(&audio, &sidecars(&folder.0).unwrap());
        let (bytes, source) = image.unwrap();
        assert_eq!(source, "embedded");
        assert_eq!(warnings, 0);
        assert_eq!(
            image::load_from_memory(&bytes)
                .unwrap()
                .to_rgb8()
                .get_pixel(0, 0)[0],
            200
        );
    }
    #[test]
    fn sidecars_use_track_then_cover_then_folder_and_skip_corruption() {
        let folder = Folder::new();
        let audio = folder.0.join("中文 Track.wav");
        wav(&audio);
        fs::write(folder.0.join("FOLDER.PNG"), png(10, 20, 20)).unwrap();
        fs::write(folder.0.join("cover.png"), png(20, 20, 20)).unwrap();
        fs::write(folder.0.join("中文 tRACK.PnG"), png(30, 20, 20)).unwrap();
        let index = sidecars(&folder.0).unwrap();
        let (image, _) = extract(&audio, &index);
        assert_eq!(
            image::load_from_memory(&image.unwrap().0)
                .unwrap()
                .to_rgb8()
                .get_pixel(0, 0)[0],
            30
        );
        fs::write(folder.0.join("中文 tRACK.PnG"), b"bad").unwrap();
        let (image, warnings) = extract(&audio, &index);
        assert_eq!(warnings, 1);
        assert_eq!(
            image::load_from_memory(&image.unwrap().0)
                .unwrap()
                .to_rgb8()
                .get_pixel(0, 0)[0],
            20
        );
    }
    #[test]
    fn no_cover_is_none_and_cancelled_staging_creates_nothing() {
        let folder = Folder::new();
        wav(&folder.0.join("song.wav"));
        assert!(extract(&folder.0.join("song.wav"), &HashMap::new())
            .0
            .is_none());
        let mut preview = staged(&folder.0);
        let target = folder.0.join("managed");
        assert!(stage(
            &mut preview,
            target.clone(),
            &HashSet::new(),
            &AtomicBool::new(true)
        )
        .is_err());
        assert!(!target.exists());
    }
    #[test]
    fn rollback_drop_and_reference_collection_preserve_only_owned_live_files() {
        let folder = Folder::new();
        wav(&folder.0.join("song.wav"));
        fs::write(folder.0.join("cover.png"), png(20, 20, 20)).unwrap();
        let target = folder.0.join("managed");
        let mut preview = staged(&folder.0);
        let staged = stage(
            &mut preview,
            target.clone(),
            &HashSet::new(),
            &AtomicBool::new(false),
        )
        .unwrap();
        let key = preview.candidates[0].cover_key.clone().unwrap();
        assert!(path(&target, &key).unwrap().exists());
        // A concurrent list/edit collector must not delete an uncommitted batch.
        collect(&target, &HashSet::new()).unwrap();
        assert!(path(&target, &key).unwrap().exists());
        drop(staged);
        assert!(!path(&target, &key).unwrap().exists());
        let keep = write(&target, &png(30, 20, 20)).unwrap();
        let orphan = write(&target, &png(40, 20, 20)).unwrap();
        fs::write(target.join("user.png"), b"not managed").unwrap();
        collect(&target, &HashSet::from([keep.clone()])).unwrap();
        assert!(path(&target, &keep).unwrap().exists());
        assert!(!path(&target, &orphan).unwrap().exists());
        assert!(target.join("user.png").exists());
        assert!(path(&target, "../escape.png").is_err());
    }

    #[test]
    fn live_batches_survive_concurrent_collection_until_rollback_or_commit() {
        let folder = Folder::new();
        wav(&folder.0.join("song.wav"));
        fs::write(folder.0.join("cover.png"), png(1, 20, 20)).unwrap();
        let target = folder.0.join("managed");
        let mut first = staged(&folder.0);
        let mut second = staged(&folder.0);
        let batch_a = stage(
            &mut first,
            target.clone(),
            &HashSet::new(),
            &AtomicBool::new(false),
        )
        .unwrap();
        let mut batch_b = stage(
            &mut second,
            target.clone(),
            &HashSet::new(),
            &AtomicBool::new(false),
        )
        .unwrap();
        let key_a = first.candidates[0].cover_key.clone().unwrap();
        let key_b = second.candidates[0].cover_key.clone().unwrap();
        let collector_root = target.clone();
        std::thread::spawn(move || collect(&collector_root, &HashSet::new()).unwrap())
            .join()
            .unwrap();
        assert!(path(&target, &key_a).unwrap().exists());
        assert!(path(&target, &key_b).unwrap().exists());
        drop(batch_a);
        batch_b.commit();
        drop(batch_b);
        collect(&target, &HashSet::from([key_b.clone()])).unwrap();
        assert!(!path(&target, &key_a).unwrap().exists());
        assert!(path(&target, &key_b).unwrap().exists());
    }
    #[test]
    fn manual_selection_is_protected_until_registered_and_removed_on_failure() {
        let folder = Folder::new();
        let selected = folder.0.join("selected.png");
        fs::write(&selected, png(10, 600, 400)).unwrap();
        let directory = folder.0.join("managed");
        let (key, batch) = manual(&directory, &selected).unwrap();
        collect(&directory, &HashSet::new()).unwrap();
        let target = readable(&directory, &key).unwrap();
        assert_eq!(image::image_dimensions(&target).unwrap(), (500, 333));
        drop(batch);
        assert!(!target.exists());
        assert!(selected.exists());
        fs::write(&selected, b"broken image").unwrap();
        assert!(manual(&directory, &selected).is_err());
        assert_eq!(fs::read_dir(&directory).unwrap().count(), 0);
    }
    #[test]
    fn manual_cover_survives_rescan_and_is_independent_of_metadata_edits() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("song.wav"));
            let pool = database().await;
            let tasks = ScanTasks::default();
            let registration = tasks.begin("main", "cover").unwrap();
            store::import(&pool, &staged(&folder.0), &registration, |_| Ok(()))
                .await
                .unwrap();
            let track = store::list(&pool).await.unwrap().tracks.remove(0);
            let input = store::MetadataInput {
                title: track.title.clone(),
                artists: track.artists.clone(),
                album: track.album.clone(),
            };
            let updated = store::update_metadata_cover(&pool, &track.id, input, Some("manual.png"))
                .await
                .unwrap();
            assert!(updated.cover_edited);
            assert_eq!(updated.cover_source, "manual");
            let edited: i64 = sqlx::query_scalar("SELECT metadata_edited FROM music_local_track")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(edited, 0);
            let tasks = ScanTasks::default();
            let registration = tasks.begin("main", "rescan").unwrap();
            store::import(&pool, &staged(&folder.0), &registration, |_| Ok(()))
                .await
                .unwrap();
            let track = store::find(&pool, &track.id).await.unwrap();
            assert_eq!(track.cover_key.as_deref(), Some("manual.png"));
            sqlx::raw_sql("CREATE TRIGGER reject_cover BEFORE UPDATE OF cover_key ON music_local_track BEGIN SELECT RAISE(ABORT,'fail'); END;").execute(&pool).await.unwrap();
            assert!(store::update_metadata_cover(
                &pool,
                &track.id,
                store::MetadataInput {
                    title: "changed".into(),
                    artists: vec![],
                    album: None
                },
                Some("replacement.png")
            )
            .await
            .is_err());
            let retained = store::find(&pool, &track.id).await.unwrap();
            assert_eq!(retained.title, track.title);
            assert_eq!(retained.cover_key, track.cover_key);
        });
    }
    #[test]
    fn auto_cover_persists_and_protected_paths_skip_extraction() {
        tauri::async_runtime::block_on(async {
            let folder = Folder::new();
            wav(&folder.0.join("song.wav"));
            fs::write(folder.0.join("cover.png"), png(30, 20, 20)).unwrap();
            let pool = database().await;
            let mut preview = staged(&folder.0);
            let directory = folder.0.join("managed");
            let mut batch = stage(
                &mut preview,
                directory.clone(),
                &HashSet::new(),
                &AtomicBool::new(false),
            )
            .unwrap();
            let tasks = ScanTasks::default();
            let registration = tasks.begin("main", "auto").unwrap();
            store::import(&pool, &preview, &registration, |_| Ok(()))
                .await
                .unwrap();
            batch.commit();
            let track = store::list(&pool).await.unwrap().tracks.remove(0);
            assert_eq!(track.cover_source, "sidecar");
            assert!(!track.cover_edited);
            assert!(readable(&directory, track.cover_key.as_deref().unwrap()).is_ok());
            let protected = HashSet::from([preview.candidates[0].path_key.clone()]);
            let mut preview = staged(&folder.0);
            let _batch =
                stage(&mut preview, directory, &protected, &AtomicBool::new(false)).unwrap();
            assert!(preview.candidates[0].cover_key.is_none());
        });
    }
}

//! Read JPEG XMP, never guess a video offset from an arbitrary `ftyp` substring.
use quick_xml::{events::Event, Reader};
use std::io::{Read, Seek, SeekFrom};

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct Clip {
    pub offset: u64,
    pub length: u64,
}

fn xmp_clip(xml: &[u8], bytes: u64) -> Result<Option<Clip>, String> {
    let mut reader = Reader::from_reader(xml);
    let mut enabled = None;
    let mut legacy_enabled = false;
    let mut legacy = None;
    let mut items = Vec::new();
    loop {
        match reader.read_event().map_err(|_| "动态照片XMP格式无效")? {
            Event::Start(e) | Event::Empty(e) => {
                let mut mime = String::new();
                let mut semantic = String::new();
                let mut length = None;
                for attr in e.attributes() {
                    let attr = attr.map_err(|_| "动态照片XMP属性无效")?;
                    let value = attr
                        .normalized_value(quick_xml::XmlVersion::Implicit1_0)
                        .map_err(|_| "动态照片XMP属性无效")?;
                    match attr.key.local_name().as_ref() {
                        "MotionPhoto" => enabled = Some(value == "1"),
                        "MicroVideo" => legacy_enabled = value == "1",
                        "MicroVideoOffset" => legacy = value.parse::<u64>().ok(),
                        "Mime" => mime = value.into_owned(),
                        "Semantic" => semantic = value.into_owned(),
                        "Length" => {
                            length = Some(value.parse::<u64>().map_err(|_| "动态照片长度无效")?)
                        }
                        _ => {}
                    }
                }
                if !mime.is_empty() {
                    items.push((mime, semantic, length));
                }
            }
            Event::Eof => break,
            Event::DocType(_) => return Err("不支持动态照片XMP文档类型".into()),
            _ => {}
        }
    }
    if !enabled.unwrap_or(legacy_enabled) {
        return Ok(None);
    }
    let mut tail = 0u64;
    let mut clip = None;
    for (mime, semantic, length) in items.iter().rev() {
        if semantic == "Primary" {
            break;
        }
        let length = length.ok_or("动态照片缺少片段长度")?;
        tail = tail.checked_add(length).ok_or("动态照片长度溢出")?;
        if mime == "video/mp4" && semantic == "MotionPhoto" {
            if clip.is_some() {
                return Err("动态照片包含多个主视频".into());
            }
            clip = Some(Clip {
                offset: bytes.checked_sub(tail).ok_or("动态照片视频越界")?,
                length,
            });
        }
    }
    if clip.is_none() && items.is_empty() && enabled.is_none() && legacy_enabled {
        if let Some(length) = legacy {
            clip = Some(Clip {
                offset: bytes.checked_sub(length).ok_or("动态照片视频越界")?,
                length,
            });
        }
    }
    Ok(clip)
}

pub fn inspect(file: &mut std::fs::File, bytes: u64) -> Result<Option<Clip>, String> {
    file.seek(SeekFrom::Start(2)).map_err(|e| e.to_string())?;
    let mut scanned = 2u64;
    while scanned < bytes.min(2 * 1024 * 1024) {
        let mut marker = [0; 2];
        file.read_exact(&mut marker).map_err(|e| e.to_string())?;
        scanned += 2;
        if marker[0] != 0xff {
            return Err("JPEG标记无效".into());
        }
        if marker[1] == 0xda || marker[1] == 0xd9 {
            break;
        }
        if marker[1] == 0xff {
            file.seek(SeekFrom::Current(-1))
                .map_err(|e| e.to_string())?;
            scanned -= 1;
            continue;
        }
        let mut size = [0; 2];
        file.read_exact(&mut size).map_err(|e| e.to_string())?;
        let size = u16::from_be_bytes(size) as usize;
        if size < 2 {
            return Err("JPEG段长度无效".into());
        }
        scanned += size as u64;
        if scanned > bytes {
            return Err("JPEG段越界".into());
        }
        if marker[1] != 0xe1 {
            file.seek(SeekFrom::Current((size - 2) as i64))
                .map_err(|e| e.to_string())?;
            continue;
        }
        let mut data = vec![0; size - 2];
        file.read_exact(&mut data).map_err(|e| e.to_string())?;
        if let Some(xml) = data.strip_prefix(b"http://ns.adobe.com/xap/1.0/\0") {
            if let Some(clip) = xmp_clip(xml, bytes)? {
                if clip.length < 24 || clip.length > 256 * 1024 * 1024 || clip.offset < scanned {
                    return Err("动态照片视频范围无效".into());
                }
                file.seek(SeekFrom::Start(clip.offset))
                    .map_err(|e| e.to_string())?;
                let mut header = [0; 12];
                file.read_exact(&mut header).map_err(|e| e.to_string())?;
                let size = u32::from_be_bytes(header[0..4].try_into().unwrap());
                if &header[4..8] != b"ftyp" || size < 16 || u64::from(size) > clip.length {
                    return Err("动态照片缺少有效MP4视频".into());
                }
                return Ok(Some(clip));
            }
        }
    }
    Ok(None)
}

pub fn extract(
    source: &std::path::Path,
    clip: &Clip,
    cache: &std::path::Path,
) -> Result<std::path::PathBuf, String> {
    let mut file = std::fs::File::open(source).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if clip
        .offset
        .checked_add(clip.length)
        .is_none_or(|end| end > meta.len())
        || clip.length > 256 * 1024 * 1024
    {
        return Err("动态照片视频越界".into());
    }
    let key = format!(
        "{:x}",
        md5::compute(format!(
            "{}:{}:{:?}:{}:{}",
            source.display(),
            meta.len(),
            meta.modified(),
            clip.offset,
            clip.length
        ))
    );
    std::fs::create_dir_all(cache).map_err(|e| e.to_string())?;
    let path = cache.join(format!("{key}.mp4"));
    // Rebuild rather than trust an existing cache file of unknown provenance.
    file.seek(SeekFrom::Start(clip.offset))
        .map_err(|e| e.to_string())?;
    let mut data = Vec::new();
    file.take(clip.length)
        .read_to_end(&mut data)
        .map_err(|e| e.to_string())?;
    if data.len() as u64 != clip.length {
        return Err("动态照片读取不完整".into());
    }
    crate::files::atomic_write(&path, &data)?;
    std::fs::canonicalize(path).map_err(|e| e.to_string())
}

pub fn dimensions(file: &mut std::fs::File, clip: &Clip) -> Result<(u32, u32), String> {
    fn boxes(
        file: &mut std::fs::File,
        mut start: u64,
        end: u64,
        depth: u8,
    ) -> Result<Option<(u32, u32)>, String> {
        if depth > 4 {
            return Err("MP4嵌套过深".into());
        }
        let mut count = 0;
        while start.checked_add(8).is_some_and(|n| n <= end) {
            count += 1;
            if count > 10000 {
                return Err("MP4结构过多".into());
            }
            file.seek(SeekFrom::Start(start))
                .map_err(|e| e.to_string())?;
            let mut header = [0; 8];
            file.read_exact(&mut header).map_err(|e| e.to_string())?;
            let mut size = u64::from(u32::from_be_bytes(header[..4].try_into().unwrap()));
            let mut header_size = 8;
            if size == 1 {
                let mut extended = [0; 8];
                file.read_exact(&mut extended).map_err(|e| e.to_string())?;
                size = u64::from_be_bytes(extended);
                header_size = 16;
            }
            if size == 0 {
                size = end - start;
            }
            let next = start
                .checked_add(size)
                .filter(|next| *next <= end)
                .ok_or("MP4数据越界")?;
            if size < header_size {
                return Err("MP4段长度无效".into());
            }
            if &header[4..] == b"tkhd" && size >= header_size + 84 {
                file.seek(SeekFrom::Start(next - 8))
                    .map_err(|e| e.to_string())?;
                let mut data = [0; 8];
                file.read_exact(&mut data).map_err(|e| e.to_string())?;
                let width = u32::from_be_bytes(data[..4].try_into().unwrap()) >> 16;
                let height = u32::from_be_bytes(data[4..].try_into().unwrap()) >> 16;
                if width > 0 && height > 0 {
                    return Ok(Some((width, height)));
                }
            }
            if matches!(&header[4..], b"moov" | b"trak") {
                if let Some(size) = boxes(file, start + header_size, next, depth + 1)? {
                    return Ok(Some(size));
                }
            }
            start = next;
        }
        Ok(None)
    }
    boxes(
        file,
        clip.offset,
        clip.offset.checked_add(clip.length).ok_or("MP4数据越界")?,
        0,
    )?
    .ok_or_else(|| "动态照片缺少有效视频尺寸".into())
}

pub fn prune(cache: &std::path::Path, active: &[std::path::PathBuf]) -> Result<(), String> {
    let entries = match std::fs::read_dir(cache) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.to_string()),
    };
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !name
            .strip_suffix(".mp4")
            .is_some_and(|key| key.len() == 32 && key.bytes().all(|b| b.is_ascii_hexdigit()))
            || !entry.file_type().map_err(|e| e.to_string())?.is_file()
        {
            continue;
        }
        let path = std::fs::canonicalize(entry.path()).map_err(|e| e.to_string())?;
        if !active.contains(&path) {
            std::fs::remove_file(path).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn respects_offsets_other_items_and_disabled_flag() {
        let xml = br#"<x xmlns:c="camera" xmlns:i="item" c:MotionPhoto="1"><item i:Mime="image/jpeg" i:Semantic="Primary"/><item i:Mime="video/mp4" i:Semantic="MotionPhoto" i:Length="24"/><item i:Mime="binary" i:Semantic="Other" i:Length="8"/></x>"#;
        assert_eq!(
            xmp_clip(xml, 100).unwrap(),
            Some(Clip {
                offset: 68,
                length: 24
            })
        );
        assert!(xmp_clip(xml, 20).is_err());
        let disabled = String::from_utf8(xml.to_vec())
            .unwrap()
            .replace("MotionPhoto=\"1\"", "MotionPhoto=\"0\"");
        assert!(xmp_clip(disabled.as_bytes(), 100).unwrap().is_none());
        assert!(
            xmp_clip(br#"<x MicroVideo="1" MicroVideoOffset="24"/>"#, 100)
                .unwrap()
                .is_some()
        );
    }
    fn fixture() -> Vec<u8> {
        fn atom(name: &[u8; 4], payload: Vec<u8>) -> Vec<u8> {
            let mut data = ((payload.len() + 8) as u32).to_be_bytes().to_vec();
            data.extend_from_slice(name);
            data.extend(payload);
            data
        }
        let mut track = vec![0; 84];
        track[76..80].copy_from_slice(&(1280u32 << 16).to_be_bytes());
        track[80..84].copy_from_slice(&(720u32 << 16).to_be_bytes());
        let mut video = atom(b"ftyp", b"mp42\0\0\0\0isommp42".to_vec());
        video.extend(atom(b"moov", atom(b"trak", atom(b"tkhd", track))));
        let xml=format!("<x MotionPhoto=\"1\"><item Mime=\"image/jpeg\" Semantic=\"Primary\"/><item Mime=\"video/mp4\" Semantic=\"MotionPhoto\" Length=\"{}\"/></x>",video.len());
        let mut packet = b"http://ns.adobe.com/xap/1.0/\0".to_vec();
        packet.extend(xml.as_bytes());
        let mut jpeg = std::io::Cursor::new(Vec::new());
        image::RgbImage::new(40, 20)
            .write_to(&mut jpeg, image::ImageFormat::Jpeg)
            .unwrap();
        let jpeg = jpeg.into_inner();
        let mut data = jpeg[..2].to_vec();
        data.extend([0xff, 0xe1]);
        data.extend(((packet.len() + 2) as u16).to_be_bytes());
        data.extend(packet);
        data.extend(&jpeg[2..]);
        data.extend(video);
        data
    }
    #[test]
    fn reads_real_jpeg_segments_extracts_exact_video_and_rejects_truncation() {
        let folder = std::env::temp_dir().join(format!("wb-motion-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&folder).unwrap();
        let source = folder.join("中文 动态照片.jpg");
        let data = fixture();
        std::fs::write(&source, &data).unwrap();
        let mut file = std::fs::File::open(&source).unwrap();
        let clip = inspect(&mut file, data.len() as u64).unwrap().unwrap();
        assert_eq!(dimensions(&mut file, &clip).unwrap(), (1280, 720));
        let output = extract(&source, &clip, &folder.join("cache")).unwrap();
        assert_eq!(
            std::fs::read(&output).unwrap(),
            data[clip.offset as usize..]
        );
        assert_eq!(std::fs::read(&source).unwrap(), data);
        let unused = folder
            .join("cache")
            .join("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.mp4");
        std::fs::write(&unused, b"old clip").unwrap();
        let other = folder.join("cache").join("user.mp4");
        std::fs::write(&other, b"keep unrelated file").unwrap();
        prune(&folder.join("cache"), std::slice::from_ref(&output)).unwrap();
        assert!(output.exists());
        assert!(other.exists());
        assert!(!unused.exists());
        assert!(source.exists());
        std::fs::write(&source, &data[..data.len() - 1]).unwrap();
        assert!(inspect(
            &mut std::fs::File::open(&source).unwrap(),
            (data.len() - 1) as u64
        )
        .is_err());
        drop(file);
        std::fs::remove_dir_all(folder).unwrap();
    }
    #[test]
    #[ignore = "explicit local user fixture smoke; set WB_MOTION_PHOTO_SAMPLE"]
    fn supplied_motion_photo_smoke() {
        let source =
            std::path::PathBuf::from(std::env::var("WB_MOTION_PHOTO_SAMPLE").expect("sample path"));
        let mut file = std::fs::File::open(&source).unwrap();
        let bytes = file.metadata().unwrap().len();
        let clip = inspect(&mut file, bytes).unwrap().expect("motion video");
        let size = dimensions(&mut file, &clip).unwrap();
        assert_eq!(size, (1280, 720));
        assert_eq!(clip.length, 6_712_106);
        println!(
            "supplied photo: offset={} length={} size={size:?}",
            clip.offset, clip.length
        );
    }
}

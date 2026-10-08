use super::{metadata, scan};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};

pub struct Folder(pub PathBuf);
impl Folder {
    pub fn new() -> Self {
        let path = std::env::temp_dir().join(format!("wb-library-core-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let resolved = fs::canonicalize(&self.0).unwrap();
        let temp = fs::canonicalize(std::env::temp_dir()).unwrap();
        assert_eq!(resolved.parent(), Some(temp.as_path()));
        assert!(resolved
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .starts_with("wb-library-core-"));
        fs::remove_dir_all(&self.0).unwrap();
    }
}
pub fn wav(path: &Path) {
    let samples = vec![0u8; 16000];
    let mut data = Vec::new();
    data.extend(b"RIFF");
    data.extend((36 + samples.len() as u32).to_le_bytes());
    data.extend(b"WAVEfmt ");
    data.extend(16u32.to_le_bytes());
    data.extend(1u16.to_le_bytes());
    data.extend(1u16.to_le_bytes());
    data.extend(8000u32.to_le_bytes());
    data.extend(16000u32.to_le_bytes());
    data.extend(2u16.to_le_bytes());
    data.extend(16u16.to_le_bytes());
    data.extend(b"data");
    data.extend((samples.len() as u32).to_le_bytes());
    data.extend(samples);
    fs::write(path, data).unwrap();
}
pub fn staged(path: &Path) -> scan::ScanPreview {
    let flag = AtomicBool::new(false);
    let mut preview =
        scan::scan_folder(path, true, &flag, scan::ScanLimits::default(), |_| Ok(())).unwrap();
    metadata::enrich(&mut preview, &flag, |_| Ok(())).unwrap();
    preview
}
pub async fn database() -> sqlx::SqlitePool {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    for migration in crate::migrations::migrations() {
        sqlx::raw_sql(migration.sql).execute(&pool).await.unwrap();
    }
    pool
}

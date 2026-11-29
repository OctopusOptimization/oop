use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager, State};

pub struct LocalData(pub PathBuf);

impl LocalData {
    pub fn initialize(app: &AppHandle) -> io::Result<Self> {
        let exe = std::env::current_exe()?;
        let install = exe
            .parent()
            .ok_or_else(|| io::Error::other("无法定位软件安装目录。"))?;
        let root = install.join("data");
        fs::create_dir_all(&root).map_err(|error| {
            io::Error::new(
                error.kind(),
                format!("安装目录无法写入数据，请将软件安装到当前用户可写的目录。{error}"),
            )
        })?;
        let marker = root.join(".layout-v1");
        if !marker.is_file() {
            if let Ok(previous) = app.path().app_local_data_dir() {
                migrate(&previous, &root)?;
            }
            let mut staged = tempfile::NamedTempFile::new_in(&root)?;
            staged.write_all(b"1\n")?;
            staged.persist(&marker)?;
        }
        let webview = root.join("webview");
        fs::create_dir_all(&webview)?;
        Ok(Self(root))
    }
}

fn migrate(previous: &Path, root: &Path) -> io::Result<()> {
    let storage = Path::new("EBWebView/Default/Local Storage");
    let source = previous.join(storage);
    let target = root.join("webview").join(storage);
    if source.is_dir() && !target.exists() {
        let parent = target
            .parent()
            .expect("profile storage directory has a parent");
        fs::create_dir_all(parent)?;
        let staging = tempfile::tempdir_in(parent)?;
        let leveldb = source.join("leveldb");
        if leveldb.is_dir() {
            let destination = staging.path().join("leveldb");
            fs::create_dir(&destination)?;
            for entry in fs::read_dir(leveldb)? {
                let entry = entry?;
                if entry.file_type()?.is_file() && entry.file_name() != "LOCK" {
                    fs::copy(entry.path(), destination.join(entry.file_name()))?;
                }
            }
        }
        fs::rename(staging.path(), target)?;
    }
    crate::formula_ocr::migrate_files(previous, root)
}

#[tauri::command]
pub async fn save_text_export(
    data: State<'_, LocalData>,
    name: String,
    text: String,
) -> Result<String, &'static str> {
    if name.len() > 120
        || !name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        || !(name == "table.tex"
            || name == "references.bib"
            || (name.starts_with("references-") && name.ends_with(".txt")))
        || text.len() > 32_000_000
    {
        return Err("导出文件不符合要求。");
    }
    let directory = data.0.join("downloads");
    tauri::async_runtime::spawn_blocking(move || save_export(&directory, &name, &text))
        .await
        .map_err(|_| "无法保存导出文件。")?
        .map_err(|_| "无法写入安装目录下的 data\\downloads。")
}

fn save_export(directory: &Path, name: &str, text: &str) -> io::Result<String> {
    fs::create_dir_all(directory)?;
    let mut staged = tempfile::NamedTempFile::new_in(directory)?;
    staged.write_all(text.as_bytes())?;
    staged.write_all(b"\n")?;
    let (stem, extension) = name.rsplit_once('.').expect("validated export name");
    for number in 0..10000 {
        let filename = if number == 0 {
            name.to_owned()
        } else {
            format!("{stem} ({number}).{extension}")
        };
        match staged.persist_noclobber(directory.join(&filename)) {
            Ok(_) => return Ok(filename),
            Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => staged = error.file,
            Err(error) => return Err(error.error),
        }
    }
    Err(io::Error::other("同名导出文件过多"))
}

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
            if let Some(old_install) = previous_install() {
                migrate_install(&old_install.join("data"), &root)?;
            }
            if let Ok(local) = app.path().local_data_dir() {
                migrate_install(&local.join("科研工具集").join("data"), &root)?;
            }
            if let Ok(previous) = app.path().app_local_data_dir() {
                migrate_profile(&previous, &root)?;
                crate::formula_ocr::migrate_files(&previous, &root)?;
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

fn migrate_profile(previous: &Path, root: &Path) -> io::Result<()> {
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
    Ok(())
}

fn migrate_install(previous: &Path, root: &Path) -> io::Result<()> {
    if !previous.join(".layout-v1").is_file() || previous.canonicalize()? == root.canonicalize()? {
        return Ok(());
    }
    migrate_profile(&previous.join("webview"), root)?;
    crate::formula_ocr::migrate_files(previous, root)?;
    for directory in ["settings", "downloads"] {
        let source = previous.join(directory);
        if !source.is_dir() {
            continue;
        }
        let destination = root.join(directory);
        fs::create_dir_all(&destination)?;
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            let file = destination.join(entry.file_name());
            if entry.file_type()?.is_file() && !file.exists() {
                let mut staged = tempfile::NamedTempFile::new_in(&destination)?;
                io::copy(&mut fs::File::open(entry.path())?, &mut staged)?;
                staged.persist_noclobber(file)?;
            }
        }
    }
    Ok(())
}

#[cfg(windows)]
fn previous_install() -> Option<PathBuf> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    let key: Vec<u16> = r"Software\researchtools\科研工具集"
        .encode_utf16()
        .chain([0])
        .collect();
    let mut bytes = 0u32;
    // The previous NSIS installer recorded its directory as the default value of this key.
    let result = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            null(),
            RRF_RT_REG_SZ,
            null_mut(),
            null_mut(),
            &mut bytes,
        )
    };
    if result != 0 || !(2..=65536).contains(&bytes) {
        return None;
    }
    let mut value = vec![0u16; bytes as usize / 2];
    let result = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            null(),
            RRF_RT_REG_SZ,
            null_mut(),
            value.as_mut_ptr().cast(),
            &mut bytes,
        )
    };
    (result == 0)
        .then(|| PathBuf::from(String::from_utf16_lossy(&value).trim_end_matches('\0')))
        .filter(|path| path.is_absolute())
}

#[cfg(not(windows))]
fn previous_install() -> Option<PathBuf> {
    None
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
            || name == "references-formatted.bib"
            || name == "latex-formatted.tex"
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

pub(crate) fn save_export(directory: &Path, name: &str, text: &str) -> io::Result<String> {
    fs::create_dir_all(directory)?;
    let mut staged = tempfile::NamedTempFile::new_in(directory)?;
    staged.write_all(text.as_bytes())?;
    staged.write_all(b"\n")?;
    persist_unique(directory, name, staged)
}

pub(crate) fn persist_unique(
    directory: &Path,
    name: &str,
    mut staged: tempfile::NamedTempFile,
) -> io::Result<String> {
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

use crate::local_data::LocalData;
use serde::Serialize;
use std::{io, path::Path, sync::Mutex, time::Duration};
use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<Update>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopInfo {
    version: &'static str,
    data_path: String,
    can_check_updates: bool,
    can_install_updates: bool,
}

fn is_installed(data: &LocalData) -> bool {
    cfg!(windows) && data.0
        .parent()
        .is_some_and(|directory| directory.join("uninstall.exe").is_file())
}

#[tauri::command]
pub fn desktop_info(data: State<'_, LocalData>) -> DesktopInfo {
    DesktopInfo {
        version: env!("CARGO_PKG_VERSION"),
        data_path: data.0.display().to_string(),
        can_check_updates: cfg!(windows),
        can_install_updates: is_installed(&data),
    }
}

#[tauri::command]
pub fn open_data_folder(data: State<'_, LocalData>) -> Result<(), &'static str> {
    open::that_detached(&data.0).map_err(|_| "无法打开数据目录。")
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum UpdateCheck {
    NoRelease,
    Current,
    Available {
        version: String,
        notes: Option<String>,
    },
}

#[tauri::command]
pub async fn check_app_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<UpdateCheck, &'static str> {
    if !cfg!(windows) {
        return Err("Linux 便携版请从发布页下载新版本。");
    }
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| "无法初始化更新服务。")?;
    let update = match updater.check().await {
        Ok(update) => update,
        Err(Error::ReleaseNotFound) => return Ok(UpdateCheck::NoRelease),
        Err(_) => return Err("暂时无法检查更新，请检查网络后重试。"),
    };
    let result = match &update {
        Some(update) => UpdateCheck::Available {
            version: update.version.clone(),
            notes: update.body.clone(),
        },
        None => UpdateCheck::Current,
    };
    *pending.0.lock().map_err(|_| "无法保存更新状态。")? = update;
    Ok(result)
}

#[derive(Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum UpdateProgress {
    Downloading { received: u64, total: Option<u64> },
    Verifying,
    Installing,
}

#[tauri::command]
pub async fn install_app_update(
    app: AppHandle,
    data: State<'_, LocalData>,
    pending: State<'_, PendingUpdate>,
    progress: Channel<UpdateProgress>,
) -> Result<(), &'static str> {
    if !is_installed(&data) {
        return Err("便携版请从发布页下载新版本。");
    }
    let update = pending
        .0
        .lock()
        .map_err(|_| "无法读取更新状态。")?
        .take()
        .ok_or("请先检查更新。")?;
    match download_and_start(update.clone(), &data.0, progress).await {
        Ok(()) => {
            app.exit(0);
            Ok(())
        }
        Err(error) => {
            *pending.0.lock().map_err(|_| "无法恢复更新状态。")? = Some(update);
            Err(error)
        }
    }
}

async fn download_and_start(
    mut update: Update,
    root: &Path,
    progress: Channel<UpdateProgress>,
) -> Result<(), &'static str> {
    // The release is version-checked and signature-verified by the updater before any file is saved.
    if update.download_url.scheme() != "https" {
        return Err("更新文件地址不受支持。");
    }
    update.timeout = Some(Duration::from_secs(180));
    let mut received = 0;
    let bytes = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                let _ = progress.send(UpdateProgress::Downloading { received, total });
            },
            || {
                let _ = progress.send(UpdateProgress::Verifying);
            },
        )
        .await
        .map_err(|error| match error {
            Error::Minisign(_)
            | Error::SignedVersionMismatch { .. }
            | Error::MissingSignedVersion
            | Error::Base64(_)
            | Error::SignatureUtf8(_) => "更新文件签名校验失败，请稍后重试。",
            _ => "更新下载失败，请检查网络后重试。",
        })?;
    let _ = progress.send(UpdateProgress::Installing);
    let root = root.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        save_and_run_installer(&root, &update.version, &bytes)
    })
    .await
    .map_err(|_| "无法启动更新安装程序。")?
    .map_err(|_| "无法保存或启动更新，请检查安装目录的写入权限。")
}

#[cfg(windows)]
fn save_and_run_installer(root: &Path, version: &str, bytes: &[u8]) -> io::Result<()> {
    use std::{fs, io::Write, os::windows::process::CommandExt};

    let directory = root.join("downloads").join("updates");
    fs::create_dir_all(&directory)?;
    let installer = directory.join(format!("OOP-{version}-setup.exe"));
    let mut staged = tempfile::NamedTempFile::new_in(&directory)?;
    staged.write_all(bytes)?;
    staged.as_file().sync_all()?;
    staged.persist(&installer)?;
    let destination = root
        .parent()
        .ok_or_else(|| io::Error::other("安装目录不存在。"))?;
    // NSIS requires /D as the final argument, without quotes even when the directory contains spaces.
    let mut argument = std::ffi::OsString::from("/D=");
    argument.push(destination);
    std::process::Command::new(installer)
        .args(["/P", "/UPDATE", "/R"])
        .raw_arg(argument)
        .spawn()?;
    Ok(())
}

#[cfg(not(windows))]
fn save_and_run_installer(_root: &Path, _version: &str, _bytes: &[u8]) -> io::Result<()> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "Windows NSIS installer required",
    ))
}

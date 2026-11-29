use super::{model_path, verify_model, MODEL_BYTES, MODEL_FILE};
use reqwest::{header, Client, StatusCode};
use serde::Serialize;
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{fs::OpenOptions, io::AsyncWriteExt};

const MODEL_URL: &str =
    "https://www.modelscope.cn/models/greatv/oar-ocr/resolve/master/pp-formulanet_plus-s.onnx";
const NETWORK_ERROR: &str = "模型下载中断，请检查网络后重试。";
const DISK_ERROR: &str = "无法保存模型，请检查磁盘空间和文件权限。";

#[derive(Clone, Default, Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum DownloadStatus {
    #[default]
    Idle,
    Downloading {
        bytes: u64,
    },
    Verifying,
    Ready,
    Failed {
        message: String,
    },
}

#[derive(Clone, Default)]
pub struct ModelDownload(Arc<Mutex<DownloadStatus>>);

impl ModelDownload {
    pub fn status(&self) -> DownloadStatus {
        self.0.lock().expect("download state").clone()
    }

    fn set_status(&self, status: DownloadStatus) {
        *self.0.lock().expect("download state") = status;
    }

    pub fn start(&self, root: PathBuf) {
        let mut status = self.0.lock().expect("download state");
        if matches!(
            &*status,
            DownloadStatus::Downloading { .. } | DownloadStatus::Verifying
        ) {
            return;
        }
        *status = DownloadStatus::Downloading { bytes: 0 };
        let job = self.clone();
        tauri::async_runtime::spawn(async move {
            let status = match job.prepare(&root).await {
                Ok(()) => DownloadStatus::Ready,
                Err(message) => DownloadStatus::Failed {
                    message: message.to_owned(),
                },
            };
            job.set_status(status);
        });
    }

    async fn prepare(&self, root: &Path) -> Result<(), &'static str> {
        let directory = root.join("downloads");
        tokio::fs::create_dir_all(&directory)
            .await
            .map_err(|_| DISK_ERROR)?;
        let partial = directory.join(format!("{MODEL_FILE}.part"));
        let offset = match tokio::fs::metadata(&partial).await {
            Ok(metadata) if metadata.is_file() && metadata.len() <= MODEL_BYTES => metadata.len(),
            Ok(_) => return Err(DISK_ERROR),
            Err(error) if error.kind() == io::ErrorKind::NotFound => 0,
            Err(_) => return Err(DISK_ERROR),
        };
        if offset < MODEL_BYTES {
            self.transfer(&partial, offset).await?;
        }
        self.set_status(DownloadStatus::Verifying);
        let destination = model_path(root);
        tauri::async_runtime::spawn_blocking(move || install(&partial, &destination))
            .await
            .map_err(|_| DISK_ERROR)?
    }

    async fn transfer(&self, partial: &Path, mut received: u64) -> Result<(), &'static str> {
        self.set_status(DownloadStatus::Downloading { bytes: received });
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(35))
            .user_agent("ResearchTools")
            .build()
            .map_err(|_| NETWORK_ERROR)?;
        let mut request = client
            .get(MODEL_URL)
            .header(header::CACHE_CONTROL, "no-cache");
        if received > 0 {
            request = request.header(header::RANGE, format!("bytes={received}-"));
        }
        let mut response = request.send().await.map_err(|_| NETWORK_ERROR)?;
        match response.status() {
            StatusCode::OK => received = 0,
            StatusCode::PARTIAL_CONTENT if received > 0 => {
                let expected = format!("bytes {received}-{}/{MODEL_BYTES}", MODEL_BYTES - 1);
                if response
                    .headers()
                    .get(header::CONTENT_RANGE)
                    .and_then(|value| value.to_str().ok())
                    != Some(expected.as_str())
                {
                    return Err("下载源返回的续传范围不匹配，请稍后重试。");
                }
            }
            _ => return Err(NETWORK_ERROR),
        }
        // Detect cached HTML or the wrong range before writing any partial bytes.
        if response
            .content_length()
            .is_some_and(|len| len != MODEL_BYTES - received)
        {
            return Err(NETWORK_ERROR);
        }
        let mut file = OpenOptions::new()
            .create(true)
            .write(true)
            .append(received > 0)
            .truncate(received == 0)
            .open(partial)
            .await
            .map_err(|_| DISK_ERROR)?;
        while let Some(chunk) = response.chunk().await.map_err(|_| NETWORK_ERROR)? {
            let next = received + chunk.len() as u64;
            if next > MODEL_BYTES {
                return Err(NETWORK_ERROR);
            }
            file.write_all(&chunk).await.map_err(|_| DISK_ERROR)?;
            received = next;
            self.set_status(DownloadStatus::Downloading { bytes: received });
        }
        file.sync_all().await.map_err(|_| DISK_ERROR)?;
        if received != MODEL_BYTES {
            return Err(NETWORK_ERROR);
        }
        Ok(())
    }
}

fn install(partial: &Path, destination: &Path) -> Result<(), &'static str> {
    if let Err(error) = verify_model(partial, io::sink()) {
        if error.kind() != io::ErrorKind::InvalidData {
            return Err(DISK_ERROR);
        }
        fs::remove_file(partial).map_err(|_| DISK_ERROR)?;
        return Err("下载的模型校验失败，请重新下载。");
    }
    let directory = destination
        .parent()
        .expect("model path has a parent directory");
    fs::create_dir_all(directory).map_err(|_| DISK_ERROR)?;
    // Both paths are under the same app data root. The verified file replaces the old version atomically.
    fs::rename(partial, destination).map_err(|_| DISK_ERROR)
}

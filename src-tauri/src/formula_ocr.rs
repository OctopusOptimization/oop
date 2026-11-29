mod download;

pub use download::ModelDownload;

use crate::local_data::LocalData;
use axum::{
    body::Body,
    http::{header, Method, StatusCode},
    response::{IntoResponse, Response},
};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

pub const MODEL_ENTRY: &str = "assets/formula-ocr/pp-formulanet-plus-s.onnx";

pub async fn serve_model(root: &Path, method: &Method) -> Response {
    let Ok(file) = tokio::fs::File::open(model_path(root)).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !file
        .metadata()
        .await
        .is_ok_and(|meta| meta.is_file() && meta.len() == MODEL_BYTES)
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        Body::from_stream(tokio_util::io::ReaderStream::with_capacity(
            file,
            256 * 1024,
        ))
    };
    Response::builder()
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::CONTENT_LENGTH, MODEL_BYTES)
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("Cross-Origin-Resource-Policy", "same-origin")
        .body(body)
        .expect("valid local formula model response")
}

const MODEL_FILE: &str = "pp-formulanet-plus-s.onnx";
const MODEL_BYTES: u64 = 231_878_904;
const MODEL_SHA256: &str = "449d205c8fb2fe0a9b134a5e4a0f2421c2e7812fd902ea67dfda4e9ef4588978";
const INVALID_MODEL: &str = "模型校验失败，请从魔搭重新下载完整的 PP-FormulaNet_plus-S ONNX 文件。";

fn model_path(root: &Path) -> PathBuf {
    root.join("models").join("formula-ocr").join(MODEL_FILE)
}

#[tauri::command]
pub fn formula_model_download_status(
    state: tauri::State<'_, ModelDownload>,
) -> download::DownloadStatus {
    state.status()
}

#[tauri::command]
pub fn start_formula_model_download(
    data: tauri::State<'_, LocalData>,
    state: tauri::State<'_, ModelDownload>,
) {
    state.start(data.0.clone());
}

pub fn migrate_files(previous: &Path, root: &Path) -> io::Result<()> {
    let destination = model_path(root);
    if !destination.is_file() {
        for source in [
            model_path(previous),
            previous.join("formula-ocr").join(MODEL_FILE),
        ] {
            if source.is_file() {
                match import_model(&source, &destination) {
                    Ok(()) => break,
                    Err(error) if error.kind() == io::ErrorKind::InvalidData => {}
                    Err(error) => return Err(error),
                }
            }
        }
    }
    if !destination.is_file() {
        let partial_name = format!("{MODEL_FILE}.part");
        let old = previous.join("downloads").join(&partial_name);
        let directory = root.join("downloads");
        let partial = directory.join(partial_name);
        if !partial.exists()
            && old
                .metadata()
                .is_ok_and(|meta| meta.is_file() && meta.len() <= MODEL_BYTES)
        {
            fs::create_dir_all(&directory)?;
            let mut staging = tempfile::NamedTempFile::new_in(&directory)?;
            io::copy(&mut File::open(old)?, &mut staging)?;
            staging.persist(partial)?;
        }
    }
    Ok(())
}

fn import_model(source: &Path, destination: &Path) -> io::Result<()> {
    let directory = destination
        .parent()
        .expect("model path has a parent directory");
    fs::create_dir_all(directory)?;
    let mut staged = tempfile::NamedTempFile::new_in(directory)?;
    verify_model(source, staged.as_file_mut())?;
    staged.as_file().sync_all()?;
    staged.persist(destination)?;
    Ok(())
}

fn verify_model(source: &Path, mut output: impl Write) -> io::Result<()> {
    let file = File::open(source)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.len() != MODEL_BYTES {
        return Err(io::Error::new(io::ErrorKind::InvalidData, INVALID_MODEL));
    }
    let mut source = file.take(MODEL_BYTES + 1);
    let mut digest = Sha256::new();
    let mut buffer = vec![0; 128 * 1024];
    let mut copied = 0;
    loop {
        let len = source.read(&mut buffer)?;
        if len == 0 {
            break;
        }
        digest.update(&buffer[..len]);
        output.write_all(&buffer[..len])?;
        copied += len as u64;
    }
    if copied != MODEL_BYTES || format!("{:x}", digest.finalize()) != MODEL_SHA256 {
        return Err(io::Error::new(io::ErrorKind::InvalidData, INVALID_MODEL));
    }
    Ok(())
}

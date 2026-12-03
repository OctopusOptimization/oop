use crate::{
    local_data::{persist_unique, save_export, LocalData},
    projects::Projects,
};
use axum::{
    body::Body,
    http::{header, Method, StatusCode},
    response::{IntoResponse, Response},
};
use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::LazyLock,
};
use tauri::{
    ipc::{InvokeBody, Request},
    State,
};

const DOCUMENT_ERROR: &str = "无法读写项目文档，请检查数据目录后重试。";
const CLOSED_PROJECT: &str = "项目已归档或不存在。";
const IMAGE_LIMIT: usize = 8 * 1024 * 1024;
static IMAGE_REFS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"attachments/([0-9a-f]{32}\.(?:png|jpg|webp|gif))\b")
        .expect("image reference pattern")
});

#[derive(Serialize)]
pub struct Summary {
    id: String,
    title: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    id: String,
    title: String,
    body: String,
    archived: bool,
    project_name: String,
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub fn valid_route(route: &str) -> bool {
    let mut parts = route.strip_suffix('/').unwrap_or(route).split('/');
    let (Some(""), Some("projects"), Some(project)) = (parts.next(), parts.next(), parts.next())
    else {
        return false;
    };
    if !valid_id(project) {
        return false;
    }
    match (parts.next(), parts.next(), parts.next()) {
        (None, None, None) | (Some("documents" | "tasks"), None, None) => true,
        (Some("documents"), Some(doc), None) => valid_id(doc),
        _ => false,
    }
}

fn title_value(title: &str) -> Result<&str, &'static str> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 160 {
        return Err("文档标题需为 1 至 160 个字符。");
    }
    Ok(title)
}

fn active_document(db: &Connection, project: &str, document: &str) -> Result<(), &'static str> {
    let active: bool = db.query_row(
        "SELECT EXISTS (SELECT 1 FROM project_documents d JOIN projects p ON p.id = d.project_id
            WHERE d.id = ?1 AND p.id = ?2 AND p.archived = 0)",
        params![document, project],
        |row| row.get(0),
    ).map_err(|_| DOCUMENT_ERROR)?;
    active.then_some(()).ok_or("文档不存在或所属项目已归档。")
}

#[tauri::command]
pub async fn list_project_documents(
    store: State<'_, Projects>,
    project_id: String,
) -> Result<Vec<Summary>, &'static str> {
    store.run(move |db| {
        let mut statement = db.prepare(
            "SELECT id, title FROM project_documents WHERE project_id = ?1 ORDER BY updated_at DESC, id",
        ).map_err(|_| DOCUMENT_ERROR)?;
        let rows = statement.query_map([project_id], |row| Ok(Summary { id: row.get(0)?, title: row.get(1)? }))
            .map_err(|_| DOCUMENT_ERROR)?;
        rows.collect::<rusqlite::Result<_>>().map_err(|_| DOCUMENT_ERROR)
    }).await
}

#[tauri::command]
pub async fn read_project_document(
    store: State<'_, Projects>,
    project_id: String,
    document_id: String,
) -> Result<Document, &'static str> {
    store.run(move |db| {
        db.query_row(
            "SELECT d.id, d.title, d.body, p.archived, p.name FROM project_documents d JOIN projects p ON p.id = d.project_id
                WHERE d.id = ?1 AND p.id = ?2",
            params![document_id, project_id],
            |row| Ok(Document { id: row.get(0)?, title: row.get(1)?, body: row.get(2)?, archived: row.get(3)?, project_name: row.get(4)? }),
        ).optional().map_err(|_| DOCUMENT_ERROR)?.ok_or("找不到这份项目文档。")
    }).await
}

#[tauri::command]
pub async fn create_project_document(
    store: State<'_, Projects>,
    project_id: String,
    title: String,
    body: String,
) -> Result<String, &'static str> {
    store.run(move |db| {
        let title = title_value(&title)?;
        if body.len() > 1_500_000 {
            return Err("文档内容过长。");
        }
        db.query_row("INSERT INTO project_documents(id, project_id, title, body)
            SELECT lower(hex(randomblob(16))), id, ?2, ?3 FROM projects WHERE id = ?1 AND archived = 0
            RETURNING id", params![project_id, title, body], |row| row.get(0))
            .optional().map_err(|_| DOCUMENT_ERROR)?.ok_or(CLOSED_PROJECT)
    }).await
}

#[tauri::command]
pub async fn save_project_document(
    store: State<'_, Projects>,
    project_id: String,
    document_id: String,
    title: String,
    body: String,
) -> Result<(), &'static str> {
    store
        .run(move |db| {
            let title = title_value(&title)?;
            if body.len() > 1_500_000 {
                return Err("文档内容过长。");
            }
            active_document(db, &project_id, &document_id)?;
            db.execute(
                "UPDATE project_documents SET title = ?1, body = ?2, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?3 AND project_id = ?4",
                params![title, body, document_id, project_id],
            )
            .map_err(|_| DOCUMENT_ERROR)?;
            Ok(())
        })
        .await
}

fn asset_directory(root: &Path, project: &str) -> PathBuf {
    root.join("projects").join(project).join("attachments")
}

fn content_type(extension: &str) -> Option<&'static str> {
    match extension {
        "png" => Some("image/png"),
        "jpg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        _ => None,
    }
}

fn image_extension(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("jpg")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("webp")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("gif")
    } else {
        None
    }
}

fn header_id<'a>(request: &'a Request<'_>, name: &str) -> Option<&'a str> {
    request
        .headers()
        .get(name)?
        .to_str()
        .ok()
        .filter(|id| valid_id(id))
}

#[tauri::command]
pub async fn attach_project_image(
    store: State<'_, Projects>,
    data: State<'_, LocalData>,
    request: Request<'_>,
) -> Result<String, &'static str> {
    let project = header_id(&request, "x-oop-project")
        .ok_or("项目无效。")?
        .to_owned();
    let document = header_id(&request, "x-oop-document")
        .ok_or("文档无效。")?
        .to_owned();
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) if !bytes.is_empty() && bytes.len() <= IMAGE_LIMIT => bytes.clone(),
        _ => return Err("请选择 8 MB 以内的图片。"),
    };
    let extension = image_extension(&bytes).ok_or("图片格式须为 PNG、JPEG、WebP 或 GIF。")?;
    let folder = asset_directory(&data.0, &project);
    store
        .run(move |db| {
            active_document(db, &project, &document)?;
            let id: String = db
                .query_row("SELECT lower(hex(randomblob(16)))", [], |row| row.get(0))
                .map_err(|_| DOCUMENT_ERROR)?;
            let filename = format!("{id}.{extension}");
            let save = || -> io::Result<()> {
                fs::create_dir_all(&folder)?;
                let mut stage = tempfile::NamedTempFile::new_in(&folder)?;
                stage.write_all(&bytes)?;
                stage.as_file().sync_all()?;
                stage.persist_noclobber(folder.join(&filename))?;
                Ok(())
            };
            save().map_err(|_| "无法保存图片附件。")?;
            Ok(format!("attachments/{filename}"))
        })
        .await
}

pub fn attachment_path(path: &str) -> Option<(&str, &str)> {
    if let Some(route) = path.strip_prefix("/project-attachments/") {
        return route.split_once('/');
    }
    let (project, route) = path.strip_prefix("/projects/")?.split_once('/')?;
    let route = route.strip_prefix("documents/").unwrap_or(route);
    if let Some(filename) = route.strip_prefix("attachments/") {
        return Some((project, filename));
    }
    let (document, route) = route.split_once('/')?;
    let filename = route.strip_prefix("attachments/")?;
    valid_id(document).then_some((project, filename))
}

pub async fn serve_attachment(
    root: &Path,
    project: &str,
    filename: &str,
    method: &Method,
) -> Response {
    let Some((id, extension)) = filename.split_once('.') else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Some(mime) = content_type(extension).filter(|_| valid_id(project) && valid_id(id)) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(file) = tokio::fs::File::open(asset_directory(root, project).join(filename)).await
    else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(meta) = file.metadata().await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !meta.is_file() || meta.len() > IMAGE_LIMIT as u64 {
        return StatusCode::NOT_FOUND.into_response();
    }
    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        Body::from_stream(tokio_util::io::ReaderStream::new(file))
    };
    Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_LENGTH, meta.len())
        .header(
            header::CACHE_CONTROL,
            "private, max-age=31536000, immutable",
        )
        .header("Cross-Origin-Resource-Policy", "same-origin")
        .header("X-Content-Type-Options", "nosniff")
        .body(body)
        .expect("attachment response")
}

#[tauri::command]
pub async fn export_project_document(
    store: State<'_, Projects>,
    data: State<'_, LocalData>,
    project_id: String,
    document_id: String,
    with_images: bool,
) -> Result<String, &'static str> {
    if !valid_id(&project_id) || !valid_id(&document_id) {
        return Err("文档无效。");
    }
    let article = read_project_document(store, project_id.clone(), document_id).await?;
    let assets = asset_directory(&data.0, &project_id);
    let directory = data.0.join("downloads");
    tauri::async_runtime::spawn_blocking(move || export(&directory, &assets, &article, with_images))
        .await
        .map_err(|_| "无法导出文档。")?
        .map_err(|_| "无法导出文档，请检查附件是否齐全以及下载目录的写入权限。")
}

fn export(
    directory: &Path,
    assets: &Path,
    document: &Document,
    with_images: bool,
) -> io::Result<String> {
    let stem = document
        .title
        .chars()
        .filter(|&ch| ch.is_alphanumeric() || matches!(ch, '-' | '_'))
        .take(50)
        .collect::<String>();
    let base = if stem.is_empty() {
        "OOP-文档".to_owned()
    } else {
        format!("OOP-{stem}")
    };
    let markdown = format!("{base}.md");
    if !with_images {
        return save_export(directory, &markdown, &document.body);
    }
    let images: BTreeSet<_> = IMAGE_REFS
        .captures_iter(&document.body)
        .map(|capture| capture.get(1).expect("image filename capture").as_str())
        .collect();
    fs::create_dir_all(directory)?;
    let mut stage = tempfile::NamedTempFile::new_in(directory)?;
    let mut zip = zip::ZipWriter::new(stage.as_file_mut());
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file(markdown, options)?;
    zip.write_all(document.body.as_bytes())?;
    for image in images {
        zip.start_file(format!("attachments/{image}"), options)?;
        io::copy(&mut File::open(assets.join(image))?, &mut zip)?;
    }
    zip.finish()?.sync_all()?;
    persist_unique(directory, &format!("{base}.zip"), stage)
}

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod citations;
mod documents;
mod formula_ocr;
mod journals;
mod local_data;
mod projects;
mod text;
mod todo_widget;
mod tray;
mod updates;

use axum::{
    body::Body,
    extract::{Request, State},
    http::{header, Method, StatusCode},
    response::{IntoResponse, Response},
    Router,
};
use std::{
    io,
    net::{Ipv4Addr, TcpListener},
};
use tauri::{webview::NewWindowResponse, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

const PORT: u16 = 37651;
const HOST: &str = "127.0.0.1:37651";
async fn frontend(State(app): State<AppHandle>, request: Request) -> Response {
    if request
        .headers()
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        != Some(HOST)
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    if !matches!(*request.method(), Method::GET | Method::HEAD) {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let path = request.uri().path();
    if let Some((project, image)) = documents::attachment_path(path) {
        return documents::serve_attachment(
            &app.state::<local_data::LocalData>().0,
            project,
            image,
            request.method(),
        )
        .await;
    }
    let entry = match path {
        "/" | "/journals" | "/journals/" | "/latex" | "/latex/" | "/tables" | "/tables/" | "/formatting" | "/formatting/"
        | "/settings" | "/settings/" | "/projects" | "/projects/" | "/tasks" | "/tasks/" => {
            "index.html"
        }
        route if documents::valid_route(route) => "index.html",
        file if file.starts_with("/assets/") || file.starts_with("/styles/") => &file[1..],
        "/favicon.ico" | "/studio-icon.png" | "/todo-widget.html" => &path[1..],
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    if entry == formula_ocr::MODEL_ENTRY {
        return formula_ocr::serve_model(&app.state::<local_data::LocalData>().0, request.method())
            .await;
    }
    let resolver = app.asset_resolver();
    let is_ocr_asset = entry.starts_with("assets/formula-ocr/");
    if is_ocr_asset || entry.starts_with("assets/vditor-") || entry == "todo-widget.html" {
        // The asset resolver can fall back to index.html. Probe the exact embedded key.
        if !resolver.iter().any(|(key, _)| key.as_ref() == path) {
            return StatusCode::NOT_FOUND.into_response();
        }
        if is_ocr_asset && request.method() == Method::HEAD {
            return (
                StatusCode::OK,
                [
                    ("X-Formula-OCR-Asset", "embedded"),
                    ("Cache-Control", "no-store"),
                ],
            )
                .into_response();
        }
    }
    let Some(asset) = resolver.get(entry.to_owned()) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mime_type = if is_ocr_asset && entry.ends_with(".onnx") {
        "application/octet-stream"
    } else {
        asset.mime_type.as_str()
    };
    if !matches!(entry, "index.html" | "todo-widget.html") && mime_type.starts_with("text/html") {
        return StatusCode::NOT_FOUND.into_response();
    }
    Response::builder()
        .header(header::CONTENT_TYPE, mime_type)
        .header(header::CONTENT_LENGTH, asset.bytes.len())
        .header(
            header::CACHE_CONTROL,
            if is_ocr_asset {
                "no-cache"
            } else if entry.starts_with("assets/") {
                "public, max-age=31536000, immutable"
            } else {
                "no-cache"
            },
        )
        .header("X-Content-Type-Options", "nosniff")
        .header("Cross-Origin-Resource-Policy", "same-origin")
        .header(
            "Content-Security-Policy",
            "frame-ancestors 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; img-src 'self' data: blob:",
        )
        .body(if request.method() == Method::HEAD {
            Body::empty()
        } else {
            Body::from(asset.bytes)
        })
        .expect("valid static asset response")
}

fn serve_frontend(app: &AppHandle) -> io::Result<()> {
    // Keep the previous desktop origin so WebView2 can still read saved formulas and settings.
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, PORT)).map_err(|error| {
        io::Error::new(error.kind(), format!("无法使用本机端口 {PORT}。{error}"))
    })?;
    listener.set_nonblocking(true)?;
    let routes = Router::new().fallback(frontend).with_state(app.clone());
    tauri::async_runtime::spawn(async move {
        match tokio::net::TcpListener::from_std(listener) {
            Ok(listener) => {
                let _ = axum::serve(listener, routes).await;
            }
            Err(error) => eprintln!("无法加载桌面界面：{error}"),
        }
    });
    Ok(())
}

fn open_window(app: &AppHandle) -> tauri::Result<()> {
    let origin: tauri::Url = format!("http://{HOST}")
        .parse()
        .expect("valid desktop origin");
    let allowed_origin = origin.origin();
    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(origin))
        .data_directory(app.state::<local_data::LocalData>().0.join("webview"))
        .title("OOP")
        .decorations(false)
        .inner_size(1240.0, 880.0)
        .min_inner_size(420.0, 520.0)
        .on_navigation(move |url| url.origin() == allowed_origin)
        .on_new_window(|url, _| {
            if url.scheme() == "https" {
                let _ = open::that_detached(url.as_str());
            }
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

fn initialize(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let data = local_data::LocalData::initialize(app)?;
    app.manage(projects::Projects::new(&data));
    app.manage(data);
    app.manage(journals::JournalService::new()?);
    app.manage(citations::CitationService::new()?);
    app.manage(formula_ocr::ModelDownload::default());
    app.manage(updates::PendingUpdate::default());
    serve_frontend(app)?;
    if let Err(error) = tray::initialize(app) {
        eprintln!("无法创建 OOP 托盘图标：{error}");
    }
    open_window(app)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            tray::show_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            citations::reference_lookup,
            local_data::save_text_export,
            projects::read_projects,
            projects::change_projects,
            documents::list_project_documents,
            documents::read_project_document,
            documents::create_project_document,
            documents::save_project_document,
            documents::attach_project_image,
            documents::export_project_document,
            updates::desktop_info,
            updates::open_data_folder,
            tray::hide_to_tray,
            tray::restore_main_window,
            todo_widget::open_todo_widget,
            todo_widget::resize_todo_widget,
            todo_widget::open_todos_in_main,
            todo_widget::edit_widget_todo,
            tray::exit_oop,
            updates::check_app_update,
            updates::install_app_update,
            formula_ocr::formula_model_download_status,
            formula_ocr::start_formula_model_download,
            journals::journal_search,
            journals::rankings::journal_jcr,
            journals::rankings::easy_scholar_settings,
            journals::rankings::easy_scholar_action
        ])
        .setup(|app| {
            if let Err(error) = initialize(app.handle()) {
                let handle = app.handle().clone();
                app.dialog()
                    .message(format!("启动失败：{error}"))
                    .title("OOP")
                    .kind(MessageDialogKind::Error)
                    .show(move |_| handle.exit(1));
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to run OOP");
}

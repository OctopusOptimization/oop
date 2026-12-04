use crate::{local_data::LocalData, projects, HOST};
use serde::Deserialize;
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

const LABEL: &str = "todo-widget";
const MIN_EXPANDED_WIDTH: f64 = 640.0;
const MIN_COLLAPSED_WIDTH: f64 = 262.0;
const MIN_HEIGHT: f64 = 380.0;
static OPENING: Mutex<()> = Mutex::new(());

fn show(app: &AppHandle) -> tauri::Result<()> {
    let _opening = OPENING.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(window) = app.get_webview_window(LABEL) {
        window.show()?;
        return window.set_focus();
    }
    let url: tauri::Url = format!("http://{HOST}/todo-widget.html")
        .parse()
        .expect("valid widget URL");
    let origin = url.origin();
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .title("OOP 待办组件")
        .data_directory(app.state::<LocalData>().0.join("webview"))
        .inner_size(780.0, 520.0)
        .min_inner_size(MIN_EXPANDED_WIDTH, MIN_HEIGHT)
        .decorations(false)
        .skip_taskbar(true)
        .center()
        .on_navigation(move |url| url.origin() == origin && url.path() == "/todo-widget.html")
        .build()?;
    Ok(())
}

#[tauri::command]
pub async fn open_todo_widget(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || show(&app))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn resize_todo_widget(window: WebviewWindow, width: f64, expanded: bool) -> Result<f64, String> {
    if window.label() != LABEL || !width.is_finite() || width <= 0.0 {
        return Err("组件窗口尺寸无效。".into());
    }
    resize(&window, width, expanded).map_err(|error| error.to_string())
}

fn resize(window: &WebviewWindow, width: f64, expanded: bool) -> tauri::Result<f64> {
    let scale = window.scale_factor()?;
    let inner = window.inner_size()?;
    let outer = window.outer_size()?;
    let monitor = window.current_monitor()?.or(window.primary_monitor()?);
    let min_width = if expanded { MIN_EXPANDED_WIDTH } else { MIN_COLLAPSED_WIDTH };
    let frame = outer.width.saturating_sub(inner.width);
    let max_width = monitor.as_ref().map_or(u32::MAX, |monitor| {
        monitor.work_area().size.width.saturating_sub(frame).max(1)
    });
    let minimum = ((min_width * scale).ceil() as u32).min(max_width);
    let target = ((width * scale).round() as u32).clamp(minimum, max_width);
    let position = window.outer_position()?;
    window.set_min_size(Some(PhysicalSize::new(minimum, (MIN_HEIGHT * scale).ceil() as u32)))?;
    if let Some(monitor) = monitor {
        let area = monitor.work_area();
        let left = i64::from(area.position.x);
        let farthest = left + i64::from(area.size.width.saturating_sub(target.saturating_add(frame)));
        let x = i64::from(position.x).clamp(left, farthest) as i32;
        if x != position.x {
            window.set_position(PhysicalPosition::new(x, position.y))?;
        }
    }
    if target != inner.width {
        window.set_size(PhysicalSize::new(target, inner.height))?;
    }
    Ok(f64::from(target) / scale)
}

#[tauri::command]
pub fn open_todos_in_main(app: AppHandle) {
    crate::tray::show_main_window(&app);
    let _ = app.emit_to(EventTarget::window("main"), "oop:show-todos", ());
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TodoEdit {
    Capture { title: String, due: Option<String> },
    Rename { id: String, title: String },
    SetCompleted { id: String, completed: bool },
    SetDeleted { id: String, deleted: bool },
    SetDue { id: String, due: Option<String> },
    SetPriority { id: String, priority: String },
    SetStatus { id: String, status: String },
}

#[tauri::command]
pub async fn edit_widget_todo(
    store: State<'_, projects::Projects>,
    window: WebviewWindow,
    edit: TodoEdit,
) -> Result<projects::Workspace, &'static str> {
    use projects::{Change, TaskInput};
    let change = match edit {
        TodoEdit::Capture { title, due } => Change::CreateTask {
            project_id: None,
            task: TaskInput::captured(title, due),
            document_id: None,
            excerpt: None,
            placement: None,
        },
        TodoEdit::Rename { id, title } => Change::RenameTask { id, title },
        TodoEdit::SetDeleted { id, deleted } => Change::SetTaskDeleted { id, deleted },
        TodoEdit::SetDue { id, due } => Change::SetTaskDue { id, due },
        TodoEdit::SetPriority { id, priority } => Change::SetTaskPriority { id, priority },
        TodoEdit::SetStatus { id, status } => Change::SetTaskStatus { id, status },
        TodoEdit::SetCompleted { id, completed } => Change::SetTaskStatus {
            id,
            status: (if completed { "done" } else { "todo" }).to_owned(),
        },
    };
    projects::change_projects(store, window, change).await
}

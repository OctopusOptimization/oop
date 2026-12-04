use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, EventTarget, Manager, WebviewWindow,
};

const TRAY_ID: &str = "oop";

fn show_window(window: &WebviewWindow) -> tauri::Result<()> {
    window.show()?;
    window.unminimize()?;
    window.set_focus()
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if let Err(error) = show_window(&window) {
            eprintln!("无法打开 OOP 窗口：{error}");
        }
    }
}

pub fn initialize(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "tray-open", "打开 OOP", true, None::<&str>)?;
    let todos = MenuItem::with_id(app, "tray-todos", "待办桌面组件", true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "tray-exit", "退出 OOP", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &todos, &exit])?;
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("OOP")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-open" => show_main_window(app),
            "tray-todos" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = crate::todo_widget::open_todo_widget(app).await {
                        eprintln!("无法打开待办桌面组件：{error}");
                    }
                });
            }
            "tray-exit" => {
                // Let the WebView finish saving documents before quitting.
                let _ = app.emit_to(EventTarget::window("main"), "oop:exit-requested", ());
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[tauri::command]
pub fn hide_to_tray(window: WebviewWindow) -> Result<bool, String> {
    if window.app_handle().tray_by_id(TRAY_ID).is_none() {
        return Ok(false);
    }
    window.hide().map_err(|error| error.to_string())?;
    Ok(true)
}

#[tauri::command]
pub fn restore_main_window(window: WebviewWindow) -> Result<(), String> {
    show_window(&window).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn exit_oop(app: AppHandle) {
    app.exit(0);
}

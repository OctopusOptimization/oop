fn main() {
    let commands = &[
        "journal_search",
        "journal_jcr",
        "easy_scholar_settings",
        "easy_scholar_action",
        "reference_lookup",
        "save_text_export",
        "read_projects",
        "change_projects",
        "list_project_documents",
        "read_project_document",
        "create_project_document",
        "save_project_document",
        "attach_project_image",
        "export_project_document",
        "desktop_info",
        "open_data_folder",
        "check_app_update",
        "install_app_update",
        "formula_model_download_status",
        "start_formula_model_download",
    ];
    let manifest = tauri_build::AppManifest::new().commands(commands);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("failed to configure desktop commands");
}

use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

fn sanitize_filename(raw: &str) -> String {
    let base = Path::new(raw)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("receipt.html");
    let cleaned: String = base
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0' => '-',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_start_matches('.');
    if trimmed.is_empty() {
        "receipt.html".to_string()
    } else {
        trimmed.to_string()
    }
}

fn next_available_path(dir: &Path, filename: &str) -> PathBuf {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }

    let path = Path::new(filename);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("receipt");
    let ext = path.extension().and_then(|s| s.to_str());

    for n in 2..=999 {
        let numbered = match ext {
            Some(e) if !e.is_empty() => format!("{stem} ({n}).{e}"),
            _ => format!("{stem} ({n})"),
        };
        let next = dir.join(numbered);
        if !next.exists() {
            return next;
        }
    }

    candidate
}

#[tauri::command]
fn save_file_to_downloads(
    app: tauri::AppHandle,
    filename: String,
    content: String,
) -> Result<String, String> {
    let safe_name = sanitize_filename(&filename);
    let target_dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().document_dir())
        .or_else(|_| app.path().home_dir())
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| format!("Could not resolve Downloads folder: {e}"))?;

    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Could not prepare Downloads folder: {e}"))?;

    let target_path = next_available_path(&target_dir, &safe_name);
    fs::write(&target_path, content.as_bytes())
        .map_err(|e| format!("Could not save file: {e}"))?;

    Ok(target_path.to_string_lossy().to_string())
}

#[tauri::command]
fn open_saved_file(app: tauri::AppHandle, path: String) -> Result<(), String> {
    if !Path::new(&path).exists() {
        return Err("Saved file not found on disk.".to_string());
    }
    app.opener()
        .open_path(&path, None::<&str>)
        .map_err(|e| format!("Could not open file: {e}"))
}

#[tauri::command]
fn reveal_saved_file(app: tauri::AppHandle, path: String) -> Result<(), String> {
    if !Path::new(&path).exists() {
        return Err("Saved file not found on disk.".to_string());
    }
    app.opener()
        .reveal_item_in_dir(&path)
        .map_err(|e| format!("Could not show file in folder: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            save_file_to_downloads,
            open_saved_file,
            reveal_saved_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running DoneAsap POS desktop application");
}

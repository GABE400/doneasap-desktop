use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

const MAX_EXPORT_BYTES: usize = 10 * 1024 * 1024; // 10 MiB max receipt/report size
const ALLOWED_EXTENSIONS: [&str; 5] = ["html", "csv", "txt", "json", "pdf"];

fn is_allowed_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| {
            let lower = e.to_ascii_lowercase();
            ALLOWED_EXTENSIONS.iter().any(|allowed| *allowed == lower)
        })
        .unwrap_or(false)
}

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
    let safe_base = if trimmed.is_empty() {
        "receipt.html".to_string()
    } else {
        trimmed.to_string()
    };

    // Enforce safe document/report extensions only (never allow .exe, .sh, .bat, .desktop, etc.)
    let candidate = Path::new(&safe_base);
    if is_allowed_extension(candidate) {
        safe_base
    } else {
        let stem = candidate
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("receipt");
        format!("{stem}.txt")
    }
}

fn resolve_export_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .download_dir()
        .or_else(|_| app.path().document_dir())
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| format!("Could not resolve Downloads folder: {e}"))
}

fn validate_allowed_export_path(app: &tauri::AppHandle, raw_path: &str) -> Result<PathBuf, String> {
    let canonical_target = fs::canonicalize(Path::new(raw_path))
        .map_err(|_| "Saved file not found on disk.".to_string())?;

    if !canonical_target.is_file() {
        return Err("Target path is not a valid file.".to_string());
    }

    if !is_allowed_extension(&canonical_target) {
        return Err("Blocked opening unsupported file type.".to_string());
    }

    let allowed_roots: Vec<PathBuf> = [
        app.path().download_dir().ok(),
        app.path().document_dir().ok(),
        app.path().app_data_dir().ok(),
    ]
    .into_iter()
    .flatten()
    .filter_map(|p| fs::canonicalize(p).ok())
    .collect();

    let inside_allowed = allowed_roots
        .iter()
        .any(|root| canonical_target.starts_with(root));

    if !inside_allowed {
        return Err("Access denied: file is outside the permitted Downloads directory.".to_string());
    }

    Ok(canonical_target)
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
    if content.len() > MAX_EXPORT_BYTES {
        return Err("Export file exceeds the 10 MB safety limit.".to_string());
    }

    let safe_name = sanitize_filename(&filename);
    let target_dir = resolve_export_dir(&app)?;

    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Could not prepare Downloads folder: {e}"))?;

    let target_path = next_available_path(&target_dir, &safe_name);
    fs::write(&target_path, content.as_bytes())
        .map_err(|e| format!("Could not save file: {e}"))?;

    Ok(target_path.to_string_lossy().to_string())
}

#[tauri::command]
fn open_saved_file(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let safe_path = validate_allowed_export_path(&app, &path)?;
    app.opener()
        .open_path(safe_path.to_string_lossy().as_ref(), None::<&str>)
        .map_err(|e| format!("Could not open file: {e}"))
}

#[tauri::command]
fn reveal_saved_file(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let safe_path = validate_allowed_export_path(&app, &path)?;
    app.opener()
        .reveal_item_in_dir(safe_path.to_string_lossy().as_ref())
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

import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./api";

export interface SaveFileResult {
  ok: boolean;
  savedPath?: string;
  filename: string;
  error?: string;
}

/**
 * Saves a text/HTML/CSV file directly to the user's computer Downloads folder.
 * Uses a native Tauri Rust command on desktop (since WebView2 / WebKitGTK ignore
 * `<a download href="blob:...">`) and falls back to browser Blob download in dev preview.
 */
export async function saveFileToComputer(
  filename: string,
  content: string,
  mimeType = "text/html;charset=utf-8"
): Promise<SaveFileResult> {
  const cleanName = filename.trim() || "receipt.html";

  if (isTauriRuntime()) {
    try {
      const savedPath = await invoke<string>("save_file_to_downloads", {
        filename: cleanName,
        content,
      });
      return { ok: true, savedPath, filename: cleanName };
    } catch (err: unknown) {
      return {
        ok: false,
        filename: cleanName,
        error: err instanceof Error ? err.message : String(err || "Could not save file."),
      };
    }
  }

  try {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = cleanName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return { ok: true, filename: cleanName };
  } catch (err: unknown) {
    return {
      ok: false,
      filename: cleanName,
      error: err instanceof Error ? err.message : "Could not download file.",
    };
  }
}

export async function openSavedFile(path: string): Promise<void> {
  if (!isTauriRuntime() || !path) return;
  await invoke("open_saved_file", { path }).catch(() => {});
}

export async function revealSavedFile(path: string): Promise<void> {
  if (!isTauriRuntime() || !path) return;
  await invoke("reveal_saved_file", { path }).catch(() => {});
}

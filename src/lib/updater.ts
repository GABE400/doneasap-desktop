import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isTauriRuntime } from "./api";

export const APP_VERSION = "1.0.10";

export interface UpdateCheckResult {
  available: boolean;
  version?: string;
  notes?: string;
  update?: Update;
  error?: string;
}

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  if (!isTauriRuntime()) {
    return { available: false };
  }
  try {
    const update = await check();
    if (!update) {
      return { available: false };
    }
    return {
      available: true,
      version: update.version,
      notes: update.body || undefined,
      update,
    };
  } catch (err: unknown) {
    return {
      available: false,
      error: err instanceof Error ? err.message : "Could not check for updates.",
    };
  }
}

export async function downloadAndInstallUpdate(
  update: Update,
  onProgress?: (percent: number | null) => void
): Promise<void> {
  let totalBytes = 0;
  let downloadedBytes = 0;

  await update.downloadAndInstall((event) => {
    if (event.event === "Started") {
      totalBytes = event.data.contentLength || 0;
      onProgress?.(0);
    } else if (event.event === "Progress") {
      downloadedBytes += event.data.chunkLength;
      if (totalBytes > 0) {
        onProgress?.(Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)));
      } else {
        onProgress?.(null);
      }
    } else if (event.event === "Finished") {
      onProgress?.(100);
    }
  });

  await relaunch();
}

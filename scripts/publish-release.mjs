#!/usr/bin/env node
/**
 * DoneAsap POS Release Publisher
 * Automatically bumps the version in doneasap-desktop AND syncs doneasap-crm:
 *   - doneasap-desktop/src-tauri/tauri.conf.json
 *   - doneasap-desktop/src-tauri/Cargo.toml
 *   - doneasap-desktop/package.json
 *   - doneasap-desktop/src/lib/updater.ts
 *   - doneasap-crm/public/downloads/latest.json    (Tauri signed auto-updater)
 *   - doneasap-crm/public/downloads/releases.json  (/docs version archive + download button)
 *   - doneasap-crm/public/downloads/install.sh     (Ubuntu one-liner default fallback)
 *
 * Usage:
 *   npm run release -- \
 *     --version 1.0.8 \
 *     --notes "Restrict Desktop POS strictly to Walk-in POS customers and receipts." \
 *     --highlight "Walk-in POS only checkout (no CRM client list)" \
 *     --highlight "Receipts & Till Z-Report filter strictly to POS counter sales" \
 *     --win-url "https://github.com/GABE400/doneasap-desktop/releases/download/v1.0.8/DoneAsap-POS-Setup-v1.0.8.exe" \
 *     --win-sig-file "path/to/DoneAsap POS_1.0.8_x64-setup.exe.sig" \
 *     --deb-url "https://github.com/GABE400/doneasap-desktop/releases/download/v1.0.8/DoneAsap-POS-v1.0.8-amd64.deb"
 *
 * Local file copy mode (copies binaries into ../doneasap-crm/public/downloads/):
 *   npm run release -- --version 1.0.8 --notes "..." --win-file ./DoneAsap-POS-Setup-v1.0.8.exe --win-sig-file ./setup.sig --deb-file ./DoneAsap-POS-v1.0.8-amd64.deb
 *
 * Preview without writing:
 *   add --dry-run
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = path.resolve(__dirname, "..");
const DEFAULT_CRM_ROOT = path.resolve(DESKTOP_ROOT, "../doneasap-crm");

function parseArgs(argv) {
  const opts = {
    highlights: [],
    dryRun: false,
    crmRoot: DEFAULT_CRM_ROOT,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    switch (arg) {
      case "--version":
      case "-v":
        opts.version = next();
        break;
      case "--notes":
      case "--summary":
        opts.notes = next();
        break;
      case "--highlight":
        opts.highlights.push(next());
        break;
      case "--win-url":
        opts.winUrl = next();
        break;
      case "--win-file":
        opts.winFile = next();
        break;
      case "--win-size":
        opts.winSize = next();
        break;
      case "--win-sig":
        opts.winSig = next();
        break;
      case "--win-sig-file":
        opts.winSigFile = next();
        break;
      case "--deb-url":
        opts.debUrl = next();
        break;
      case "--deb-file":
        opts.debFile = next();
        break;
      case "--deb-size":
        opts.debSize = next();
        break;
      case "--crm-root":
        opts.crmRoot = path.resolve(next());
        break;
      case "--dry-run":
        opts.dryRun = true;
        break;
      case "--help":
      case "-h":
        opts.help = true;
        break;
      default:
        console.warn(`Unknown argument ignored: ${arg}`);
    }
  }
  return opts;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return undefined;
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.round(bytes / 1024)} KB`;
}

function toAbsoluteDownloadUrl(url) {
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  return `https://doneasap.app${url.startsWith("/") ? "" : "/"}${url}`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.version) {
    console.log(`DoneAsap POS Release Publisher

Required:
  --version <x.y.z>         Semantic version (e.g. 1.0.8)
  --notes "<summary>"       Release summary shown in auto-updater & /docs

Optional:
  --highlight "<text>"      Repeatable bullet highlight for /docs changelog
  --win-url <url>           Hosted Windows .exe URL (e.g. GitHub Release or /downloads/...)
  --win-file <path>         Local .exe to copy into doneasap-crm/public/downloads/
  --win-size "<4.5 MB>"     Optional display size for remote Windows URL
  --win-sig "<sig>"         Tauri updater signature string
  --win-sig-file <path>     Path to Tauri .sig file
  --deb-url <url>           Hosted Ubuntu .deb URL (e.g. GitHub Release or /downloads/...)
  --deb-file <path>         Local .deb to copy into doneasap-crm/public/downloads/
  --deb-size "<6.5 MB>"     Optional display size for remote Linux URL
  --crm-root <path>         Path to doneasap-crm repo (default: ../doneasap-crm)
  --dry-run                 Print changes without modifying files
`);
    process.exit(opts.help ? 0 : 1);
  }

  const version = opts.version.replace(/^v/i, "").trim();
  if (!/^\d+\.\d+\.\d+([-.][0-9A-Za-z.]+)?$/.test(version)) {
    console.error(`Invalid semver version: "${opts.version}"`);
    process.exit(1);
  }

  const downloadsDir = path.join(opts.crmRoot, "public", "downloads");
  const releasesJsonPath = path.join(downloadsDir, "releases.json");
  const latestJsonPath = path.join(downloadsDir, "latest.json");
  const installShPath = path.join(downloadsDir, "install.sh");

  if (!fs.existsSync(downloadsDir)) {
    console.error(`Could not find doneasap-crm downloads dir at: ${downloadsDir}`);
    process.exit(1);
  }

  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const summary =
    (opts.notes || "").trim() || `DoneAsap POS v${version} release.`;
  const highlights =
    opts.highlights.length > 0 ? opts.highlights.filter(Boolean) : [summary];

  const winFilename = `DoneAsap-POS-Setup-v${version}.exe`;
  const debFilename = `DoneAsap-POS-v${version}-amd64.deb`;

  let winUrl = opts.winUrl || `/downloads/${winFilename}`;
  let winSize = opts.winSize;
  if (opts.winFile) {
    const src = path.resolve(opts.winFile);
    if (!fs.existsSync(src)) {
      console.error(`Windows installer not found: ${src}`);
      process.exit(1);
    }
    winSize = winSize || formatBytes(fs.statSync(src).size);
    winUrl = `/downloads/${winFilename}`;
    if (!opts.dryRun) {
      fs.copyFileSync(src, path.join(downloadsDir, winFilename));
    }
  }

  let debUrl = opts.debUrl || `/downloads/${debFilename}`;
  let debSize = opts.debSize;
  if (opts.debFile) {
    const src = path.resolve(opts.debFile);
    if (!fs.existsSync(src)) {
      console.error(`Ubuntu .deb package not found: ${src}`);
      process.exit(1);
    }
    debSize = debSize || formatBytes(fs.statSync(src).size);
    debUrl = `/downloads/${debFilename}`;
    if (!opts.dryRun) {
      fs.copyFileSync(src, path.join(downloadsDir, debFilename));
    }
  }

  let winSig = (opts.winSig || "").trim();
  if (!winSig && opts.winSigFile) {
    const sigPath = path.resolve(opts.winSigFile);
    if (!fs.existsSync(sigPath)) {
      console.error(`Signature file not found: ${sigPath}`);
      process.exit(1);
    }
    winSig = fs.readFileSync(sigPath, "utf8").trim();
  }

  // 1. Update doneasap-desktop/src-tauri/tauri.conf.json
  const tauriConfPath = path.join(DESKTOP_ROOT, "src-tauri", "tauri.conf.json");
  const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, "utf8"));
  tauriConf.version = version;

  // 2. Update doneasap-desktop/src-tauri/Cargo.toml
  const cargoPath = path.join(DESKTOP_ROOT, "src-tauri", "Cargo.toml");
  const cargoOrig = fs.readFileSync(cargoPath, "utf8");
  const cargoNext = cargoOrig.replace(
    /^version\s*=\s*"[^"]+"/m,
    `version = "${version}"`
  );

  // 3. Update doneasap-desktop/package.json
  const pkgPath = path.join(DESKTOP_ROOT, "package.json");
  const pkgJson = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  pkgJson.version = version;

  // 4. Update doneasap-desktop/src/lib/updater.ts
  const updaterPath = path.join(DESKTOP_ROOT, "src", "lib", "updater.ts");
  const updaterOrig = fs.readFileSync(updaterPath, "utf8");
  const updaterNext = updaterOrig.replace(
    /export const APP_VERSION = "[^"]+";/,
    `export const APP_VERSION = "${version}";`
  );

  // 5. Update doneasap-crm/public/downloads/releases.json (prepend new release, preserve archive)
  const releasesManifest = fs.existsSync(releasesJsonPath)
    ? JSON.parse(fs.readFileSync(releasesJsonPath, "utf8"))
    : {
        latestVersion: version,
        installCommand: "curl -fsSL https://doneasap.app/downloads/install.sh | bash",
        releases: [],
      };

  const newReleaseEntry = {
    version,
    releasedAt: nowIso,
    channel: "stable",
    summary,
    highlights,
    platforms: {
      windows: {
        filename: winFilename,
        url: winUrl,
        arch: "x64",
        ...(winSize ? { sizeLabel: winSize } : {}),
      },
      linux: {
        filename: debFilename,
        url: debUrl,
        arch: "amd64",
        ...(debSize ? { sizeLabel: debSize } : {}),
      },
    },
  };

  releasesManifest.latestVersion = version;
  releasesManifest.releases = [
    newReleaseEntry,
    ...(releasesManifest.releases || []).filter((r) => r.version !== version),
  ];

  // 6. Update doneasap-crm/public/downloads/latest.json (Tauri updater manifest)
  const existingLatest = fs.existsSync(latestJsonPath)
    ? JSON.parse(fs.readFileSync(latestJsonPath, "utf8"))
    : {};
  const nextLatest = {
    version,
    notes: summary,
    pub_date: nowIso,
    deb_url: toAbsoluteDownloadUrl(debUrl),
    platforms: {
      "windows-x86_64": {
        signature:
          winSig ||
          existingLatest?.platforms?.["windows-x86_64"]?.signature ||
          "",
        url: toAbsoluteDownloadUrl(winUrl),
      },
    },
  };

  // 7. Update DEFAULT_VERSION in doneasap-crm/public/downloads/install.sh
  const installShOrig = fs.existsSync(installShPath)
    ? fs.readFileSync(installShPath, "utf8")
    : null;
  const installShNext = installShOrig
    ? installShOrig.replace(
        /^DEFAULT_VERSION="[^"]+"/m,
        `DEFAULT_VERSION="${version}"`
      )
    : null;

  if (opts.dryRun) {
    console.log("[DRY RUN] Would update desktop + CRM manifests to v" + version);
    console.log("New release entry:\n", JSON.stringify(newReleaseEntry, null, 2));
    console.log("New latest.json:\n", JSON.stringify(nextLatest, null, 2));
    return;
  }

  fs.writeFileSync(tauriConfPath, JSON.stringify(tauriConf, null, 2) + "\n", "utf8");
  fs.writeFileSync(cargoPath, cargoNext, "utf8");
  fs.writeFileSync(pkgPath, JSON.stringify(pkgJson, null, 2) + "\n", "utf8");
  fs.writeFileSync(updaterPath, updaterNext, "utf8");
  fs.writeFileSync(
    releasesJsonPath,
    JSON.stringify(releasesManifest, null, 2) + "\n",
    "utf8"
  );
  fs.writeFileSync(
    latestJsonPath,
    JSON.stringify(nextLatest, null, 2) + "\n",
    "utf8"
  );
  if (installShNext !== null) {
    fs.writeFileSync(installShPath, installShNext, "utf8");
  }

  console.log(`Published DoneAsap POS v${version} across doneasap-desktop & doneasap-crm!`);
  console.log(`  - Archive now has ${releasesManifest.releases.length} version(s) on /docs`);
  if (!winSig) {
    console.warn(
      "  ! Warning: --win-sig / --win-sig-file was not provided. Remember to update the Tauri signature in latest.json before deploying signed Windows auto-updates."
    );
  }
}

main();

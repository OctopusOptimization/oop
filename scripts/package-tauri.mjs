import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { downloadOcrAsset, ocrAssets, ocrAssetPath, verifyOcrAsset } from "../app/latex/formula-ocr-assets.ts";

if (process.platform !== "win32" || process.arch !== "x64") {
  throw new Error("Build the Windows x64 package on Windows x64.");
}

const root = fileURLToPath(new URL("../", import.meta.url));
const { version } = JSON.parse(await readFile(path.join(root, "src-tauri", "tauri.conf.json"), "utf8"));
const toolchain = path.join(process.env.LOCALAPPDATA, "CitationStudioTauriToolchain");
const localCargo = path.join(toolchain, "cargo", "bin", "cargo.exe");
const cargo = existsSync(localCargo) ? localCargo : "cargo.exe";
const buildEnv = existsSync(localCargo)
  ? {
      ...process.env,
      CARGO_HOME: path.join(toolchain, "cargo"),
      RUSTUP_HOME: path.join(toolchain, "rustup"),
      PATH: path.dirname(localCargo) + path.delimiter + process.env.PATH,
    }
  : process.env;

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with code ${result.status}`);
}

run(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--config", "desktop/vite.config.ts"]);
const modelFiles = path.join(root, "dist-tauri", ocrAssetPath.slice(1));
await mkdir(modelFiles, { recursive: true });
const modelDirectory = process.env.CITATION_STUDIO_OCR_MODEL_DIR;
for (const asset of [ocrAssets.tokenizer, ocrAssets.wasm, ocrAssets.loader]) {
  const bytes = modelDirectory
    ? await readFile(path.join(modelDirectory, asset.file))
    : await downloadOcrAsset(asset, () => {});
  if (!await verifyOcrAsset(asset, bytes)) throw new Error("Invalid formula OCR asset: " + asset.file);
  await writeFile(path.join(modelFiles, asset.file), bytes);
}
run(cargo, ["build", "--release", "--locked", "--manifest-path", "src-tauri/Cargo.toml"], buildEnv);

run(process.execPath, [path.join(root, "node_modules/@tauri-apps/cli/tauri.js"), "bundle", "--bundles", "nsis", "--ci"], buildEnv);

const output = path.join(root, "outputs");
await mkdir(output, { recursive: true });
const release = await mkdtemp(path.join(output, "tauri-"));
const name = `科研工具集-Rust-${version}-win-x64`;
const portable = path.join(release, name);
const installer = path.join(release, `科研工具集-${version}-win-x64-setup.exe`);
await cp(path.join(root, "src-tauri", "target", "release", "bundle", "nsis", `科研工具集_${version}_x64-setup.exe`), installer);

await mkdir(portable);
await cp(path.join(root, "src-tauri", "target", "release", "research-tools-tauri.exe"), path.join(portable, "科研工具集.exe"));
await cp(path.join(root, "TAURI.md"), path.join(portable, "README.md"));
await cp(path.join(root, "node_modules", "papaparse", "LICENSE"), path.join(portable, "PapaParse-LICENSE.txt"));
await cp(path.join(root, "FORMULA-OCR-NOTICES.md"), path.join(portable, "FORMULA-OCR-NOTICES.md"));
await cp(path.join(root, "FORMULA-OCR-APACHE-LICENSE.txt"), path.join(portable, "FORMULA-OCR-APACHE-LICENSE.txt"));

const archive = path.join(release, `${name}.zip`);
run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $env:CITATION_STUDIO_ZIP_SOURCE,
  $env:CITATION_STUDIO_ZIP_DESTINATION,
  [System.IO.Compression.CompressionLevel]::Optimal,
  $true,
  [System.Text.Encoding]::UTF8
)
`], {
  ...process.env,
  CITATION_STUDIO_ZIP_SOURCE: portable,
  CITATION_STUDIO_ZIP_DESTINATION: archive,
});
console.log(installer);
console.log(archive);

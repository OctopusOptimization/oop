import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { downloadOcrAsset, ocrAssets, ocrAssetPath, verifyOcrAsset } from "../app/latex/formula-ocr-assets.ts";

const windows = process.platform === "win32";
const buildDeb = process.argv.includes("--deb");
if ((!windows && process.platform !== "linux") || process.arch !== "x64") {
  throw new Error("Build the package on an x64 Windows or Linux host.");
}
if (windows && buildDeb) throw new Error("Build the DEB package on x64 Ubuntu.");

const root = fileURLToPath(new URL("../", import.meta.url));
const { version, productName, mainBinaryName, plugins, bundle } = JSON.parse(await readFile(path.join(root, "src-tauri", "tauri.conf.json"), "utf8"));
const tauriCli = path.join(root, "node_modules/@tauri-apps/cli/tauri.js");
const toolchain = windows && process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, "CitationStudioTauriToolchain") : undefined;
const localCargo = toolchain && path.join(toolchain, "cargo", "bin", "cargo.exe");
const bundledToolchain = localCargo && existsSync(localCargo);
const cargo = bundledToolchain ? localCargo : "cargo";
const buildEnv = bundledToolchain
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

if (windows) run(process.execPath, [tauriCli, "bundle", "--bundles", "nsis", "--ci"], buildEnv);

const output = path.join(root, "outputs");
await mkdir(output, { recursive: true });
const release = await mkdtemp(path.join(output, "tauri-"));
const name = `${productName}-${version}-${windows ? "win" : "linux"}-x64`;
const portable = path.join(release, name);
const binary = mainBinaryName + (windows ? ".exe" : "");
const targetDirectory = path.resolve(root, buildEnv.CARGO_TARGET_DIR ?? "src-tauri/target");
const releaseBinaries = path.join(targetDirectory, "release");

await mkdir(portable);
await cp(path.join(releaseBinaries, binary), path.join(portable, binary));
await cp(path.join(root, windows ? "TAURI.md" : "LINUX.md"), path.join(portable, "README.md"));
await cp(path.join(root, "LICENSE"), path.join(portable, "LICENSE"));
for (const [source, target] of Object.entries(bundle.resources)) {
  const destination = path.join(portable, target);
  await mkdir(path.dirname(destination), { recursive: true });
  await cp(path.resolve(root, "src-tauri", source), destination);
}

if (!windows) {
  await chmod(path.join(portable, binary), 0o755);
  const archive = path.join(release, `${name}.tar.gz`);
  run("tar", ["-czf", archive, "-C", release, name]);
  console.log(archive);
  run(process.execPath, [
    "scripts/package-linux-installer.mjs",
    archive,
    "src-tauri/icons/linux.png",
    path.join(release, `${name}-setup.run`),
  ]);
  if (buildDeb) {
    run(process.execPath, [
      "scripts/package-linux-deb.mjs", portable, "src-tauri/icons/linux.png", version,
      path.join(release, `${productName}-${version}-ubuntu-amd64.deb`),
    ]);
  }
  process.exit(0);
}

const installerName = `${name}-setup.exe`;
const installer = path.join(release, installerName);
await cp(path.join(releaseBinaries, "bundle", "nsis", `${productName}_${version}_x64-setup.exe`), installer);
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
const signingKey = process.env.TAURI_SIGNING_PRIVATE_KEY;
if (signingKey || process.env.TAURI_SIGNING_PRIVATE_KEY_PATH) {
  const signingEnv = { ...process.env };
  if (signingKey && existsSync(signingKey)) {
    delete signingEnv.TAURI_SIGNING_PRIVATE_KEY;
    signingEnv.TAURI_SIGNING_PRIVATE_KEY_PATH = path.resolve(signingKey);
  }
  run(process.execPath, [tauriCli, "signer", "sign", "--app-version", version, installer], signingEnv);
  const signature = (await readFile(installer + ".sig", "utf8")).trim();
  const endpoint = plugins.updater.endpoints[0];
  const assetUrl = endpoint.replace("/latest/download/latest.json", `/download/v${version}/${installerName}`);
  await writeFile(
    path.join(release, "latest.json"),
    JSON.stringify({
      version,
      pub_date: new Date().toISOString(),
      platforms: { "windows-x86_64": { signature, url: assetUrl } },
    }, null, 2) + "\n",
  );
}
console.log(installer);
console.log(archive);

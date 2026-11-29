import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rename } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const version = "45.5.0";
const archive = `electron-v${version}-win32-x64.zip`;
const sha256 = "20155c8b8aa5b1f575f3757bdf21490e0bac2f19a65a26ce9ba99bcf9f2c69bd";
const editorVersion = "2.0.0";
const editorName = "rcedit-x64.exe";
const editorSha256 = "3e7801db1a5edbec91b49a24a094aad776cb4515488ea5a4ca2289c400eade2a";

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed with exit code ${result.status}`);
}

async function verifyHash(file, sha256) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest("hex") !== sha256) throw new Error(`${path.basename(file)} checksum mismatch.`);
}

if (process.platform !== "win32" || process.arch !== "x64") {
  throw new Error("Use an x64 Windows development environment to build this package.");
}

const desktop = path.join(root, "desktop");
const { productName, version: productVersion } = JSON.parse(await readFile(path.join(desktop, "package.json"), "utf8"));
const appName = `${productName}-win-x64`;
const exeName = `${productName}.exe`;
const output = path.join(root, "outputs");
await mkdir(output, { recursive: true });
const release = await mkdtemp(path.join(output, "windows-"));
const electronArchive = process.argv[2] ? path.resolve(process.argv[2]) : path.join(release, archive);
if (!process.argv[2]) {
  run("curl.exe", ["--fail", "--location", "--retry", "2", "--connect-timeout", "15", "--max-time", "120", "--output", electronArchive,
    `https://github.com/electron/electron/releases/download/v${version}/${archive}`]);
}
await verifyHash(electronArchive, sha256);

const editor = process.argv[3] ? path.resolve(process.argv[3]) : path.join(release, editorName);
if (!process.argv[3]) {
  run("curl.exe", ["--fail", "--location", "--retry", "2", "--connect-timeout", "15", "--max-time", "60", "--output", editor,
    `https://github.com/electron/rcedit/releases/download/v${editorVersion}/${editorName}`]);
}
await verifyHash(editor, editorSha256);

run(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
  ...process.env,
  CITATION_STUDIO_DESKTOP_BUILD: "1",
  NEXT_TELEMETRY_DISABLED: "1",
});

const packaged = path.join(release, appName);
await mkdir(packaged);
run("tar.exe", ["-xf", electronArchive, "-C", packaged]);
const executable = path.join(packaged, exeName);
await rename(path.join(packaged, "electron.exe"), executable);
run(editor, [
  executable,
  "--set-icon", path.join(root, "public", "favicon.ico"),
  "--set-version-string", "FileDescription", productName,
  "--set-version-string", "ProductName", productName,
  "--set-version-string", "OriginalFilename", exeName,
  "--set-file-version", productVersion,
  "--set-product-version", productVersion,
]);

const resources = path.join(packaged, "resources");
const server = path.join(resources, "server");
const build = path.join(root, ".next-desktop");
await cp(path.join(build, "standalone"), server, {
  recursive: true,
  filter: source => !/^\.(?:env|dev\.vars)(?:\.|$)/i.test(path.basename(source)),
});
await cp(path.join(build, "static"), path.join(server, ".next-desktop", "static"), { recursive: true });
await cp(path.join(root, "public"), path.join(server, "public"), { recursive: true });
await cp(path.join(root, "README.md"), path.join(packaged, "README.md"));

const shell = path.join(resources, "app");
await mkdir(shell);
for (const file of ["main.cjs", "package.json"]) {
  await cp(path.join(desktop, file), path.join(shell, file));
}

const zip = path.join(release, `${appName}.zip`);
run("tar.exe", ["-a", "-cf", zip, "-C", release, appName]);
console.log(zip);

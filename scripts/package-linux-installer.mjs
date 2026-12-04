import { readFile, writeFile } from "node:fs/promises";

const [archivePath, iconPath, installerPath] = process.argv.slice(2);
if (!archivePath || !iconPath || !installerPath) {
  throw new Error("Usage: node scripts/package-linux-installer.mjs <portable.tar.gz> <icon.png> <setup.run>");
}

const [template, icon, archive] = await Promise.all([
  readFile(new URL("./install-linux.sh", import.meta.url), "utf8"),
  readFile(iconPath),
  readFile(archivePath),
]);
if (archive[0] !== 0x1f || archive[1] !== 0x8b) {
  throw new Error("The installer payload must be a gzip archive.");
}

const script = template.replace(/\r\n/g, "\n").replace("@OOP_ICON_BASE64@", icon.toString("base64"));
const header = Buffer.from(`${script.trimEnd()}\n__OOP_ARCHIVE__\n`);
await writeFile(installerPath, Buffer.concat([header, archive]), { mode: 0o755 });
console.log(installerPath);

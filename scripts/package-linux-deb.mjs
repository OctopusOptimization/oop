import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const [portable, iconPath, version, output] = process.argv.slice(2);
if (!portable || !iconPath || !version || !output) {
  throw new Error("Usage: node scripts/package-linux-deb.mjs <portable-dir> <icon.png> <version> <output.deb>");
}

const desktopId = "com.researchtools.oop.deb";
const work = await mkdtemp(path.join(tmpdir(), "oop-deb-"));
const packageRoot = path.join(work, "payload");
const controlDir = path.join(packageRoot, "DEBIAN");
const docDir = path.join(packageRoot, "usr/share/doc/oop");
const systemBinary = path.join(packageRoot, "usr/lib/oop/OOP");

try {
  const icon = await readFile(iconPath);
  const iconSize = `${icon.readUInt32BE(16)}x${icon.readUInt32BE(20)}`;
  const iconDir = path.join(packageRoot, `usr/share/icons/hicolor/${iconSize}/apps`);
  const applicationsDir = path.join(packageRoot, "usr/share/applications");
  await Promise.all([
    controlDir, docDir, path.dirname(systemBinary), path.join(packageRoot, "usr/bin"),
    path.join(work, "debian"), iconDir, applicationsDir,
  ].map(dir => mkdir(dir, { recursive: true })));

  await cp(path.join(portable, "OOP"), systemBinary);
  const launcher = await readFile(new URL("./launch-linux-deb.sh", import.meta.url), "utf8");
  await writeFile(path.join(packageRoot, "usr/bin/oop"), launcher.replace(/\r\n/g, "\n"), { mode: 0o755 });
  await writeFile(path.join(iconDir, `${desktopId}.png`), icon);
  await writeFile(path.join(applicationsDir, `${desktopId}.desktop`), `[Desktop Entry]
Type=Application
Name=OOP (DEB)
Name[zh_CN]=OOP（DEB 安装版）
Comment=Research tools for citations, LaTeX and tasks
Comment[zh_CN]=文献检索、LaTeX 编辑和待办管理
Exec=/usr/bin/oop
Icon=${desktopId}
Terminal=false
Categories=Office;
StartupWMClass=OOP
`);

  const documents = ["README.md", "FORMULA-OCR-NOTICES.md", "FORMULA-OCR-APACHE-LICENSE.txt", "PapaParse-LICENSE.txt", "licenses"];
  await Promise.all(documents.map(name => cp(path.join(portable, name), path.join(docDir, name), { recursive: true })));
  await cp(path.join(portable, "LICENSE"), path.join(docDir, "copyright"));

  // dpkg-shlibdeps needs a source control file even for a prebuilt binary.
  await writeFile(path.join(work, "debian/control"), "Source: oop\n\nPackage: oop\nArchitecture: amd64\n");
  const shlibs = execFileSync("dpkg-shlibdeps", ["-O", `-e${systemBinary}`], { cwd: work, encoding: "utf8" });
  const linked = shlibs.match(/^shlibs:Depends=(.+)$/m)?.[1];
  if (!linked) throw new Error("Could not resolve the OOP binary's Debian runtime dependencies.");
  const size = execFileSync("du", ["-sk", packageRoot], { encoding: "utf8" }).split(/\s+/)[0];
  await writeFile(path.join(controlDir, "control"), `Package: oop
Version: ${version}
Section: science
Priority: optional
Architecture: amd64
Maintainer: OctopusOptimization
Installed-Size: ${size}
Depends: ${linked}, libayatana-appindicator3-1, util-linux
Homepage: https://github.com/OctopusOptimization/oop
Description: OOP research toolkit
 A desktop toolkit for literature, citations, LaTeX and research tasks.
`);
  execFileSync("dpkg-deb", ["--root-owner-group", "--build", packageRoot, output], { stdio: "inherit" });
} finally {
  await rm(work, { recursive: true, force: true });
}

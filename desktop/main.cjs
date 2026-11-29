const { app, BrowserWindow, dialog, shell, utilityProcess } = require("electron");
const { existsSync } = require("node:fs");
const net = require("node:net");
const path = require("node:path");

const hostname = "127.0.0.1";
const applicationName = app.getName();
const previousProfile = path.join(app.getPath("appData"), "Citation Studio");
if (!app.commandLine.hasSwitch("user-data-dir") && existsSync(previousProfile)) {
  app.setPath("userData", previousProfile);
}
let server;
let studio;

async function reservePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, hostname, resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  return port;
}

async function startServer(port) {
  const directory = path.join(process.resourcesPath, "server");
  server = utilityProcess.fork(path.join(directory, "server.js"), [], {
    cwd: directory,
    env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, NODE_ENV: "production", HOSTNAME: hostname, PORT: String(port) },
    stdio: "pipe",
    serviceName: applicationName,
  });
  await new Promise((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(() => reject(new Error("本地服务启动超时。")), 15000);
    server.once("exit", () => {
      clearTimeout(timeout);
      reject(new Error("本地服务未能启动。"));
      if (studio && !studio.isDestroyed()) app.quit();
    });
    server.stderr.resume();
    server.stdout.on("data", chunk => {
      output = (output + chunk.toString()).slice(-2048);
      if (output.includes("Ready in")) {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
}

async function openStudio() {
  const port = await reservePort();
  await startServer(port);
  const origin = `http://${hostname}:${port}`;
  studio = new BrowserWindow({
    title: applicationName,
    icon: path.join(process.resourcesPath, "server", "public", "favicon.ico"),
    width: 1240,
    height: 880,
    minWidth: 420,
    minHeight: 520,
    backgroundColor: "#f4f6fa",
    autoHideMenuBar: true,
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  studio.on("page-title-updated", event => event.preventDefault());
  studio.webContents.on("will-navigate", (event, target) => {
    if (new URL(target).origin !== origin) event.preventDefault();
  });
  studio.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url).catch(() => {});
    return { action: "deny" };
  });
  studio.once("ready-to-show", () => studio.show());
  await studio.loadURL(origin);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!studio || studio.isDestroyed()) return;
    if (studio.isMinimized()) studio.restore();
    studio.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => server?.kill());
  app.whenReady().then(openStudio).catch(error => {
    dialog.showErrorBox(applicationName + "启动失败", error.message);
    app.quit();
  });
}

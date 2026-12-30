const { app, BrowserWindow, session } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const dev = !app.isPackaged && process.argv.includes("--studio-dev");
const channel = dev ? "dev" : "trial";
app.setName(dev ? "Studio Dev" : "Studio Trial");
const profile = path.join(app.getPath("appData"), "mindprints-studio-" + channel);
fs.mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.setAppUserModelId("se.mindprints.studio." + channel);
if (!app.requestSingleInstanceLock()) app.quit();
else {
  let win;
  app.on("second-instance", () => {
    if (win) {
      win.restore();
      win.focus();
    }
  });
  app.whenReady().then(() => {
    const { ipcMain, safeStorage } = require("electron");
    const router = require("./router.cjs").createRouter(profile, safeStorage);
    const partition = "persist:studio-" + channel;
    session
      .fromPartition(partition)
      .setPermissionRequestHandler((w, perm, reply, d) =>
        reply(
          w === win?.webContents &&
            perm === "media" &&
            d.mediaTypes?.every((type) => type === "audio") === true,
        ),
      );
    win = new BrowserWindow({
      width: 1420,
      height: 940,
      minWidth: 920,
      minHeight: 680,
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        additionalArguments: dev ? ["--studio-live-reload"] : [],
        partition,
        spellcheck: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.on("will-prevent-unload", (e) => {
      const choice = require("electron").dialog.showMessageBoxSync(win, {
        message: "Local save incomplete. Close anyway?",
        buttons: ["Keep open", "Close anyway"],
        defaultId: 0,
        cancelId: 0,
      });
      if (choice === 1) e.preventDefault();
    });
    const trusted = (e) =>
      e.sender === win.webContents &&
      e.senderFrame === win.webContents.mainFrame;
    ipcMain.handle("studio:open-link", async (event, address) => {
      if (!trusted(event) || typeof address !== "string") throw Error("Invalid link request");
      const url = new URL(address);
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password)
        throw Error("Web links only");
      await require("electron").shell.openExternal(url.href);
    });
    ipcMain.handle("studio:proof", (event, data) => {
      if (!trusted(event)) throw Error("Invalid window");
      return require("./proof.cjs").run(data);
    });
    ipcMain.handle("studio:request", (e, op, data) => {
      if (!trusted(e)) throw Error("Invalid window");
      return router.call(op, data);
    });
    ipcMain.on("studio:cancel", (e) => {
      if (trusted(e)) router.cancel();
    });
    if (dev) {
      ipcMain.on("studio:reload-ready", (e) => {
        if (trusted(e)) win.webContents.reloadIgnoringCache();
      });
      // Watch the directory so atomic editor saves and Git replacements work.
      let timer;
      const watcher = fs.watch(__dirname, (_, name) => {
        if (!name || !/\.(html|css|js)$|^preload\.cjs$/i.test(name)) return;
        clearTimeout(timer);
        timer = setTimeout(() => win.webContents.send("studio:reload"), 350);
      });
      watcher.on("error", (error) => console.error("Studio reload failed", error));
      win.once("closed", () => {
        clearTimeout(timer);
        watcher.close();
      });
    }
    win.loadFile(path.join(__dirname, "Studio-Trial.html"));
  });
  app.on("window-all-closed", () => app.quit());
}

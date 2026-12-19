const { app, BrowserWindow, session } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
app.setName("Studio Trial");
const profile = path.join(app.getPath("appData"), "mindprints-studio-trial");
fs.mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.setAppUserModelId("se.mindprints.studio.trial");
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
    const partition = "persist:studio-trial";
    session
      .fromPartition(partition)
      .setPermissionRequestHandler((_w, _p, reply) => reply(false));
    win = new BrowserWindow({
      width: 1420,
      height: 940,
      minWidth: 920,
      minHeight: 680,
      autoHideMenuBar: true,
      webPreferences: {
        partition,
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
    win.loadFile(path.join(__dirname, "Studio-Trial.html"));
  });
  app.on("window-all-closed", () => app.quit());
}

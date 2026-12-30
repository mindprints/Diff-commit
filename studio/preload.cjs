const { contextBridge, ipcRenderer } = require("electron");
if (process.argv.includes("--studio-live-reload")) {
  contextBridge.exposeInMainWorld("studioDev", {
    reload: () => ipcRenderer.send("studio:reload-ready"),
    onReload(callback) {
      ipcRenderer.on("studio:reload", () => callback());
    },
  });
}
contextBridge.exposeInMainWorld("studioAI", {
  proof: data => ipcRenderer.invoke("studio:proof", data),
  call: (op, data) => ipcRenderer.invoke("studio:request", op, data),
  openLink: url => ipcRenderer.invoke("studio:open-link", url),
  cancel: () => ipcRenderer.send("studio:cancel"),
});

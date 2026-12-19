const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("studioAI", {
  call: (op, data) => ipcRenderer.invoke("studio:request", op, data),
  cancel: () => ipcRenderer.send("studio:cancel"),
});

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("fares", {
  init: () => ipcRenderer.invoke("app:init"),
  grow: (open) => ipcRenderer.invoke("win:grow", open),
  resize: (w, h) => ipcRenderer.invoke("win:resize", w, h),
  dragStart: () => ipcRenderer.invoke("win:dragstart"),
  dragMove: () => ipcRenderer.invoke("win:dragmove"),
  dragEnd: () => ipcRenderer.invoke("win:dragend"),
  resizeStart: () => ipcRenderer.invoke("win:resizestart"),
  resizeMove: () => ipcRenderer.invoke("win:resizemove"),
  resizeEnd: () => ipcRenderer.invoke("win:resizeend"),
  close: () => ipcRenderer.invoke("win:close"),
  quit: () => ipcRenderer.invoke("win:quit"),
  tasks: () => ipcRenderer.invoke("tasks:list"),
  add: (task) => ipcRenderer.invoke("tasks:add", task),
  toggle: (id) => ipcRenderer.invoke("tasks:toggle", id),
  del: (id) => ipcRenderer.invoke("tasks:del", id),
  testNotify: () => ipcRenderer.invoke("tasks:test-notify"),
  setTheme: (name) => ipcRenderer.invoke("theme:set", name),
  onTasks: (cb) => ipcRenderer.on("tasks:changed", (e, list) => cb(list))
});

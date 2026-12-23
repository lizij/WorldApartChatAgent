// 管理页预加载：只暴露「选择目录」一个只读 IPC（contextIsolation: true）。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wfc', {
  pickDirectory: (defaultPath) => ipcRenderer.invoke('wfc:pick-directory', defaultPath || ''),
});

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getAutoStart: () => ipcRenderer.invoke('get-autostart'),
  setAutoStart: (enable) => ipcRenderer.send('set-autostart', enable),

  // Re-enable confirm() via IPC -> main process dialog
  showConfirm: (message) => ipcRenderer.invoke('show-confirm', message),
});

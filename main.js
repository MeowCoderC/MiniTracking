const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');

function createWindow() {
  const win = new BrowserWindow({
    width: 1000,
    height: 800,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
      // Google Login might require a specific UserAgent to not be blocked
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    },
    icon: path.join(__dirname, 'icon.ico'),
    autoHideMenuBar: true,
    title: "Mini Tracking"
  });

  win.loadFile('index.html');

  // Optional: Open dev tools
  // win.webContents.openDevTools();
}

app.whenReady().then(() => {
  createWindow();

  ipcMain.handle('get-autostart', () => {
    return app.getLoginItemSettings().openAtLogin;
  });

  ipcMain.on('set-autostart', (event, enable) => {
    app.setLoginItemSettings({
      openAtLogin: enable,
      path: process.execPath,
    });
  });

  // FIX: Handle confirm() called from renderer via IPC
  ipcMain.handle('show-confirm', async (event, message) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Cancel', 'OK'],
      defaultId: 1,
      cancelId: 0,
      message: message,
      title: 'Confirm',
    });
    return result.response === 1; // true = OK, false = Cancel
  });

  // FIX: Handle prompt() called from renderer via IPC
  // Electron doesn't have native prompt dialog, so we use a workaround
  // The preload injects a custom HTML-based prompt instead
  ipcMain.handle('show-prompt', async (event, message, defaultValue) => {
    // This is handled by the HTML modal in preload/renderer
    return defaultValue || '';
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

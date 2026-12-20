// SERVERCORE masaüstü kabuğu (Electron ana süreç).
// Oyun dosyaları paketin içindeki dist/ klasöründen açılır; geliştirme sunucusu ya da terminal gerekmez.
// Kayıtlar kullanıcı veri klasöründe durur (Windows: %APPDATA%\SERVERCORE\saves) ve güncellemelerden etkilenmez.
const { app, BrowserWindow, ipcMain, shell, Menu } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

app.setName('SERVERCORE');
const saveDir = () => path.join(app.getPath('userData'), 'saves');
// Yalnızca oyunun kendi anahtarları dosyaya dönüşür; yol içeren ya da tanınmayan anahtarlar reddedilir.
const fileFor = (key) => (/^servercore\.[a-z.]{1,40}$/.test(String(key)) ? path.join(saveDir(), `${key}.json`) : null);

ipcMain.on('save:dir', (event) => { event.returnValue = saveDir(); });
ipcMain.on('save:read', (event, key) => {
  const file = fileFor(key);
  try {
    event.returnValue = file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  } catch {
    event.returnValue = null;
  }
});
ipcMain.on('save:write', (event, key, text) => {
  const file = fileFor(key);
  if (!file || typeof text !== 'string') { event.returnValue = false; return; }
  try {
    fs.mkdirSync(saveDir(), { recursive: true });
    // Önce geçici dosyaya yaz, sonra adını değiştir: yazma yarıda kesilirse eski kayıt bozulmaz.
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
    event.returnValue = true;
  } catch {
    event.returnValue = false;
  }
});
ipcMain.on('save:remove', (event, key) => {
  const file = fileFor(key);
  try { if (file && fs.existsSync(file)) fs.unlinkSync(file); } catch { /* yok say */ }
  event.returnValue = true;
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1024, minHeight: 640,
    backgroundColor: '#060b16', title: 'SERVERCORE', show: false, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => win.show());
  // Oyun dışına çıkan bağlantılar uygulama penceresinde açılmaz.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}

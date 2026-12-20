// Oyun ile kayıt dosyaları arasındaki dar köprü. Oyun kodu dosya sistemine doğrudan erişemez.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('servercoreDesktop', {
  dir: ipcRenderer.sendSync('save:dir'),
  read: (key) => ipcRenderer.sendSync('save:read', key),
  write: (key, text) => ipcRenderer.sendSync('save:write', key, text) === true,
  remove: (key) => { ipcRenderer.sendSync('save:remove', key); },
});

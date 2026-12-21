// Oyun ile kayıt dosyaları arasındaki dar köprü. Oyun kodu dosya sistemine doğrudan erişemez.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('servercoreDesktop', {
  dir: ipcRenderer.sendSync('save:dir'),
  read: (key) => ipcRenderer.sendSync('save:read', key),
  write: (key, text) => ipcRenderer.sendSync('save:write', key, text) === true,
  remove: (key) => { ipcRenderer.sendSync('save:remove', key); },
  /** Kurulu sürüm. */
  version: ipcRenderer.sendSync('app:version'),
  /** Oyun içi güncelleme: denetle, indir ve kur. İndirme adresini ana süreç belirler. */
  update: {
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'),
    selftest: () => ipcRenderer.invoke('update:selftest'),
    /** Otomatik güncelleme: denetler, yeni sürüm varsa indirir; kurulum oyun kapanırken yapılır. */
    auto: () => ipcRenderer.invoke('update:auto'),
    status: () => ipcRenderer.invoke('update:status'),
    onState: (fn) => {
      const handler = (_event, state) => fn(state);
      ipcRenderer.on('update:state', handler);
      return () => ipcRenderer.removeListener('update:state', handler);
    },
    onProgress: (fn) => {
      const handler = (_event, progress) => fn(progress);
      ipcRenderer.on('update:progress', handler);
      return () => ipcRenderer.removeListener('update:progress', handler);
    },
  },
});

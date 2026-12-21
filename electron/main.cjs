// SERVERCORE masaüstü kabuğu (Electron ana süreç).
// Oyun dosyaları paketin içindeki dist/ klasöründen açılır; geliştirme sunucusu ya da terminal gerekmez.
// Kayıtlar kullanıcı veri klasöründe durur (Windows: %APPDATA%\SERVERCORE\saves) ve güncellemelerden etkilenmez.
const { app, BrowserWindow, ipcMain, shell, Menu } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setName('SERVERCORE');
// Kurulumun koyduğu masaüstü / Başlat menüsü kısayolu bu kimliği taşır (package.json > build.appId);
// aynı kimlik olmazsa görev çubuğunda kısayol ile açık pencere ayrı simgeler olarak görünür.
if (process.platform === 'win32') app.setAppUserModelId('com.servercore.simulator');

// Deneme kipi (yalnızca SERVERCORE_SMOKE=1 iken): uygulama kendini açar, yeni oyun / kaydet / yükle / 3D sahne akışlarını
// dener, sonucu SERVERCORE_SMOKE_OUT dosyasına yazar ve penceresini kapatır. Otomatik derleme bunu paketlenmiş EXE üzerinde çalıştırır.
// Gerçek kayıtlara dokunmamak için geçici bir veri klasörü kullanır. SERVERCORE_SMOKE_REAL_DIR=1 verilirse gerçek kullanıcı veri
// klasöründe çalışır ve elle kayıt yuvasının üzerine yazar; bu yalnızca derleme makinesinde kullanılır.
const SMOKE = process.env.SERVERCORE_SMOKE === '1';
if (SMOKE) {
  if (process.env.SERVERCORE_SMOKE_REAL_DIR !== '1') app.setPath('userData', path.join(os.tmpdir(), `servercore-smoke-${process.pid}`));
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
}
let smokeResult = null;

/** Oyun penceresinin içinde çalışır; her adımın sonucunu döndürür. */
async function smokeScript(opts) {
  const steps = [];
  const step = (name, ok, detail) => { steps.push({ name, ok: !!ok, detail: String(detail ?? '') }); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 20000) => {
    const t = Date.now();
    while (Date.now() - t < ms) { try { const v = fn(); if (v) return v; } catch { /* bekle */ } await wait(100); }
    return null;
  };
  try {
    const sc = await until(() => window.__servercore && window.__servercore.scene() && window.__servercore, 30000);
    step('oyun yüklendi', !!sc);
    if (!sc) return steps;
    const store = sc.store;
    const bridge = window.servercoreDesktop;
    step('masaüstü kayıt köprüsü', !!bridge && typeof bridge.dir === 'string' && bridge.dir.length > 0, bridge ? bridge.dir : 'yok');
    if (opts && opts.expectSave) step('önceki oturumun kaydı yerinde (yeniden açılışta korunuyor)', !!(bridge && bridge.read('servercore.save.manual')), '');
    // Kayıt varken oyun açılışta "kayıtlı oyun var" penceresini gösterir; deneme yeni oyunla sürer.
    const startNew = await until(() => document.querySelector('[data-start-new]'), opts && opts.expectSave ? 6000 : 800);
    if (opts && opts.expectSave) step('açılışta kayıtlı oyun penceresi gösterildi', !!startNew && !!document.querySelector('[data-load="manual"]'), '');
    if (startNew) { startNew.click(); await wait(300); }
    const canvas = document.querySelector('canvas');
    const gl = canvas ? canvas.getContext('webgl2') : null;
    let frames = 0;
    const tick = () => { frames++; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    await wait(2500);
    const debug = sc.scene().debug();
    step('3D sahne: WebGL bağlamı açık, kareler çiziliyor', !!gl && !gl.isContextLost() && canvas.width > 200 && frames > 5,
      `${frames} kare / 2,5 sn, ${canvas ? canvas.width : 0}x${canvas ? canvas.height : 0}, ${JSON.stringify(debug).slice(0, 160)}`);
    const key = (k) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    const click = async (sel) => { const el = await until(() => document.querySelector(sel), 6000); if (el) el.click(); return !!el; };
    const setMoney = (money) => store.dispatch((s) => ({ ok: true, state: { ...s, money }, message: '' }));
    const openMenu = async () => { if (!document.querySelector('[data-new-game]')) key('m'); return !!(await until(() => document.querySelector('[data-new-game]'), 6000)); };

    setMoney(4321);
    step('menü açılır', await openMenu());
    await click('[data-new-game]');
    await until(() => document.querySelector('#new-name'), 6000);
    await click('.modal .btn-danger');
    await until(() => store.state.money === 14000, 6000);
    step('yeni oyun: başlangıç bütçesi ve boş tesis', store.state.money === 14000 && store.state.objects.length === 0 && store.state.minute === 0, `kasa ${store.state.money}`);

    // Her denemede farklı bir tutar: önceki oturumdan kalan dosya yanlışlıkla "geçti" saydırmasın.
    const stamp = 20000 + Math.floor(Math.random() * 70000);
    setMoney(stamp);
    await openMenu();
    await click('[data-save]');
    const readSaved = () => { try { const t = bridge.read('servercore.save.manual'); return t && JSON.parse(t).state.money === stamp ? t : null; } catch { return null; } };
    let raw = await until(readSaved, 1500);
    if (!raw) {
      // Yuvada başka bir oyunun kaydı varsa oyun üzerine yazmadan önce sorar.
      const confirm = await until(() => Array.from(document.querySelectorAll('.modal .btn-danger')).find((b) => /Üzerine yaz/.test(b.textContent || '')), 4000);
      if (opts && opts.expectSave) step('başka oyunun kaydının üzerine yazmadan önce onay soruldu', !!confirm, '');
      if (confirm) confirm.click();
      raw = await until(readSaved, 6000);
    }
    step('kaydet: kayıt dosyası yazıldı ve okunabiliyor', !!raw, raw ? `${raw.length} bayt, kasa ${stamp}` : 'bu oturumun kaydı dosyada yok');

    setMoney(1);
    await openMenu();
    await click('[data-load="manual"]');
    await until(() => store.state.money === stamp, 6000);
    step('yükle: kayıttaki durum geri geldi', store.state.money === stamp, `kasa ${store.state.money}`);
  } catch (err) {
    step('beklenmeyen hata', false, err && err.message ? err.message : String(err));
  }
  return steps;
}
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
  if (SMOKE) {
    win.webContents.once('did-finish-load', async () => {
      let steps;
      try {
        steps = await Promise.race([
          win.webContents.executeJavaScript(`(${smokeScript.toString()})(${JSON.stringify({ expectSave: process.env.SERVERCORE_SMOKE_EXPECT_SAVE === '1' })})`, true),
          new Promise((resolve) => setTimeout(() => resolve([{ name: 'zaman aşımı', ok: false, detail: '120 sn içinde bitmedi' }]), 120000)),
        ]);
      } catch (err) {
        steps = [{ name: 'deneme betiği çalışmadı', ok: false, detail: String(err && err.message ? err.message : err) }];
      }
      const file = path.join(saveDir(), 'servercore.save.manual.json');
      steps.push({ name: 'kayıt dosyası kullanıcı veri klasöründe', ok: fs.existsSync(file), detail: file });
      smokeResult = steps;
      win.close();
    });
    win.webContents.once('render-process-gone', (_e, details) => {
      smokeResult = [{ name: 'oyun süreci çöktü', ok: false, detail: details && details.reason }];
      win.destroy();
    });
  }
}

function finishSmoke() {
  const steps = smokeResult ?? [{ name: 'deneme tamamlanmadan pencere kapandı', ok: false, detail: '' }];
  steps.push({ name: 'pencere kapandı, uygulama çıkıyor', ok: true, detail: '' });
  const ok = steps.every((s) => s.ok);
  try {
    if (process.env.SERVERCORE_SMOKE_OUT) fs.writeFileSync(process.env.SERVERCORE_SMOKE_OUT, JSON.stringify({ ok, version: app.getVersion(), steps }, null, 2), 'utf8');
  } catch { /* sonuç yazılamadıysa çıkış kodu yine de bildirir */ }
  app.exit(ok ? 0 : 1);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => (SMOKE ? finishSmoke() : app.quit()));
}

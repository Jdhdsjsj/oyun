// SERVERCORE masaüstü kabuğu (Electron ana süreç).
// Oyun dosyaları paketin içindeki dist/ klasöründen açılır; geliştirme sunucusu ya da terminal gerekmez.
// Kayıtlar kullanıcı veri klasöründe durur (Windows: %APPDATA%\SERVERCORE\saves) ve güncellemelerden etkilenmez.
const { app, BrowserWindow, ipcMain, shell, Menu } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const update = require('./update-core.cjs');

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
    // Belirli bir yuvaya kaydeder; yuvada başka bir oyunun kaydı varsa çıkan onayı verir.
    const saveTo = async (slot, key, askStep) => {
      await openMenu();
      await click(`[data-save-slot="${slot}"]`);
      const readSaved = () => { try { const t = bridge.read(key); return t && JSON.parse(t).state.money === stamp ? t : null; } catch { return null; } };
      let text = await until(readSaved, 1500);
      if (!text) {
        const confirm = await until(() => Array.from(document.querySelectorAll('.modal .btn-danger')).find((b) => /Üzerine yaz/.test(b.textContent || '')), 4000);
        if (askStep) step(askStep, !!confirm, '');
        if (confirm) confirm.click();
        text = await until(readSaved, 6000);
      }
      return text;
    };
    const raw = await saveTo('manual', 'servercore.save.manual', opts && opts.expectSave ? 'başka oyunun kaydının üzerine yazmadan önce onay soruldu' : null);
    step('kaydet: kayıt dosyası yazıldı ve okunabiliyor', !!raw, raw ? `${raw.length} bayt, kasa ${stamp}` : 'bu oturumun kaydı dosyada yok');
    const second = await saveTo('manualb', 'servercore.save.manualb', null);
    step('ikinci kayıt yuvası: ayrı bir dosyaya yazıldı', !!second && !!bridge.read('servercore.save.manual'), second ? `${second.length} bayt` : 'ikinci yuvanın dosyası yok');

    setMoney(1);
    await openMenu();
    await click('[data-load="manual"]');
    await until(() => store.state.money === stamp, 6000);
    step('yükle: kayıttaki durum geri geldi', store.state.money === stamp, `kasa ${store.state.money}`);

    // Oyun içi güncelleme: kurulu sürüm okunur; istenirse son sürüm gerçekten indirilip doğrulanır (kurulmaz).
    step('sürüm köprüsü: kurulu sürüm okunuyor', !!bridge && /^\d+\.\d+\.\d+/.test(String(bridge.version)), bridge ? String(bridge.version) : '');
    if (opts && opts.update) {
      const check = await bridge.update.check();
      step('güncelleme denetimi: GitHub\'daki son sürüm okundu', !!check && check.ok && typeof check.latest === 'string' && check.latest.length > 0, JSON.stringify(check).slice(0, 220));
      const self = await bridge.update.selftest();
      step('güncelleme: son sürümün kurulum dosyası indi; boyut ve SHA-256 tuttu', !!self && self.ok && self.bytes > 10000000, JSON.stringify(self).slice(0, 280));
      // Otomatik güncelleme: oyun güncelse "current"; kendini eski sanıyorsa dosya inip doğrulanmış ("ready") olmalı.
      const autoResult = await bridge.update.auto();
      const want = opts.fakeVersion ? 'ready' : 'current';
      step(`otomatik güncelleme: beklenen durum "${want}"`, !!autoResult && autoResult.phase === want, JSON.stringify(autoResult).slice(0, 200));
    }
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

// ---------------------------------------------------------------------------------------------
// Oyun içi güncelleme: GitHub'daki son sürümü denetler, kurulum dosyasını indirir, doğrular ve çalıştırır.
// İndirme adresini oyun penceresi değil bu süreç belirler; adres yalnızca oyunun kendi deposundaki sürüm dosyası olabilir.
// ---------------------------------------------------------------------------------------------
const agent = () => `SERVERCORE/${app.getVersion()}`;

function getJson(url) {
  return new Promise((resolve, reject) => {
    const headers = { 'User-Agent': agent(), Accept: 'application/vnd.github+json' };
    // Yalnızca otomatik derlemedeki denemede: paylaşılan adreslerin istek sınırına takılmamak için.
    if (SMOKE && process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const req = https.get(url, { headers, timeout: 15000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`GitHub ${res.statusCode} yanıtını verdi.`)); return; }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; if (body.length > 2000000) req.destroy(new Error('Yanıt beklenenden büyük.')); });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch { reject(new Error('Sürüm bilgisi okunamadı.')); } });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Bağlantı zaman aşımına uğradı.')));
    req.on('error', reject);
  });
}

/** Dosyayı indirir ve SHA-256 özetini hesaplar. GitHub'ın kendi dosya sunucularına yönlendirmeleri izler. */
function download(url, dest, onProgress, hops = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': agent(), Accept: 'application/octet-stream' }, timeout: 30000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        let next;
        try { next = new URL(res.headers.location, url); } catch { reject(new Error('Geçersiz yönlendirme.')); return; }
        const known = next.hostname === 'github.com' || next.hostname.endsWith('.githubusercontent.com');
        if (hops >= 5 || next.protocol !== 'https:' || !known) { reject(new Error('Beklenmeyen bir adrese yönlendirildi; indirme durduruldu.')); return; }
        download(next.href, dest, onProgress, hops + 1).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`İndirme ${res.statusCode} yanıtıyla başarısız oldu.`)); return; }
      const hash = crypto.createHash('sha256');
      let bytes = 0;
      const out = fs.createWriteStream(dest);
      res.on('data', (chunk) => { bytes += chunk.length; hash.update(chunk); onProgress(bytes); });
      res.on('error', (err) => { out.destroy(); reject(err); });
      out.on('error', reject);
      out.on('finish', () => resolve({ bytes, sha256: hash.digest('hex') }));
      res.pipe(out);
    });
    req.on('timeout', () => req.destroy(new Error('İndirme zaman aşımına uğradı.')));
    req.on('error', reject);
  });
}

const latestRelease = () => getJson(`https://api.github.com/repos/${update.REPO}/releases/latest`);
const message = (err) => String(err && err.message ? err.message : err);

/** Son sürümün kurulum dosyasını indirir ve doğrular; doğrulanan dosyanın yolunu döndürür. */
async function fetchInstaller(asset, onProgress, folder = 'servercore-guncelleme') {
  const dir = path.join(app.getPath('temp'), folder);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, asset.name);
  const got = await download(asset.url, file, onProgress);
  const problem = update.verifyDownload(asset, got);
  if (problem) {
    try { fs.unlinkSync(file); } catch { /* yok say */ }
    throw new Error(problem);
  }
  return { file, ...got };
}

ipcMain.on('app:version', (event) => { event.returnValue = app.getVersion(); });

// Otomatik güncelleme: yeni sürüm arka planda indirilir ve doğrulanır; oyun kapanırken sessizce kurulur.
const auto = { phase: 'idle', version: '', file: '', error: '' };
const autoState = () => ({ phase: auto.phase, version: auto.version, error: auto.error });
function setAuto(patch) {
  Object.assign(auto, patch);
  for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.isDestroyed()) w.webContents.send('update:state', autoState());
}
// Yalnızca deneme kipinde: oyun kendini eski sanar, böylece Releases'taki son sürüm "yeni" sayılır ve akış uçtan uca sınanır.
const currentVersion = () => (SMOKE && process.env.SERVERCORE_SMOKE_FAKE_VERSION) || app.getVersion();
let installStarted = false;
/** İndirilip doğrulanmış kurulum dosyasını çalıştırır (bir kez). */
function runInstaller(restart) {
  if (installStarted || auto.phase !== 'ready' || !auto.file || !fs.existsSync(auto.file)) return false;
  installStarted = true;
  spawn(auto.file, update.installerArgs(restart), { detached: true, stdio: 'ignore' }).unref();
  return true;
}

ipcMain.handle('update:status', () => autoState());
ipcMain.handle('update:auto', async () => {
  if (process.platform !== 'win32' || !app.isPackaged) return autoState();
  // Hazırlanan dosya silinmişse (geçici klasör temizliği) yeniden indirilir.
  if (auto.phase === 'ready' && !fs.existsSync(auto.file)) Object.assign(auto, { phase: 'idle', file: '' });
  if (auto.phase === 'checking' || auto.phase === 'downloading' || auto.phase === 'ready') return autoState();
  const before = { phase: auto.phase };
  try {
    setAuto({ phase: 'checking', error: '' });
    const info = update.describeRelease(await latestRelease(), currentVersion());
    if (update.autoStep(before, info) !== 'download') {
      setAuto({ phase: 'current', version: info.latest });
      return autoState();
    }
    setAuto({ phase: 'downloading', version: info.latest });
    const { file } = await fetchInstaller(info.asset, () => undefined);
    setAuto({ phase: 'ready', file });
  } catch (err) {
    setAuto({ phase: 'error', error: message(err) });
  }
  return autoState();
});
app.on('will-quit', () => { if (!SMOKE) runInstaller(false); });

ipcMain.handle('update:check', async () => {
  try {
    const info = update.describeRelease(await latestRelease(), app.getVersion());
    return { ok: true, current: app.getVersion(), latest: info.latest, newer: info.newer, size: info.asset ? info.asset.size : 0, page: info.page };
  } catch (err) {
    return { ok: false, current: app.getVersion(), error: message(err), page: update.RELEASES_PAGE };
  }
});

let updating = false;
ipcMain.handle('update:install', async (event) => {
  // Otomatik indirme dosyayı hazırladıysa yeniden indirmeden kur.
  if (runInstaller(true)) {
    setTimeout(() => app.quit(), 800);
    return { ok: true, version: auto.version };
  }
  if (updating) return { ok: false, error: 'Güncelleme zaten sürüyor.' };
  updating = true;
  try {
    const info = update.describeRelease(await latestRelease(), app.getVersion());
    if (!info.newer || !info.asset) return { ok: false, error: 'Kurulacak yeni bir sürüm yok.' };
    if (process.platform !== 'win32') return { ok: false, error: 'Otomatik kurulum yalnızca Windows sürümünde çalışır.' };
    let last = 0;
    const { file } = await fetchInstaller(info.asset, (bytes) => {
      const now = Date.now();
      if (now - last < 200 && bytes < info.asset.size) return;
      last = now;
      if (!event.sender.isDestroyed()) event.sender.send('update:progress', { bytes, total: info.asset.size });
    });
    // Sessiz kurulum: eski sürümün üzerine kurar, bitince oyunu yeniden açar. Kayıtlar kullanıcı veri klasöründe kalır.
    installStarted = true;
    spawn(file, update.installerArgs(true), { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => app.quit(), 800);
    return { ok: true, version: info.latest };
  } catch (err) {
    return { ok: false, error: message(err) };
  } finally {
    updating = false;
  }
});

// Deneme kipinde: sürüm denetimini ve indirme + doğrulama yolunu gerçek GitHub sürümüyle dener; kurulumu çalıştırmaz.
if (SMOKE) {
  ipcMain.handle('update:selftest', async () => {
    try {
      const release = await latestRelease();
      const info = update.describeRelease(release, '0.0.1');
      if (!info.asset) return { ok: false, error: `Son sürümde (${info.latest}) kurulum dosyası bulunamadı.` };
      // Ayrı bir klasöre iner: otomatik güncellemenin hazırladığı dosyaya dokunmaz.
      const got = await fetchInstaller(info.asset, () => undefined, 'servercore-guncelleme-deneme');
      try { fs.unlinkSync(got.file); } catch { /* yok say */ }
      return { ok: true, latest: info.latest, name: info.asset.name, bytes: got.bytes, sha256: got.sha256, digestChecked: !!info.asset.sha256 };
    } catch (err) {
      return { ok: false, error: message(err) };
    }
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1024, minHeight: 640,
    backgroundColor: '#000000', title: 'SERVERCORE', show: false, autoHideMenuBar: true,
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
          win.webContents.executeJavaScript(`(${smokeScript.toString()})(${JSON.stringify({ expectSave: process.env.SERVERCORE_SMOKE_EXPECT_SAVE === '1', update: process.env.SERVERCORE_SMOKE_UPDATE === '1', fakeVersion: process.env.SERVERCORE_SMOKE_FAKE_VERSION || '' })})`, true),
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
  // app.exit() kapanış olaylarını tetiklemez; kapanışta kurulum denemesi istenmişse burada başlatılır.
  if (process.env.SERVERCORE_SMOKE_INSTALL_ON_QUIT === '1') {
    const started = runInstaller(false);
    steps.push({ name: 'kapanışta kurulum: indirilen sürümün kurulum dosyası sessizce başlatıldı', ok: started, detail: `${auto.version} ${auto.file}` });
  }
  steps.push({ name: 'pencere kapandı, uygulama çıkıyor', ok: true, detail: '' });
  const ok = steps.every((s) => s.ok);
  try {
    if (process.env.SERVERCORE_SMOKE_OUT) fs.writeFileSync(process.env.SERVERCORE_SMOKE_OUT, JSON.stringify({ ok, version: app.getVersion(), autoUpdate: autoState(), steps }, null, 2), 'utf8');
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

// Tarayıcı içi uçtan uca doğrulama (v2): gerçek fare ve klavye olaylarıyla oynar.
// Çalıştırma: node tools/e2e.mjs   (önce derle; Playwright + Chrome gerekir)
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { serve } from './serve.mjs';

import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// Ortam değişkenleri: PLAYWRIGHT_FROM (playwright'ın kurulu olduğu node_modules), CHROME (tarayıcı yolu), SHOTS (ekran görüntüsü klasörü), DIST.
const require = createRequire(process.env.PLAYWRIGHT_FROM ?? `${ROOT}/node_modules/`);
const { chromium } = require('playwright');
const SHOTS = process.env.SHOTS ?? `${ROOT}/shots`;
mkdirSync(SHOTS, { recursive: true });
const V1_SAVE = readFileSync(`${ROOT}/tests/fixtures/save-v1.json`, 'utf8');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'GEÇTİ ' : 'KALDI '} ${name}${detail && !ok ? ` — ${detail}` : ''}`);
}

const { server, url } = await serve(process.env.DIST ?? `${ROOT}/dist`);
const browser = await chromium.launch({
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl', '--no-sandbox',
    '--disable-background-networking', '--disable-sync', '--disable-component-update', '--no-first-run', '--disable-default-apps'],
});
const problems = [];
async function newPage(width = 1440, height = 900, init) {
  const context = await browser.newContext({ viewport: { width, height } });
  if (init) await context.addInitScript(init.fn, init.arg);
  const page = await context.newPage();
  page.on('console', (m) => {
    const t = m.text();
    if (/ReadPixels|GPU stall|GL Driver Message/.test(t)) return;
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`[${m.type()}] ${t}`);
  });
  page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
  await page.goto(url);
  await page.waitForFunction(() => !!window.__servercore && !!window.__servercore.scene());
  await page.evaluate(() => window.__servercore.scene().setQuality('low'));
  return page;
}
const G = (page, fn, arg) => page.evaluate(fn, arg);
const st = (page) => G(page, () => {
  const s = window.__servercore.store.getSnapshot();
  const st = s.state;
  return {
    money: st.money, minute: st.minute, objects: st.objects.length, speed: s.speed, mode: st.mode,
    servers: st.objects.reduce((n, o) => n + o.servers.length, 0), contracts: st.contracts.length, service: s.snap.service,
    net: s.snap.net.capacityMbps, plan: st.net.plan, unconnected: s.snap.net.unconnected.length, templates: st.templates.length,
    incidents: st.incidents.length, diagnosed: st.incidents.filter((i) => i.diagnosed).length, alerts: s.snap.alertCount,
    mission: st.mission ? st.mission.title : null, missionOffer: st.missionOffer ? st.missionOffer.title : null,
    chronicle: st.chronicle.map((c) => c.title), company: st.company, hint: st.settings.hintLevel, realNames: st.settings.realNames,
    outage: s.snap.power.outage, pf: s.snap.power.factor, cpu: s.snap.nominal.cpu, gpu: s.snap.nominal.gpu, income: s.snap.dailyIncome,
    version: st.version, legacy: st.net.legacyUplink, mementos: st.mementos.length, day: s.snap.day,
    difficulty: st.difficulty, stage: st.stage, achievements: st.achievements.map((a) => a.id), runId: st.runId,
  };
});
/** Durumu doğrudan değiştirir (yalnızca senaryo kurmak için). */
const patch = (page, fn, arg) => G(page, ([src, arg]) => {
  const store = window.__servercore.store;
  const next = structuredClone(store.state);
  // eslint-disable-next-line no-new-func
  new Function('s', 'arg', `(${src})(s, arg)`)(next, arg);
  store.replace(next);
}, [fn.toString(), arg]);
const cell = (page, x, z) => G(page, ([x, z]) => window.__servercore.scene().cellToClient(x, z, 0), [x, z]);
const clickCell = async (page, x, z) => {
  const p = await cell(page, x, z);
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(120);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(180);
};
const place = async (page, type, x, z) => {
  await page.click(`[data-buy="${type}"]`, { force: true });
  await clickCell(page, x, z);
};
const has = (page, sel) => G(page, (sel) => !!document.querySelector(sel), sel);
const txt = (page, sel) => G(page, (sel) => document.querySelector(sel)?.textContent ?? '', sel);
const toasts = (page) => G(page, () => Array.from(document.querySelectorAll('.toast p')).map((p) => p.textContent).join(' | '));
const closeModal = async (page) => { await page.keyboard.press('Escape'); await page.waitForTimeout(150); };
const runFor = async (page, ms, speed = '3') => { await page.keyboard.press(speed); await page.waitForTimeout(ms); await page.keyboard.press('0').catch(() => {}); await G(page, () => window.__servercore.store.setSpeed(0)); };
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png` });
/** Toplama penceresindeki montaj adımlarını sırayla tamamlar (anakart, işlemci, güç kaynağı, kablolar). */
const assemble = async (page) => {
  for (const step of ['mount-board', 'mount-cpu', 'mount-psu']) {
    if ((await G(page, (st) => document.querySelector(`[data-step="${st}"]`)?.getAttribute('aria-pressed'), step)) !== 'true') await page.click(`[data-step="${step}"]`);
  }
  const cables = await G(page, () => Array.from(document.querySelectorAll('[data-step^="cable-"]')).filter((b) => b.getAttribute('aria-pressed') !== 'true').map((b) => b.getAttribute('data-step')));
  for (const cable of cables) await page.click(`[data-step="${cable}"]`);
};
/** En üstteki (son açılan) pencerenin metni. */
const topModal = (page) => G(page, () => Array.from(document.querySelectorAll('.modal')).at(-1)?.textContent ?? '');
const asmDone = (page) => G(page, () => document.querySelector('[data-assembly-done]')?.getAttribute('data-assembly-done'));

let page; let s;
try {
  // ============================================================ A) Yeni oyun: 6 adımlı kurulum
  page = await newPage();
  s = await st(page);
  check('Yeni oyun: v6 durumu, başlangıç bütçesi, boş oda, normal zorluk', s.version === 6 && s.money === 14000 && s.objects === 0 && s.speed === 0 && s.difficulty === 'normal' && s.stage === 0, JSON.stringify(s));
  const look = await G(page, () => ({ theme: document.documentElement.dataset.theme, scheme: getComputedStyle(document.documentElement).colorScheme, body: getComputedStyle(document.body).backgroundColor, panel: getComputedStyle(document.querySelector('.topbar, header') ?? document.body).backgroundColor, scene: window.__servercore.scene().scene.background.getHex() }));
  check('Varsayılan arayüz tam siyahtır: sayfa zemini ve 3D sahnenin zemini siyah', look.theme === 'siyah' && look.scheme === 'dark' && look.body === 'rgb(0, 0, 0)' && look.scene === 0, JSON.stringify(look));
  check('Eğitim 6 adımlı', (await G(page, () => document.querySelectorAll('.tutorial li, .tutorial-steps li, .tutorial [data-step]').length)) === 6 || /1\s*\/\s*6/.test(await txt(page, '.tutorial')), await txt(page, '.tutorial'));
  await place(page, 'rack_s', 4, 4);
  s = await st(page);
  check('Raf yerleşti ve seçildi', s.objects === 1 && await has(page, '.detail [data-buy-server="eco"]'));
  await page.click('.detail [data-buy-server="bal"]');
  await page.click('.detail [data-buy-server="bal"]');
  s = await st(page);
  check('Hazır şablondan iki sunucu takıldı', s.servers === 2 && s.cpu === 0, `servers ${s.servers} cpu ${s.cpu}`);
  check('Ağ yokken raf bağlı değil ve kapasite sayılmaz', s.unconnected === 1 && /ağa bağlı değil/.test(await txt(page, '.detail')));
  await place(page, 'sw_s', 1, 8);
  s = await st(page);
  check('Anahtar yerleşince raf bağlanır', s.unconnected === 0 && s.net === 0, `net ${s.net}`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  await page.waitForSelector('[data-plan="isp_s"]');
  const isp = await G(page, () => ({ providers: Array.from(document.querySelectorAll('[data-provider]')).map((e) => e.getAttribute('data-provider')).join(), plans: document.querySelectorAll('[data-plan]').length, top: /Omurga 100 Gbps/.test(document.querySelector('[data-plan="isp_an100"]')?.textContent ?? ''), free: /kurulum ücretsiz/.test(document.querySelector('[data-plan="isp_bt200"]')?.textContent ?? ''), shield: /saldırı trafiğini hatta süzer/.test(document.querySelector('[data-plan="isp_kn500"]')?.textContent ?? '') }));
  check('Ağ penceresinde dört internet sağlayıcısı ve yirmi bir tarife listelenir (kurulumsuz, saldırı korumalı ve 100 Gbps seçenekler dahil)', isp.providers === 'marmara,anadolu,bogaz,kalkan' && isp.plans === 21 && isp.free && isp.shield && isp.top, JSON.stringify(isp));
  await shot(page, 'v3-03-saglayicilar');
  await page.click('[data-plan="isp_s"] button');
  s = await st(page);
  check('İnternet tarifesi seçildi: hız ve kurulum ücreti', s.plan === 'isp_s' && s.net === 200 && s.cpu === 48, JSON.stringify({ net: s.net, cpu: s.cpu }));
  await closeModal(page);
  await place(page, 'cool_s', 5, 4);
  await page.keyboard.press('Escape');
  await page.keyboard.press('c');
  await page.waitForSelector('.offer');
  const offerInfo = await G(page, () => Array.from(document.querySelectorAll('.offer')).map((o) => ({ id: o.getAttribute('data-offer'), fits: !!o.querySelector('[data-accept]'), rows: o.querySelectorAll('.cmp tbody tr').length, chips: o.querySelector('.chips')?.textContent })));
  check('Teklifler iş türü, güvenilirlik ve kaynak tablosuyla görünür', offerInfo.length === 4 && offerInfo.every((o) => o.rows >= 3 && /Güvenilirlik/.test(o.chips ?? '')), JSON.stringify(offerInfo));
  const fit = offerInfo.find((o) => o.fits);
  check('Kapasiteye sığan en az bir teklif var', !!fit, JSON.stringify(offerInfo));
  if (fit) await page.click(`[data-offer="${fit.id}"] [data-accept]`);
  await closeModal(page);
  s = await st(page);
  check('Sözleşme kabul edildi, hizmet tam', s.contracts === 1 && s.service === 1 && s.income > 0, JSON.stringify(s));
  const m0 = s.money;
  await runFor(page, 2500, '1');
  s = await st(page);
  check('Simülasyon çalışınca zaman ve para ilerler', s.minute > 0 && s.money !== m0, `minute ${s.minute}`);
  await shot(page, 'v2-01-kurulum');

  // ============================================================ B) Sunucu toplama, şablon, toplu kurulum
  await patch(page, (st) => { st.money = 400000; });
  await clickCell(page, 4, 4);
  await page.click('.detail [data-open="builder"]');
  await page.waitForSelector('.builder');
  check('Yapılandırıcı açılır, varsayılan kurulum uyumlu', (await G(page, () => document.querySelector('[data-build-ok]')?.getAttribute('data-build-ok'))) === '1');
  const price0 = await txt(page, '[data-build-price]');
  await page.selectOption('#f-İşlemci', 'cpu_am64');
  const issue = await txt(page, '.issues');
  check('Uyumsuz işlemci nedeniyle birlikte gösterilir', /soket|platform/i.test(issue) && (await G(page, () => document.querySelector('[data-build-ok]')?.getAttribute('data-build-ok'))) === '0', issue);
  check('Uyumsuzken takma ve kaydetme düğmeleri pasif', (await G(page, () => ['install-build', 'save-template'].every((a) => document.querySelector(`[data-action="${a}"]`)?.getAttribute('aria-disabled') === 'true'))));
  await page.selectOption('#f-Anakart', 'b_am5');
  await page.selectOption('#f-Bellek', 'ram5_32');
  await page.selectOption('#f-Güç-kaynağı', 'psu16');
  const ok2 = await G(page, () => document.querySelector('[data-build-ok]')?.getAttribute('data-build-ok'));
  const price1 = await txt(page, '[data-build-price]');
  check('Uyumlu parçalarla sorun kalkar, toplam fiyat güncellenir', ok2 === '1' && price1 !== price0, `${price0} → ${price1} | ${await txt(page, '.issues')}`);
  await page.fill('#b-name', 'Atölye Düğümü');
  await page.click('[data-action="save-template"]');
  s = await st(page);
  check('Yapılandırma şablon olarak kaydedildi', s.templates === 1 && /Atölye Düğümü/.test(await toasts(page)), await toasts(page));
  // Montaj: parçalar elle takılıp kablolar bağlanmadan sunucu rafa takılamaz.
  const beforeAsm = await G(page, () => { const b = document.querySelector('[data-action="install-build"]'); return { off: b.getAttribute('aria-disabled'), why: b.getAttribute('title') ?? '' }; });
  check('Montaj bitmeden rafa takma düğmesi pasif ve nedenini söyler', beforeAsm.off === 'true' && /montaj/i.test(beforeAsm.why) && (await asmDone(page)) === '0', JSON.stringify(beforeAsm));
  await page.click('[data-step="cable-mb"]');
  check('Güç kaynağı takılmadan kablo bağlanamaz; nedeni gösterilir', /güç kaynağını tak/i.test(await txt(page, '[data-assembly-tip]')), await txt(page, '[data-assembly-tip]'));
  await page.click('[data-step="mount-cpu"]');
  check('Anakart takılmadan işlemci takılamaz', /anakartı tak/i.test(await txt(page, '[data-assembly-tip]')), await txt(page, '[data-assembly-tip]'));
  await assemble(page);
  check('Anakart, işlemci, güç kaynağı takılıp üç kablo bağlanınca montaj tamamlanır', (await asmDone(page)) === '1' && (await G(page, () => document.querySelector('[data-action="install-build"]').getAttribute('aria-disabled'))) !== 'true' && /6\/6/.test(await txt(page, '.steps-title')), await txt(page, '.steps'));
  await shot(page, 'v2-02-yapilandirici');
  await page.click('[data-action="install-build"]');
  await page.waitForTimeout(200);
  s = await st(page);
  check('Toplanan sunucu rafa takıldı (pencere kapandı)', s.servers === 3 && !(await has(page, '.builder')), `servers ${s.servers}`);
  await place(page, 'rack_l', 8, 3);
  const userRef = await G(page, () => Array.from(document.querySelectorAll('.detail [data-template]')).map((e) => e.getAttribute('data-template')).find((r) => /^t\d+$/.test(r)));
  check('Kayıtlı şablon raf panelinde listelenir', !!userRef);
  await page.click(`.detail [data-fill="${userRef}"]`);
  s = await st(page);
  check('"Rafı doldur" boş yuvaları şablonla doldurur', s.servers === 3 + 12, `servers ${s.servers}`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await page.waitForSelector('[data-facility-rack]');
  check('Tesis yönetimi rafları ve toplu işlemleri listeler', (await G(page, () => document.querySelectorAll('[data-facility-rack]').length)) === 2);
  await closeModal(page);

  // ============================================================ B2) Odalar ve taşıma
  let n0 = (await st(page)).objects;
  await place(page, 'gen', 3, 7);
  check('Jeneratör sunucu odasına konamaz; neden söylenir', (await st(page)).objects === n0 && /Yeri: Enerji odası/.test(await toasts(page)), await toasts(page));
  check('Yerleştirme çubuğu nesnenin odasını söyler', /Yeri: Enerji odası/.test(await txt(page, '.placing')));
  await page.keyboard.press('Escape');
  await place(page, 'pdu_s', 10, 5);
  check('Güç ünitesi enerji odasına yerleşir', (await st(page)).objects === n0 + 1);
  await page.keyboard.press('Escape');
  await place(page, 'rack_s', 11, 2);
  check('Raf enerji odasına konamaz', (await st(page)).objects === n0 + 1 && /Yeri: Sunucu odası/.test(await toasts(page)), await toasts(page));
  await page.keyboard.press('Escape');
  await clickCell(page, 4, 4);
  const rackBefore = await G(page, () => { const st = window.__servercore.store.state; const r = st.objects.find((o) => o.x === 4 && o.z === 4); return { id: r.id, servers: r.servers.map((x) => x.id), money: st.money, count: st.objects.length }; });
  await page.click('.detail [data-move]');
  check('Taşıma kipi: çubuk "Taşınıyor" ve "Ücretsiz" der', /Taşınıyor: Kompakt Raf/.test(await txt(page, '.placing')) && /Ücretsiz/.test(await txt(page, '.placing')), await txt(page, '.placing'));
  await clickCell(page, 5, 4);
  check('Dolu kareye taşınamaz (soğutucunun üstü)', /Bu alan dolu/.test(await toasts(page)) && (await G(page, (id) => window.__servercore.store.state.objects.find((o) => o.id === id).x, rackBefore.id)) === 4, await toasts(page));
  await clickCell(page, 2, 7);
  const rackAfter = await G(page, (id) => { const st = window.__servercore.store.state; const r = st.objects.find((o) => o.id === id); return { x: r.x, z: r.z, servers: r.servers.map((x) => x.id), money: st.money, count: st.objects.length }; }, rackBefore.id);
  check('Raf sunucularıyla birlikte yeni yerine taşındı; para ve nesne sayısı değişmedi', rackAfter.x === 2 && rackAfter.z === 7 && JSON.stringify(rackAfter.servers) === JSON.stringify(rackBefore.servers) && rackAfter.money === rackBefore.money && rackAfter.count === rackBefore.count, JSON.stringify(rackAfter));
  check('Taşıma bitince nesne seçili kalır, yerleştirme kipi kapanır', !(await has(page, '.placing')) && /Kompakt Raf/.test(await txt(page, '.detail .panel-title')) && /Sunucu odası/.test(await txt(page, '.detail .panel-sub')));
  await page.click('.detail [data-move]');
  await clickCell(page, 4, 4);
  check('Raf eski yerine geri taşındı', (await G(page, (id) => { const r = window.__servercore.store.state.objects.find((o) => o.id === id); return r.x === 4 && r.z === 4; }, rackBefore.id)));
  await page.keyboard.press('Escape');
  // İkinci sunucu salonu: kilitli başlar, satın alınınca kullanılır.
  n0 = (await st(page)).objects;
  await page.evaluate(() => window.__servercore.scene().setCamera({ x: 6, y: 13, z: 14 }, { x: 5, y: 0, z: 0.5 }));
  await page.waitForTimeout(300);
  await place(page, 'rack_s', 20, 3);
  check('Kilitli ikinci salona nesne konamaz; nasıl açılacağı söylenir', (await st(page)).objects === n0 && /İkinci sunucu salonu henüz açılmadı/.test(await toasts(page)), await toasts(page));
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await page.waitForSelector('[data-unlock="sunucu2"]');
  const mUnlock = (await st(page)).money;
  await page.click('[data-unlock="sunucu2"]');
  check('İkinci salon satın alındı', (await G(page, () => window.__servercore.store.state.unlocked.join())) === 'sunucu2' && Math.abs(mUnlock - (await st(page)).money - 18000) < 1e-6 && !(await has(page, '[data-unlock="sunucu2"]')));
  await closeModal(page);
  await place(page, 'rack_s', 20, 3);
  const hallRack = await G(page, () => { const s = window.__servercore.store.getSnapshot(); const r = s.state.objects.at(-1); return { type: r.type, x: r.x, connected: s.snap.racks[r.id]?.connected }; });
  check('Açılan salona raf yerleşir ve ağa bağlanır', hallRack.type === 'rack_s' && hallRack.x === 20 && hallRack.connected === true && /İkinci sunucu salonu/.test(await txt(page, '.detail .panel-sub')), JSON.stringify(hallRack));
  await shot(page, 'v2-13-ikinci-salon');
  await page.click('.detail [data-remove]');
  await page.click('.modal .btn-danger');
  await page.evaluate(() => window.__servercore.scene().resetCamera());
  await page.waitForTimeout(300);
  await place(page, 'desk', 3, 8);
  check('Çalışma masası sunucu odasına konamaz', /Yeri: Operasyon odası/.test(await toasts(page)), await toasts(page));
  await page.keyboard.press('Escape');
  check('Anahtarlar gerçek ürün ailesi adıyla listelenir (Cisco / Arista)', /Cisco/.test(await txt(page, '[data-buy="sw_s"]')) && /Arista/.test(await txt(page, '[data-buy="sw_l"]')));
  check('Üst çubukta GPU göstergesi var', /GPU/.test(await txt(page, '.stats')));
  // Raf kapağı: seçilince açılır, seçim kalkınca kapanır.
  await clickCell(page, 4, 4);
  await page.waitForTimeout(900);
  const openAngle = await G(page, (id) => window.__servercore.scene().doorAngle(id), rackBefore.id);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(900);
  const closedAngle = await G(page, (id) => window.__servercore.scene().doorAngle(id), rackBefore.id);
  check('Raf seçilince cam kapağı açılır, bırakınca kapanır', openAngle > 1.6 && closedAngle < 0.1, `${openAngle.toFixed(2)} / ${closedAngle.toFixed(2)}`);
  // 3D montaj: kasada yuvaya tıklayarak parça tak / sök.
  await clickCell(page, 4, 4);
  await page.click('.detail [data-open="builder"]');
  await page.waitForFunction(() => !!window.__assembly);
  await page.waitForTimeout(400);
  const click3d = async (kind, index = 0) => { const pt = await G(page, ([k, i]) => window.__assembly.slotClient(k, i), [kind, index]); await page.mouse.click(pt.x, pt.y); await page.waitForTimeout(450); };
  const asmEmpty = await G(page, () => window.__assembly.info());
  check('Yeni sunucuda kasa boş açılır: anakart, işlemci, güç kaynağı takılı değil', !asmEmpty.board && !asmEmpty.cpu && !asmEmpty.psu && asmEmpty.cables[0] === 0 && asmEmpty.ram[1] === 0 && asmEmpty.drive[1] >= 2, JSON.stringify(asmEmpty));
  await click3d('board');
  const asmBoard = await G(page, () => window.__assembly.info());
  check('3D kasada anakartın yerine tıklayınca anakart takılır, bellek yuvaları belirir', asmBoard.board && asmBoard.ram[1] >= 4 && !asmBoard.cpu, JSON.stringify(asmBoard));
  await click3d('cpu');
  await click3d('psu');
  const asmParts = await G(page, () => window.__assembly.info());
  check('İşlemci ve güç kaynağı 3D kasada tıklanarak takılır', asmParts.cpu && asmParts.psu && asmParts.cables[0] === 0 && asmParts.cables[1] === 3, JSON.stringify(asmParts));
  for (const i of [0, 1, 2]) await click3d('cable', i);
  const asmCabled = await G(page, () => window.__assembly.info());
  check('Kablolar bağlantı noktalarına tıklanarak tek tek bağlanır; montaj tamamlanır', asmCabled.cables[0] === 3 && (await asmDone(page)) === '1', JSON.stringify(asmCabled));
  await click3d('cable', 2);
  check('Bağlı kabloya tıklayınca kablo ayrılır; montaj yeniden eksik sayılır', (await G(page, () => window.__assembly.info().cables[0])) === 2 && (await asmDone(page)) === '0');
  await click3d('cable', 2);
  const asm0 = await G(page, () => window.__assembly.info());
  check('3D montaj görünümü: kasa, bellek / disk yuvaları, kablolar', asm0.meshes > 20 && asm0.ram[1] >= 4 && asm0.drive[1] >= 2 && asm0.ram[0] >= 1 && asm0.drive[0] >= 1 && asm0.cables[0] === 3, JSON.stringify(asm0));
  const emptyRam = await G(page, (i) => window.__assembly.slotClient('ram', i), asm0.ram[0]);
  await page.mouse.click(emptyRam.x, emptyRam.y);
  await page.waitForTimeout(500);
  const asm1 = await G(page, () => window.__assembly.info());
  check('Boş bellek yuvasına tıklayınca bellek takılır', asm1.ram[0] === asm0.ram[0] + 1, JSON.stringify(asm1));
  const emptyDrive = await G(page, (i) => window.__assembly.slotClient('drive', i), asm1.drive[0]);
  await page.mouse.click(emptyDrive.x, emptyDrive.y);
  await page.waitForTimeout(500);
  const asm2 = await G(page, () => window.__assembly.info());
  check('Boş disk yuvasına tıklayınca disk takılır; toplamlar güncellenir', asm2.drive[0] === asm1.drive[0] + 1 && (await G(page, () => document.querySelector('[data-build-ok]')?.getAttribute('data-build-ok'))) === '1', JSON.stringify(asm2));
  const filledDrive = await G(page, () => window.__assembly.slotClient('drive', 0));
  await page.mouse.click(filledDrive.x, filledDrive.y);
  await page.waitForTimeout(500);
  const asm3 = await G(page, () => window.__assembly.info());
  check('Dolu yuvaya tıklayınca parça sökülür', asm3.drive[0] === asm2.drive[0] - 1, JSON.stringify(asm3));
  await shot(page, 'v2-09-montaj');
  await closeModal(page);
  await page.click('.detail [data-inspect]');
  await page.waitForFunction(() => !!window.__assembly);
  const asmInspect = await G(page, () => window.__assembly.info());
  check('Takılı sunucunun kasası incelenebilir: parçalar takılı, kablolar bağlı görünür', /Sunucuyu incele/.test(await txt(page, '.modal')) && asmInspect.meshes > 20 && asmInspect.board && asmInspect.cpu && asmInspect.psu && asmInspect.cables[0] === asmInspect.cables[1] && (await asmDone(page)) === '1', JSON.stringify(asmInspect));
  await closeModal(page);
  // Elle kablolama: ikinci bir anahtar koy, rafı ona bağla.
  await place(page, 'sw_s', 9, 9);
  const sw2 = await G(page, () => window.__servercore.store.state.objects.at(-1).id);
  await clickCell(page, 4, 4);
  const linkBefore = await G(page, (id) => window.__servercore.store.getSnapshot().snap.net.links[id], rackBefore.id);
  await page.selectOption('[data-uplink]', String(sw2));
  const linkAfter = await G(page, (id) => window.__servercore.store.getSnapshot().snap.net.links[id], rackBefore.id);
  check('Rafın ağ kablosu elle başka bir anahtara takılır', linkBefore !== sw2 && linkAfter === sw2 && /anahtarına bağlı/.test(await txt(page, '.detail')), `${linkBefore} → ${linkAfter}`);
  await page.selectOption('[data-uplink]', '');
  check('"Otomatik" seçilince en yakın anahtara döner', (await G(page, (id) => window.__servercore.store.getSnapshot().snap.net.links[id], rackBefore.id)) === linkBefore);
  await page.keyboard.press('Escape');
  await shot(page, 'v2-08-odalar');

  // ============================================================ B3) Ekip: isteğe bağlı çalışanlar
  await page.keyboard.press('t');
  await page.waitForSelector('[data-hire="satis"]');
  check('Yeni oyunda çalışan yok; beş rol işe alınabilir', (await G(page, () => window.__servercore.store.state.staff.length)) === 0 && (await G(page, () => document.querySelectorAll('[data-hire]').length)) === 5);
  await page.click('[data-hire="satis"]');
  check('Masa yokken işe alım reddedilir ve neden söylenir', (await G(page, () => window.__servercore.store.state.staff.length)) === 0 && /Boş masa yok/.test(await toasts(page)), await toasts(page));
  await closeModal(page);
  await place(page, 'desk', 11, 7);
  await place(page, 'desk', 12, 7);
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await page.waitForSelector('[data-hire="teknisyen"]');
  await page.click('[data-hire="teknisyen"]');
  await closeModal(page);
  await clickCell(page, 4, 4);
  await page.click('.detail [data-assign-tech]');
  const techRack = await G(page, () => { const st = window.__servercore.store.state; return { rack: st.techRackId, at: st.objects.find((o) => o.id === st.techRackId)?.x }; });
  check('Bakım teknisyeni seçili rafa atanır', techRack.at === 4 && /atamayı kaldır/.test(await txt(page, '.detail [data-assign-tech]')), JSON.stringify(techRack));
  await page.waitForTimeout(300);
  const figTech = await G(page, () => window.__servercore.scene().extrasInfo().figures);
  check('Sahnede çalışan figürü: teknisyen atandığı rafa doğru yürür / rafın başında durur', figTech.length === 1 && figTech[0].role === 'teknisyen' && (figTech[0].pose === 'walk' || figTech[0].pose === 'work'), JSON.stringify(figTech));
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await page.waitForSelector('[data-fire="teknisyen"]');
  await page.click('[data-fire="teknisyen"]');
  const mHire = (await st(page)).money;
  await page.click('[data-hire="satis"]');
  let staffNow = await G(page, () => ({ staff: window.__servercore.store.state.staff, wages: window.__servercore.store.getSnapshot().snap.dailyWages, money: window.__servercore.store.state.money }));
  check('Satış temsilcisi işe alındı: ücret kesildi, maaş günlük gidere eklendi', staffNow.staff.join() === 'satis' && staffNow.wages === 160 && Math.abs(mHire - staffNow.money - 300) < 1e-6 && await has(page, '[data-fire="satis"]'), JSON.stringify(staffNow));
  await closeModal(page);
  // Biri sığan, biri kapasiteyi kat kat aşan iki teklif koy; temsilci yalnızca sığanı imzalamalı.
  await patch(page, (st) => {
    const mk = (id, cpu, customer) => ({ id, customer, blurb: '', profile: 'web', req: { cpu, gpu: 0, ram: 8, storage: 1, net: 10 }, dailyIncome: cpu * 20, durationDays: 5, penalty: 500, expiresDay: 99, sla: 0.99 });
    st.offers = [mk(7001, 30, 'Sığan Müşteri'), mk(7002, 99999, 'Sığmayan Müşteri')];
  });
  const cBefore = (await st(page)).contracts;
  await runFor(page, 4200, '1');
  const deal = await G(page, () => { const s = window.__servercore.store.state; return { contracts: s.contracts.map((c) => c.customer), offers: s.offers.map((o) => o.customer), service: window.__servercore.store.getSnapshot().snap.service }; });
  check('Temsilci sığan teklifi kendiliğinden imzaladı', deal.contracts.includes('Sığan Müşteri') && deal.contracts.length === cBefore + 1, JSON.stringify(deal));
  check('Kapasiteyi aşan teklifi imzalamadı; hizmet tam kaldı', deal.offers.includes('Sığmayan Müşteri') && !deal.contracts.includes('Sığmayan Müşteri') && deal.service === 1, JSON.stringify(deal));
  await page.keyboard.press('t');
  await page.waitForSelector('[data-fire="satis"]');
  await page.click('[data-fire="satis"]');
  staffNow = await G(page, () => ({ staff: window.__servercore.store.state.staff, wages: window.__servercore.store.getSnapshot().snap.dailyWages }));
  check('İşten çıkarınca maaş durur', staffNow.staff.length === 0 && staffNow.wages === 0);
  await closeModal(page);
  await patch(page, (st) => { st.offers = st.offers.filter((o) => o.id !== 7002); });

  // ============================================================ C) Hikâyeli görev
  await patch(page, (st) => {
    st.missionOffer = { id: 9001, defId: 'acilis', title: 'Açılış gecesi', customer: 'Kırlangıç Oyun Atölyesi', story: 'Yeni oyun bu gece yayına giriyor; sunucular ilk saatlerde dolup taşacak.', profile: 'oyun', req: { cpu: 60, gpu: 0, ram: 96, storage: 2, net: 80 }, reward: 7500, prepDays: 3, eventDays: 1, expiresDay: 99 };
  });
  await page.keyboard.press('c');
  await page.waitForSelector('[data-mission="offer"]');
  const mtxt = await txt(page, '.mission');
  check('Görev: hikâye, gereksinimler, hazırlık süresi ve ödül gösterilir', /Açılış gecesi/.test(mtxt) && /Hazırlık süresi\s*3 gün/.test(mtxt) && /₺7\.500/.test(mtxt) && /60 çekirdek/.test(mtxt), mtxt.slice(0, 300));
  await page.click('[data-mission-accept]');
  s = await st(page);
  check('Görev kabul edildi', s.mission === 'Açılış gecesi' && s.missionOffer === null && await has(page, '[data-mission="active"]'));
  await closeModal(page);
  // Hazırlık süresini kısalt: etkinlik birkaç tik sonra başlasın ve kısa sürsün.
  await patch(page, (st) => { st.mission.startMinute = st.minute + 20; st.mission.endMinute = st.minute + 20 + 240; });
  const rep0 = (await G(page, () => window.__servercore.store.state.reputation));
  await runFor(page, 5200);
  s = await st(page);
  const rep1 = (await G(page, () => window.__servercore.store.state.reputation));
  check('Görev tamamlandı: sonuç şirket geçmişine yazıldı', s.mission === null && s.chronicle.some((t) => /Açılış gecesi — Kusursuz/.test(t)), JSON.stringify(s.chronicle));
  check('Kusursuz görev itibarı artırır', rep1 > rep0, `${rep0} → ${rep1}`);

  // ============================================================ D) Arıza araştırma
  await page.click('[data-open="faults"]');
  await page.waitForSelector('[data-hint="1"]');
  check('Açık arıza yokken boş durum açıklanır', /Açık arıza yok/.test(await txt(page, '.modal')));
  await page.click('[data-hint="1"]');
  await closeModal(page);
  s = await st(page);
  check('Yardım seviyesi "Dengeli" seçildi', s.hint === 1);
  const victim = await G(page, () => {
    const store = window.__servercore.store;
    const next = structuredClone(store.state);
    const rack = next.objects.find((o) => o.type === 'rack_l');
    rack.servers[2].parts.fan = 25.02;
    store.replace(next);
    return { rackId: rack.id, serverId: rack.servers[2].id };
  });
  await runFor(page, 2500, '1');
  s = await st(page);
  check('Belirti ortaya çıktı: uyarı sayısı ve bildirim', s.incidents === 1 && s.alerts >= 1 && (await txt(page, '[data-alert-count]')) === '1', JSON.stringify({ i: s.incidents, a: s.alerts }));
  check('Dengeli seviyede teşhis oyuncuya bırakılır', s.diagnosed === 0);
  await page.click('[data-open="faults"]');
  await page.waitForSelector('[data-probe]');
  const itext = await txt(page, '.incident');
  check('Bildirim rafı söyler ama sunucuyu ve parçayı söylemez', /Tam Boy Raf/.test(itext) && !/\d\. sunucu/.test(itext), itext);
  const probe = await G(page, () => Array.from(document.querySelectorAll('[data-probe]')).map((tr) => ({ id: Number(tr.getAttribute('data-probe')), bad: Array.from(tr.querySelectorAll('td')).map((td) => td.classList.contains('bad')) })));
  const flagged = probe.filter((p) => p.bad.some(Boolean));
  check('Ölçümlerde yalnızca arızalı sunucunun çıkış havası sapar', flagged.length === 1 && flagged[0].id === victim.serverId && flagged[0].bad[0] === true, JSON.stringify(flagged));
  await shot(page, 'v2-03-ariza');
  await page.click(`[data-guess="${probe.find((p) => p.id !== victim.serverId).id}:disk"]`);
  await page.click('[data-action="diagnose"]');
  check('Yanlış teşhis reddedilir ve ipucu verir', /Teşhis tutmadı/.test(await toasts(page)), await toasts(page));
  await page.click(`[data-guess="${victim.serverId}:fan"]`);
  await page.click('[data-action="diagnose"]');
  s = await st(page);
  check('Doğru teşhis işaretlenir', s.diagnosed === 1);
  const mBefore = s.money;
  await page.click('[data-action="replace"]');
  s = await st(page);
  check('Parça değişimi arızayı kapatır ve ücreti keser', s.incidents === 0 && s.money < mBefore && (await txt(page, '[data-alert-count]')) === '0', JSON.stringify({ i: s.incidents, a: s.alerts }));
  await closeModal(page);
  // Teknisyen yolu
  await G(page, (v) => { const store = window.__servercore.store; const next = structuredClone(store.state); next.objects.find((o) => o.id === v.rackId).servers[1].parts.disk = 0.001; store.replace(next); }, victim);
  await runFor(page, 1500, '1');
  await page.click('[data-open="faults"]');
  await page.waitForSelector('[data-action="technician"]');
  await page.click('[data-action="technician"]');
  check('Teknisyen çağrıldı', /Teknisyen yolda/.test(await txt(page, '[data-action="technician"]')));
  await closeModal(page);
  await runFor(page, 4200);
  s = await st(page);
  check('Teknisyen süre sonunda arızayı giderdi', s.incidents === 0, `incidents ${s.incidents}`);

  // ============================================================ E) Sadeleştirme: yürüme kipi kaldırıldı
  await page.keyboard.press('Escape');
  const camBefore = await G(page, () => { const c = window.__servercore.scene().camera.position; return [c.x, c.y, c.z]; });
  await page.keyboard.press('v');
  await page.waitForTimeout(150);
  const camAfter = await G(page, () => { const c = window.__servercore.scene().camera.position; return [c.x, c.y, c.z]; });
  check('Yürüme kipi yok: düğmesi görünmez, V tuşu kamerayı değiştirmez', !(await has(page, '[data-toggle="walk"]')) && camAfter.every((v, i) => Math.abs(v - camBefore[i]) < 1e-6), JSON.stringify(camAfter));

  // ============================================================ F) Kesinti, yedek güç, ışıklar
  await place(page, 'pdu_l', 13, 0);
  await page.keyboard.press('Escape');
  check('Güç ünitesiyle güç yeterli hâle gelir', (await st(page)).pf === 1);
  await patch(page, (st) => { st.power.nextOutage = st.minute + 30; st.power.nextOutageMinutes = 600; });
  await runFor(page, 2600, '1');
  s = await st(page);
  let light = await G(page, () => ({ level: window.__servercore.scene().lightLevel, em: window.__servercore.scene().emergency }));
  check('Yedek güç yokken kesinti: güç sıfır, hizmet durur, bildirim gelir', s.outage && s.pf === 0 && s.service === 0, JSON.stringify({ o: s.outage, pf: s.pf }));
  await page.waitForTimeout(1500);
  light = await G(page, () => ({ level: window.__servercore.scene().lightLevel, em: window.__servercore.scene().emergency }));
  check('Kesinti ışıklara yansır: acil durum aydınlatması', light.level < 0.3 && light.em > 0.7, JSON.stringify(light));
  await shot(page, 'v2-05-kesinti');
  await place(page, 'ups', 12, 4);
  await place(page, 'ups', 11, 4);
  await place(page, 'ups', 10, 4);
  await page.keyboard.press('Escape');
  check('Kesinti sırasında alınan UPS dolu gelir', (await G(page, () => window.__servercore.store.state.power.upsCharge)) === 1);
  await runFor(page, 1200, '1');
  s = await st(page);
  await page.waitForTimeout(1500);
  light = await G(page, () => ({ level: window.__servercore.scene().lightLevel, em: window.__servercore.scene().emergency }));
  check('UPS devreye girince hizmet döner, ışıklar kısık yanar', s.outage && s.pf === 1 && s.service === 1 && light.level > 0.5 && light.level < 0.75 && light.em < 0.3, JSON.stringify({ pf: s.pf, light }));
  await patch(page, (st) => { st.power.outageEnd = st.minute + 10; });
  await runFor(page, 1500, '1');
  s = await st(page);
  check('Şebeke gelince kesinti biter ve geçmişe yazılır', !s.outage && s.chronicle.some((t) => /Kesinti/.test(t)), JSON.stringify(s.chronicle));

  // ============================================================ G) Şirket kimliği, hatıra, tercihler
  await page.click('[data-open="company"]');
  await page.waitForSelector('[data-color="mercan"]');
  await page.click('[data-color="mercan"]');
  await page.click('[data-logo="altigen"]');
  await page.fill('#co-name', 'Kuzey Yıldızı Veri');
  await page.click('.field-inline button[type="submit"]');
  s = await st(page);
  const accent = await G(page, () => window.__servercore.scene().accent);
  check('Şirket adı, rengi ve logosu değişir; renk sahneye yansır', s.company.name === 'Kuzey Yıldızı Veri' && s.company.color === 'mercan' && s.company.logo === 'altigen' && accent !== 0x3fe0d0, JSON.stringify(s.company));
  check('Şirket geçmişi görev ve krizi listeler', (await G(page, () => document.querySelectorAll('.chronicle li').length)) >= 2);
  await shot(page, 'v2-06-sirket');
  await closeModal(page);
  check('Alt çubukta yeni şirket adı görünür', /Kuzey Yıldızı Veri/.test(await txt(page, '.quick-company')));
  await clickCell(page, 4, 4);
  const firstServer = await G(page, () => document.querySelector('.detail [data-memento]')?.getAttribute('data-memento'));
  await page.click(`.detail [data-memento="${firstServer}"]`);
  s = await st(page);
  check('İlk sunucu hatıra olarak saklandı', s.mementos === 1 && s.servers === 14, `mementos ${s.mementos} servers ${s.servers}`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('m');
  await page.waitForSelector('[data-pref="sound"]');
  check('Parça adı ayarı kaldırıldı: tek ad seti (gerçek ürün aileleri) kullanılır', !(await has(page, '[data-pref="realNames"]')) && (await st(page)).realNames === true);
  await page.waitForTimeout(300);
  const amb = await G(page, () => { const a = window.__servercore.ambience(); return a ? { active: a.active, levels: a.levels, on: document.querySelector('[data-pref="sound"]').checked } : null; });
  check('Ses varsayılan açıktır: ilk etkileşimde ses bağlamı kurulur, seviyeler hesaplanır', !!amb && amb.on && amb.active && amb.levels.hum > 0 && amb.levels.gen === 0, JSON.stringify(amb));
  // İşaret sesleri: olaylar ses çıkarır; yangın sireni yangın sürerken çalar, oyun duraklayınca susar.
  const cueTest = await G(page, async () => {
    const sc = window.__servercore; const a = sc.ambience(); const store = sc.store;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const before = { ...a.played };
    a.play('alarm'); a.play('success'); a.play('message');
    const keep = store.state.hazards.active; const speed = store.getSnapshot().speed;
    const withFire = structuredClone(store.state);
    withFire.hazards.active = { kind: 'yangin', roomId: 'sunucu', objectId: null, startMinute: withFire.minute, endMinute: withFire.minute + 600, mitigated: false };
    store.replace(withFire); store.setSpeed(1); await wait(250);
    const sirenRunning = a.sirenOn;
    store.setSpeed(0); await wait(250);
    const sirenPaused = a.sirenOn;
    const calm = structuredClone(store.state); calm.hazards.active = keep; store.replace(calm); store.setSpeed(speed); await wait(150);
    return { played: a.played, before, sirenRunning, sirenPaused, sirenAfter: a.sirenOn };
  });
  check('İşaret sesleri çalar (alarm, başarı, mesaj); yangın sireni yangında çalar, duraklatınca ve yangın bitince susar', (cueTest.played.alarm ?? 0) > (cueTest.before.alarm ?? 0) && (cueTest.played.success ?? 0) > (cueTest.before.success ?? 0) && (cueTest.played.message ?? 0) > (cueTest.before.message ?? 0) && cueTest.sirenRunning && !cueTest.sirenPaused && !cueTest.sirenAfter, JSON.stringify(cueTest));
  await page.waitForTimeout(2500);
  const sig = await G(page, () => window.__servercore.ambience().measure());
  check('Ortam sesi gerçekten sinyal üretir (hoparlöre giden düzey ölçüldü, kırpılma yok)', sig.state === 'running' && sig.rms > 0.002 && sig.peak < 0.9, JSON.stringify(sig));
  check('Menüde akıcılık (kare/sn) göstergesi var', /kare\/sn/.test(await txt(page, '[data-fps]')) || /ölçülüyor/.test(await txt(page, '[data-fps]')), await txt(page, '[data-fps]'));
  // Müzik: ölçüler planlanır, ruh hâli oyunun durumunu izler, düzeyi ayrı ayarlanır.
  const mus = await G(page, () => { const a = window.__servercore.ambience(); return { music: a.music, mix: a.mix, on: document.querySelector('[data-pref="music"]').checked }; });
  check('Müzik varsayılan açıktır: ölçüler planlanıp çalınır, ruh hâli seçilir', mus.on && mus.music.bars >= 1 && mus.music.notes >= 4 && ['sakin', 'yogun', 'gergin', 'gece'].includes(mus.music.mood) && mus.mix.music === 0.5 && mus.mix.sound === 0.8, JSON.stringify(mus));
  const tense = await G(page, async () => {
    const sc = window.__servercore; const a = sc.ambience(); const store = sc.store;
    const keep = store.state.power; const speed = store.getSnapshot().speed;
    const out = structuredClone(store.state);
    out.power = { ...out.power, outageStart: out.minute, outageEnd: out.minute + 600 };
    store.replace(out); store.setSpeed(0);
    await new Promise((r) => setTimeout(r, 6500));
    const during = a.music.mood;
    const back = structuredClone(store.state); back.power = keep; store.replace(back); store.setSpeed(speed);
    return { during };
  });
  check('Şebeke kesintisinde müzik gerginleşir', tense.during === 'gergin', JSON.stringify(tense));
  await G(page, () => { const el = document.querySelector('[data-pref="musicVolume"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, '20'); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(250);
  const vol = await G(page, () => ({ mix: window.__servercore.ambience().mix, pref: JSON.parse(localStorage.getItem('servercore.prefs')).musicVolume }));
  check('Müzik düzeyi kaydırıcıyla ayarlanır ve saklanır', vol.mix.music === 0.2 && vol.pref === 0.2, JSON.stringify(vol));
  const cueAll = await G(page, async () => {
    const a = window.__servercore.ambience();
    const list = ['warn', 'day', 'rank_up', 'rank_down', 'place', 'remove', 'buy', 'sign', 'research', 'floor', 'click', 'error'];
    const before = { ...a.played };
    for (const c of list) { a.play(c); await new Promise((r) => setTimeout(r, 80)); }
    return list.filter((c) => (a.played[c] ?? 0) > (before[c] ?? 0)).length;
  });
  check('On iki yeni işaret sesi hatasız çalar (yerleştirme, satın alma, imza, sıra, kat...)', cueAll === 12, String(cueAll));
  await page.click('[data-pref="sound"]');
  await page.waitForTimeout(200);
  check('Sesler menüden kapatılabilir: sesler susar, müzik sürer; tercih saklanır', (await G(page, () => { const a = window.__servercore.ambience(); return a.active && a.mix.sound === 0 && a.mix.music > 0 && JSON.parse(localStorage.getItem('servercore.prefs')).sound === false; })));
  await page.click('[data-pref="music"]');
  await page.waitForTimeout(200);
  check('Müzik de kapatılınca ses motoru durur; tercih saklanır', (await G(page, () => !window.__servercore.ambience().active && JSON.parse(localStorage.getItem('servercore.prefs')).music === false)));
  // Tema: menüden değişir, tercih saklanır.
  await page.click('[data-theme-pick="buz"]');
  const themeLight = await G(page, () => ({ attr: document.documentElement.dataset.theme ?? null, pref: JSON.parse(localStorage.getItem('servercore.prefs')).theme, scheme: getComputedStyle(document.documentElement).colorScheme, scene: window.__servercore.scene().scene.background.getHex() }));
  await page.click('[data-theme-pick="siyah"]');
  const themeBack = await G(page, () => ({ attr: document.documentElement.dataset.theme, scene: window.__servercore.scene().scene.background.getHex(), picks: Array.from(document.querySelectorAll('[data-theme-pick]')).map((b) => b.getAttribute('data-theme-pick')).join() }));
  check('Arayüz teması menüden değişir ve saklanır (Siyah, Buz, Gece Mavisi); sahne zemini temaya uyar', themeLight.attr === 'buz' && themeLight.pref === 'buz' && themeLight.scheme === 'light' && themeLight.scene === 0x060b16 && themeBack.attr === 'siyah' && themeBack.scene === 0 && themeBack.picks === 'siyah,buz,gece', JSON.stringify({ themeLight, themeBack }));

  // ============================================================ H) Kaydet → yeni oyun (serbest) → yükle
  const before = await st(page);
  await page.click('[data-save]');
  await page.waitForTimeout(200);
  await page.keyboard.press('m');
  await page.waitForSelector('[data-new-game]');
  await page.click('[data-new-game]');
  await page.waitForSelector('#new-name');
  await page.fill('#new-name', 'Deneme Sahası');
  await page.click('[data-mode="serbest"]');
  await page.click('.modal .btn-danger, .modal [data-confirm]');
  await page.waitForTimeout(300);
  s = await st(page);
  check('Serbest mod: sınırsız bütçe, yeni şirket adı, boş oda', s.mode === 'serbest' && s.money > 9_000_000 && s.objects === 0 && s.company.name === 'Deneme Sahası', JSON.stringify({ mode: s.mode, money: s.money, co: s.company }));
  check('Serbest mod etiketi görünür', /Serbest mod/.test(await txt(page, '.quick')));
  // Kayıt yuvaları: yeni oyun "Kaydet" deyince boş yuvaya gider, önceki oyunun kaydına dokunmaz.
  await page.keyboard.press('m');
  await page.waitForSelector('[data-save]');
  await page.click('[data-save]');
  await page.waitForTimeout(250);
  const slotsNow = await G(page, () => { const rd = (k) => { const t = localStorage.getItem(k); return t ? JSON.parse(t).state : null; }; return { a: rd('servercore.save.manual')?.company.name, b: rd('servercore.save.manualb')?.company.name, c: rd('servercore.save.manualc')?.company.name ?? null }; });
  check('Yeni oyunun kaydı ikinci yuvaya yazılır; ilk yuvadaki oyun yerinde kalır', slotsNow.a === 'Kuzey Yıldızı Veri' && slotsNow.b === 'Deneme Sahası' && slotsNow.c === null, JSON.stringify(slotsNow));
  await page.keyboard.press('m');
  await page.waitForSelector('[data-save-slot="manual"]');
  check('Menüde üç kayıt yuvası ve otomatik kayıt listelenir', (await G(page, () => Array.from(document.querySelectorAll('.slots [data-slot]')).map((e) => e.getAttribute('data-slot')).join())) === 'manual,manualb,manualc,auto', await txt(page, '.slots'));
  await page.click('[data-save-slot="manual"]');
  await page.waitForTimeout(200);
  check('Başka oyunun kaydının üzerine yazmadan önce onay sorulur', /Kayıt 1 yuvasında başka bir oyun var/.test(await topModal(page)) && /Kuzey Yıldızı Veri/.test(await topModal(page)), (await topModal(page)).slice(0, 200));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  if (!(await has(page, '[data-delete-slot="manualb"]'))) { await page.keyboard.press('m'); await page.waitForSelector('[data-delete-slot="manualb"]'); }
  await page.click('[data-delete-slot="manualb"]');
  await page.waitForTimeout(200);
  const delAsk = await topModal(page);
  await page.click('.modal .btn-danger, .modal [data-confirm]');
  await page.waitForTimeout(200);
  check('Kayıt silmeden önce sorulur; onaylanınca yalnızca o yuva silinir', /Kayıt 2/.test(delAsk) && /geri getirilemez/.test(delAsk) && (await G(page, () => localStorage.getItem('servercore.save.manualb') === null && localStorage.getItem('servercore.save.manual') !== null)), delAsk.slice(0, 160));
  if (!(await has(page, '[data-load="manual"]'))) await page.keyboard.press('m');
  await page.waitForSelector('[data-load="manual"]');
  await page.click('[data-load="manual"]');
  await page.waitForTimeout(300);
  s = await st(page);
  check('Kayıt yüklendi: tesis, şablonlar, şirket, geçmiş, hatıra korunur', s.objects === before.objects && s.servers === before.servers && s.templates === 1 && s.company.name === 'Kuzey Yıldızı Veri' && s.mementos === 1 && s.chronicle.length === before.chronicle.length && s.mode === 'kariyer' && Math.abs(s.money - before.money) < 1e-6, JSON.stringify(s));
  await page.context().close();

  // ============================================================ I) v1 kaydını arayüzden yükleme
  page = await newPage(1440, 900, { fn: (save) => { if (!localStorage.getItem('servercore.save.manual')) localStorage.setItem('servercore.save.manual', save); }, arg: V1_SAVE });
  check('Eski kayıt varken açılışta devam seçeneği sunulur', await has(page, '[data-load="manual"]'));
  await page.click('[data-load="manual"]');
  await page.waitForTimeout(400);
  s = await st(page);
  const v1 = JSON.parse(V1_SAVE).state;
  check('v1 kaydı v6\'ya taşınarak yüklendi: nesne, sunucu, para, sözleşme', s.version === 6 && s.objects === v1.objects.length && s.servers === v1.objects.reduce((n, o) => n + o.servers.length, 0) && Math.abs(s.money - v1.money) < 1e-6 && s.contracts === v1.contracts.length && s.legacy === true, JSON.stringify(s));
  check('Taşınan tesis hizmet vermeye devam eder', s.service === 1 && s.income > 0 && s.unconnected === 0);
  const raw = await G(page, () => JSON.parse(localStorage.getItem('servercore.save.manual')).version);
  check('Diskteki eski kayıt yükleme sırasında değiştirilmez', raw === 1, `sürüm ${raw}`);
  await clickCell(page, v1.objects[0].x, v1.objects[0].z);
  const dtxt = await txt(page, '.detail');
  check('Taşınan sunucular panelde eski adları ve durumlarıyla görünür', /Ekonomik Sunucu/.test(dtxt) && /Dengeli Sunucu/.test(dtxt), dtxt.slice(0, 200));
  await runFor(page, 2500, '1');
  const s2 = await st(page);
  check('Taşınan oyun oynanmaya devam eder', s2.minute > s.minute && s2.service === 1);
  await shot(page, 'v2-07-v1-kayit');
  await page.context().close();

  // ============================================================ J) Bozuk kayıt
  page = await newPage(1440, 900, { fn: () => localStorage.setItem('servercore.save.manual', '{"app":"servercore","version":2,"state":{"money":"x"'), arg: null });
  const startTxt = await txt(page, '.modal');
  check('Bozuk kayıt çökertmez; anlaşılır biçimde bildirilir', /bozuk|okunamadı|yüklenemiyor/i.test(startTxt), startTxt.slice(0, 200));
  await page.context().close();

  // ============================================================ J2) Zorluk, hedef aşamaları, başarımlar, avlu
  page = await newPage();
  await page.keyboard.press('m');
  await page.waitForSelector('[data-new-game]');
  await page.click('[data-new-game]');
  await page.waitForSelector('[data-difficulty="kolay"]');
  const diffs = await G(page, () => Array.from(document.querySelectorAll('[data-difficulty]')).map((b) => `${b.getAttribute('data-difficulty')}:${b.getAttribute('aria-checked')}`).join());
  check('Yeni oyun penceresinde üç zorluk seçeneği var; normal seçili gelir', diffs === 'kolay:false,normal:true,zor:false', diffs);
  await page.click('[data-difficulty="kolay"]');
  await page.click('.modal .btn-danger, .modal [data-confirm]');
  await page.waitForTimeout(300);
  s = await st(page);
  check('Kolay zorluk: başlangıç parası ₺22.000', s.difficulty === 'kolay' && s.money === 22000 && s.stage === 0, JSON.stringify({ d: s.difficulty, m: s.money }));
  check('Hedef paneli ilk aşamayı gösterir', /Hedef 1\/9: İlk adım/.test(await txt(page, '[data-goal-stage]')) && /\/ 50 çekirdek/.test(await G(page, () => document.querySelector('[data-goal-stage]').parentElement.textContent)), await G(page, () => document.querySelector('[data-goal-stage]').parentElement.textContent.slice(-220)));
  await patch(page, (st) => { st.money = 300000; st.settings.disasters = false; });
  await place(page, 'rack_s', 4, 4);
  for (let i = 0; i < 3; i++) await page.click('.detail [data-buy-server="bal"]');
  await place(page, 'sw_s', 1, 8);
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  await page.waitForSelector('[data-plan="isp_s"]');
  await page.click('[data-plan="isp_s"] button');
  await closeModal(page);
  await runFor(page, 1200, '1');
  s = await st(page);
  check('İlk hedef tamamlanır (72 çekirdek, %60 memnuniyet): sıradaki hedefe geçilir, kasa değişmez', s.stage === 1 && /Hedef 2\/9: Mahalle sunucusu/.test(await txt(page, '[data-goal-stage]')) && s.chronicle.includes('İlk adım'), JSON.stringify({ stage: s.stage, cpu: s.cpu, goal: await txt(page, '[data-goal-stage]') }));
  check('Başarım kazanılır ve bildirilir: ilk sunucu', s.achievements.includes('ilk_sunucu') && /Başarım kazanıldı|Hedef tamamlandı/.test(await toasts(page)), JSON.stringify(s.achievements) + ' | ' + (await toasts(page)).slice(0, 200));
  await page.keyboard.press('Escape');
  await page.keyboard.press('b');
  await page.waitForSelector('.stages');
  const prog = await G(page, () => ({
    stages: Array.from(document.querySelectorAll('[data-stage]')).map((e) => e.getAttribute('data-stage-status')).join(),
    badges: document.querySelectorAll('[data-achievement]').length,
    got: Array.from(document.querySelectorAll('[data-achievement][data-got="1"]')).map((e) => e.getAttribute('data-achievement')),
    fits: (() => { const r = document.querySelector('.modal').getBoundingClientRect(); return r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1; })(),
  }));
  check('Hedefler ve başarımlar penceresi (B): dokuz aşama, yirmi bir başarım, kazanılanlar işaretli', prog.stages === 'done,now,next,next,next,next,next,next,next' && prog.badges === 21 && prog.got.includes('ilk_sunucu') && prog.fits && /Kolay/.test(await txt(page, '.modal')), JSON.stringify(prog));
  await shot(page, 'v3-01-hedefler');
  await closeModal(page);
  // Ekipler: aynı işe birden çok çalışan.
  await place(page, 'desk', 11, 8);
  await place(page, 'desk', 12, 8);
  await place(page, 'desk', 16, 12);
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await page.waitForSelector('[data-hire="satis"]');
  await page.click('[data-hire="satis"]');
  await page.waitForSelector('[data-hire-more="satis"]');
  await page.click('[data-hire-more="satis"]');
  await page.waitForTimeout(200);
  const team = await G(page, () => ({ staff: window.__servercore.store.state.staff.join(), chip: document.querySelector('[data-team="satis"]')?.textContent, fire: document.querySelector('[data-fire="satis"]')?.textContent, wages: window.__servercore.store.getSnapshot().snap.dailyWages, eff: window.__servercore.store.getSnapshot().snap.staffEff.satis }));
  check('Aynı işe ikinci çalışan alınır: ekip 2 kişi, maaş iki katı, etki 1,5 kat', team.staff === 'satis,satis' && /2 kişi/.test(team.chip ?? '') && /Bir kişiyi çıkar/.test(team.fire ?? '') && team.wages === 320 && Math.abs(team.eff - 1.5) < 1e-9, JSON.stringify(team));
  await page.click('[data-hire-more="satis"]');
  await page.waitForTimeout(200);
  const full = await G(page, () => { const b = document.querySelector('[data-hire-more="satis"]'); return { n: window.__servercore.store.state.staff.length, off: b.getAttribute('aria-disabled'), why: b.getAttribute('title') }; });
  check('Bir işte en çok üç kişi çalışır: üçüncüden sonra düğme pasifleşir ve nedenini söyler', full.n === 3 && full.off === 'true' && /en çok 3 kişi/.test(full.why ?? ''), JSON.stringify(full));
  await page.click('[data-fire="satis"]');
  await page.waitForTimeout(150);
  check('Ekipten çıkarma kişi kişidir', (await G(page, () => window.__servercore.store.state.staff.join())) === 'satis,satis');
  await page.waitForTimeout(400);
  const figs = await G(page, () => window.__servercore.scene().extrasInfo().figures.map((f) => f.role).join());
  check('Sahnede ekipteki her kişi için bir figür var', figs === 'satis,satis', figs);
  // Katlar: üst kat odaları Tesis penceresinden satın alınır.
  const upRooms = await G(page, () => Array.from(document.querySelectorAll('[data-unlock]')).map((b) => b.getAttribute('data-unlock')).join());
  const moneyBeforeFloor = (await st(page)).money;
  await page.click('[data-unlock="kat1a"]');
  await page.waitForTimeout(200);
  check('Tesis penceresinde üst katın dört odası satın alınabilir; A salonu ₺26.000', /kat1a/.test(upRooms) && /kat1enerji/.test(upRooms) && /kat1ofis/.test(upRooms) && /kat1b/.test(upRooms) && moneyBeforeFloor - (await st(page)).money === 26000, upRooms);
  await closeModal(page);
  const floorBtns = await G(page, () => Array.from(document.querySelectorAll('[data-floor]')).map((b) => `${b.getAttribute('data-floor')}:${b.getAttribute('aria-checked')}`).join());
  await page.click('[data-floor="1"]');
  await page.waitForTimeout(400);
  const up0 = await G(page, () => ({ floor: window.__servercore.scene().activeFloor, shown: window.__servercore.scene().shownObjectIds().length, all: window.__servercore.store.state.objects.length, figs: window.__servercore.scene().extrasInfo().figures.length }));
  check('Kat seçici: 1. kata geçilince yalnızca o katın nesneleri görünür (boş), zemin kattaki çalışanlar görünmez', floorBtns === '1:false,0:true' && up0.floor === 1 && up0.shown === 0 && up0.all > 0 && up0.figs === 0, JSON.stringify({ floorBtns, up0 }));
  await place(page, 'rack_s', 31, 3);
  const upRack = await G(page, () => { const st = window.__servercore.store.state; const o = st.objects.find((x) => x.x === 31 && x.z === 3); return o ? { type: o.type, shown: window.__servercore.scene().shownObjectIds().includes(o.id), label: document.querySelector('.detail h2, .detail .panel-title')?.textContent ?? '', sub: document.querySelector('.detail .panel-sub')?.textContent ?? '' } : null; });
  check('1. kata raf kurulur: nesne üst katın karesindedir ve adı katı söyler', !!upRack && upRack.type === 'rack_s' && upRack.shown && /1\. kat A salonu/.test(upRack.sub) , JSON.stringify(upRack));
  await shot(page, 'v3-04-ust-kat');
  await page.keyboard.press('Escape');
  await page.keyboard.press('k');
  await page.waitForTimeout(400);
  const down = await G(page, () => { const sc = window.__servercore.scene(); const st = window.__servercore.store.state; const up = st.objects.find((x) => x.x === 31 && x.z === 3); return { floor: sc.activeFloor, hidesUpper: !sc.shownObjectIds().includes(up.id), shown: sc.shownObjectIds().length, figs: sc.extrasInfo().figures.length }; });
  check('K tuşu zemin kata döndürür: üst kattaki raf görünmez, zemin kattakiler ve çalışanlar görünür', down.floor === 0 && down.hidesUpper && down.shown > 0 && down.figs === 2, JSON.stringify(down));
  // Avlu: güneş panelleri araştırmadan sonra, jeneratörün dış ünitesi jeneratör kurulunca görünür.
  const yard0 = await G(page, () => window.__servercore.scene().extrasInfo());
  await patch(page, (st) => { st.research.done = ['dagitim', 'gunes']; });
  await place(page, 'gen', 10, 2);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const yard1 = await G(page, () => window.__servercore.scene().extrasInfo());
  check('Dışarıda güneş panelleri (araştırmadan sonra) ve jeneratörün yakıt tankı ile bacası (jeneratör kurulunca) görünür', !yard0.solar && !yard0.yard && yard1.solar && yard1.solarPanels === 6 && yard1.yard && !yard1.generatorRunning, JSON.stringify({ yard0, yard1 }));
  await G(page, () => window.__servercore.scene().setCamera({ x: 19, y: 7.5, z: 8.5 }, { x: 9, y: 0.6, z: -1 }));
  await page.waitForTimeout(700);
  await shot(page, 'v3-02-avlu');
  await page.context().close();

  // ============================================================ J2) Oyunun sonu: sıralama, büyüme hedefleri, senaryolar
  page = await newPage(1440, 900);
  await page.keyboard.press('b');
  await page.waitForSelector('.ranks');
  let rk = await G(page, () => ({
    rows: Array.from(document.querySelectorAll('[data-rank-row]')).map((e) => e.getAttribute('data-rank-row')),
    me: document.querySelector('[data-rank-player="1"]')?.querySelector('.rank-no')?.textContent,
    count: document.querySelector('[data-rank]')?.textContent,
    main: document.querySelector('[data-stage="3"] strong')?.textContent,
    late: document.querySelector('[data-stage="8"] .plan-meta')?.textContent,
    fits: (() => { const r = document.querySelector('.modal').getBoundingClientRect(); return r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1; })(),
  }));
  check('Bölge sıralaması: beş rakip ve oyuncu listelenir, yeni tesis son sıradadır', rk.rows.length === 6 && rk.rows.at(-1) === 'oyuncu' && rk.me === '6' && rk.count === '6/6' && rk.fits, JSON.stringify(rk));
  check('Hedef listesi ana hedefi işaretler; son hedef bölge liderliğidir', /ana hedef/.test(rk.main ?? '') && /bölge liderliği/.test(rk.late ?? ''), JSON.stringify({ main: rk.main, late: rk.late }));
  await closeModal(page);
  // Büyük ve itibarlı tesis sıralamada yükselir; ana hedeften sonraki hedef üst kat odası ister.
  await patch(page, (st) => { st.money = 5_000_000; st.settings.disasters = false; st.reputation = 96; st.stage = 4; st.flags.won = true; st.flags.everAccepted = true; st.power.nextOutage = 99999999; });
  await place(page, 'pdu_l', 11, 1);
  await place(page, 'pdu_l', 12, 1);
  await place(page, 'rack_l', 3, 3);
  for (let i = 0; i < 6; i++) await page.click('.detail [data-buy-server="perf"]');
  await place(page, 'sw_s', 1, 8);
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  await page.waitForSelector('[data-plan="isp_m"]');
  await page.click('[data-plan="isp_m"] button');
  await closeModal(page);
  s = await st(page);
  const goalText = await G(page, () => document.querySelector('[data-goal-stage]').parentElement.textContent);
  check('Ana hedeften sonra panel büyüme hedefini gösterir: üst kat odası koşulu görünür', /Hedef 5\/9: İki katlı tesis/.test(await txt(page, '[data-goal-stage]')) && /Üst kat odası/.test(goalText) && /Bölge sırası/.test(goalText), goalText.slice(0, 300));
  await page.keyboard.press('b');
  await page.waitForSelector('.ranks');
  rk = await G(page, () => ({
    me: Number(document.querySelector('[data-rank-player="1"]')?.querySelector('.rank-no')?.textContent),
    meters: document.querySelectorAll('[data-stage="4"] .meter').length,
  }));
  check('384 çekirdek ve %96 memnuniyetle sıra yükselir; süren hedefin üç koşulu ayrı ayrı ölçülür', s.cpu === 384 && rk.me >= 2 && rk.me <= 4 && rk.meters === 3, JSON.stringify({ cpu: s.cpu, ...rk }));
  await shot(page, 'v4-01-siralama');
  await closeModal(page);
  // Senaryo seçimi ve senaryo oyunu.
  await page.keyboard.press('m');
  await page.waitForSelector('[data-new-game]');
  await page.click('[data-new-game]');
  await page.waitForSelector('[data-scenario-select]');
  const scList = await G(page, () => Array.from(document.querySelectorAll('[data-scenario-select] option')).map((o) => o.value).join());
  check('Yeni oyun penceresinde altı senaryo seçilebilir; önce "senaryo yok" gelir', scList === ',devralinan,yapay_zeka,firtina,dar_butce,hizli,zirve', scList);
  await page.selectOption('[data-scenario-select]', 'devralinan');
  await page.waitForSelector('[data-scenario-info="devralinan"]');
  const scInfo = await G(page, () => ({ text: document.querySelector('[data-scenario-info]').textContent, mode: document.querySelectorAll('[data-mode]').length, fits: (() => { const r = document.querySelector('.modal').getBoundingClientRect(); return r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1; })() }));
  check('Senaryo seçilince öyküsü, hedefi ve süresi görünür; mod ve zorluk seçimi kalkar', /150 çekirdek/.test(scInfo.text) && /25 gün/.test(scInfo.text) && scInfo.mode === 0 && scInfo.fits, JSON.stringify(scInfo).slice(0, 300));
  await shot(page, 'v4-02-senaryo-secimi');
  await page.click('.modal .btn-danger, .modal [data-confirm]');
  await page.waitForTimeout(400);
  s = await st(page);
  const scState = await G(page, () => { const st = window.__servercore.store.getSnapshot().state; return { scenario: st.scenario, rep: st.reputation, contracts: st.contracts.length, worn: st.objects.flatMap((o) => o.servers).every((v) => v.health < 80) }; });
  check('Devralınan tesis senaryosu: ₺9.000, beş yıpranmış sunucu, iki müşteri, düşük itibar', s.money === 9000 && s.servers === 5 && scState.contracts === 2 && scState.worn && scState.rep < 50 && scState.scenario?.id === 'devralinan' && scState.scenario?.result === 'suruyor', JSON.stringify({ money: s.money, servers: s.servers, ...scState }));
  check('Hedef panelinde senaryo ve kalan gün yazar', /Devralınan tesis · kalan 25 gün/.test(await txt(page, '[data-scenario-line]')), await txt(page, '[data-scenario-line]'));
  await page.keyboard.press('b');
  await page.waitForSelector('[data-scenario="devralinan"]');
  check('Hedefler penceresi senaryonun durumunu gösterir', /kalan 25 gün/.test(await txt(page, '[data-scenario-status]')), await txt(page, '[data-scenario-status]'));
  await shot(page, 'v4-03-senaryo');
  await closeModal(page);
  // Hedef tutunca senaryo kazanılır ve pencereyle bildirilir.
  await patch(page, (st) => { st.reputation = 95; st.money = 5_000_000; st.settings.disasters = false; st.power.nextOutage = 99999999; for (const c of st.contracts) c.satisfaction = 95; });
  await place(page, 'pdu_l', 12, 2);
  await place(page, 'rack_l', 6, 3);
  for (let i = 0; i < 3; i++) await page.click('.detail [data-buy-server="perf"]');
  await page.keyboard.press('Escape');
  await runFor(page, 1500, '2');
  await page.waitForSelector('[data-scenario-dialog]', { timeout: 8000 });
  const scWin = await G(page, () => ({ kind: document.querySelector('[data-scenario-dialog]').getAttribute('data-scenario-dialog'), text: document.querySelector('.modal').textContent, result: window.__servercore.store.getSnapshot().state.scenario.result }));
  check('Senaryo hedefi tutunca "Senaryo tamamlandı" penceresi açılır ve sonuç kaydedilir', scWin.kind === 'kazanildi' && /Devralınan tesis/.test(scWin.text) && scWin.result === 'kazanildi', JSON.stringify(scWin).slice(0, 300));
  await shot(page, 'v4-04-senaryo-tamam');
  await page.context().close();

  // ============================================================ J3) Rehber, yürüme yolları, bina ve ayrıntılı modeller
  page = await newPage(1440, 900);
  await page.waitForSelector('.tutorial');
  let gd = await G(page, () => ({ step: document.querySelector('.tutorial').getAttribute('data-guide-step'), chapter: document.querySelector('[data-guide-chapter-name]').textContent, dots: document.querySelectorAll('.tutorial-steps li').length }));
  check('Rehber şeridi ilk bölümle açılır: Temel kurulum, 0/18, altı adım', gd.step === 'raf' && /Temel kurulum · 0\/18/.test(gd.chapter) && gd.dots === 6, JSON.stringify(gd));
  await page.click('[data-guide-skip]');
  await page.waitForTimeout(150);
  gd = await G(page, () => ({ step: document.querySelector('.tutorial').getAttribute('data-guide-step'), skipped: JSON.parse(localStorage.getItem('servercore.prefs')).guideSkipped }));
  check('"Adımı geç" sıradaki adıma atlar ve tercih olarak saklanır', gd.step === 'sunucu' && gd.skipped.join() === 'raf', JSON.stringify(gd));
  await page.keyboard.press('y');
  await page.waitForSelector('.guide-list');
  const gm = await G(page, () => ({
    items: document.querySelectorAll('[data-guide-item]').length, chapters: document.querySelectorAll('[data-guide-chapter-box]').length,
    now: document.querySelector('[data-guide-status="now"]')?.getAttribute('data-guide-item'),
    skippedLabel: /geçildi/.test(document.querySelector('[data-guide-item="raf"]').textContent),
    fits: (() => { const r = document.querySelector('.modal').getBoundingClientRect(); return r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1; })(),
  }));
  check('Rehber penceresi (Y): dört bölümde on sekiz adım; sıradaki ve geçilen adım işaretli', gm.items === 18 && gm.chapters === 4 && gm.now === 'sunucu' && gm.skippedLabel && gm.fits, JSON.stringify(gm));
  await shot(page, 'v4-05-rehber');
  await page.click('[data-guide-go="masa"]');
  await page.waitForTimeout(200);
  check('Rehberdeki düğme ilgili yere götürür: "Masa seç" masa yerleştirmeyi başlatır', /Çalışma Masası/.test(await txt(page, '.placing')) && !(await has(page, '.guide-list')), await txt(page, '.placing'));
  await page.keyboard.press('Escape');
  // Güvenlik görevlisi devriyede odalar arasında yalnızca kapılardan geçer.
  await patch(page, (st) => {
    st.money = 500000; st.settings.disasters = false; st.power.nextOutage = 99999999;
    let id = st.nextId;
    const put = (type, x, z) => st.objects.push({ id: id++, type, x, z, rot: 0, enabled: true, servers: [] });
    put('desk', 11, 8); put('desk', 12, 8); put('pdu_l', 12, 1);
    for (let z = 2; z <= 10; z += 2) put('rack_l', 5, z);
    st.nextId = id;
    st.staff = ['guvenlik'];
    st.crew = { guvenlik: { morale: 70, pay: 'normal', shift: 'tam', lowTicks: 0, bonusDay: 0 } };
  });
  await page.waitForTimeout(400);
  const walk = [];
  for (let stepNo = 0; stepNo < 4; stepNo++) {
    await patch(page, (st, m) => { st.minute = m; }, stepNo * 120 + 10);
    for (let i = 0; i < 80; i++) {
      await page.waitForTimeout(90);
      const f = await G(page, () => window.__servercore.scene().extrasInfo().figures[0]);
      if (f) walk.push({ stepNo, ...f });
      if (f && f.pose !== 'walk' && i > 4) break;
    }
  }
  const doorRowsX = [[2.1, 3.9], [7.1, 8.9], [11.1, 12.9]].map(([a, b]) => [a - 7, b - 7]);
  const doorColsZ = [[11.1, 12.9], [15.1, 16.9]].map(([a, b]) => [a - 14, b - 14]);
  let crossings = 0;
  let through = 0;
  for (let i = 1; i < walk.length; i++) {
    const a = walk[i - 1];
    const b = walk[i];
    if (a.stepNo !== b.stepNo) continue;
    for (const wx of [-4, 4]) {
      if ((a.x - wx) * (b.x - wx) < 0) {
        crossings++;
        const z = a.z + (b.z - a.z) * ((wx - a.x) / (b.x - a.x));
        if (!doorRowsX.some(([lo, hi]) => z >= lo - 0.06 && z <= hi + 0.06)) through++;
      }
    }
    if ((a.z + 1) * (b.z + 1) < 0) {
      const x = a.x + (b.x - a.x) * ((-1 - a.z) / (b.z - a.z));
      if (x > -4 && x < 4) {
        crossings++;
        if (!doorColsZ.some(([lo, hi]) => x >= lo - 0.06 && x <= hi + 0.06)) through++;
      }
    }
  }
  check('Devriyedeki görevli yürür, dönüş noktalarından geçer ve duvarları yalnızca kapılardan aşar', walk.some((w) => w.pose === 'walk') && walk.some((w) => w.waypoints >= 2) && crossings >= 2 && through === 0, JSON.stringify({ samples: walk.length, crossings, through, maxWp: Math.max(0, ...walk.map((w) => w.waypoints)) }));
  // Bina: üst kata çıkınca yer aşağı iner, zemin katın cephesi görünür; inince geri gelir.
  let bi = await G(page, () => window.__servercore.scene().buildingInfo());
  check('Zemin katta altta kat görünmez; merdiven kulesi iki katı da aşar', bi.storeysBelow === 0 && bi.siteY === 0 && bi.tower.height > 7.5 && bi.doors === 2, JSON.stringify(bi));
  await page.keyboard.press('k');
  await page.waitForFunction(() => window.__servercore.scene().buildingInfo().level === 1, null, { timeout: 8000 });
  bi = await G(page, () => ({ ...window.__servercore.scene().buildingInfo(), yardY: window.__servercore.scene().extrasInfo().yardY, floor: window.__servercore.scene().activeFloor }));
  check('1. kata çıkınca zemin katın cephesi aşağıda görünür; yer ve avlu bir kat aşağı iner', bi.floor === 1 && bi.storeysBelow === 1 && bi.windows >= 12 && Math.abs(bi.siteY + 3.8) < 0.01 && Math.abs(bi.yardY + 3.8) < 0.01, JSON.stringify(bi));
  await page.waitForTimeout(300);
  await shot(page, 'v4-06-ust-kat-bina');
  await page.keyboard.press('k');
  await page.waitForFunction(() => window.__servercore.scene().buildingInfo().level === 0, null, { timeout: 8000 });
  bi = await G(page, () => window.__servercore.scene().buildingInfo());
  check('Zemin kata inince yer eski düzeyine döner', bi.storeysBelow === 0 && bi.siteY === 0, JSON.stringify(bi));
  // Ayrıntılı modeller: düşük kalitede yalın, yüksek kalitede ayrıntılı çizilir.
  const detail = await G(page, async () => {
    const sc = window.__servercore.scene();
    const wait = () => new Promise((r) => setTimeout(r, 250));
    sc.setQuality('high'); await wait();
    const high = sc.debug().parts;
    sc.setQuality('low'); await wait();
    const low = sc.debug().parts;
    sc.setQuality('high'); await wait();
    return { high, low, again: sc.debug().parts, objects: sc.debug().objects };
  });
  check('Modeller yüksek kalitede ayrıntılı, düşük kalitede yalın çizilir', detail.low > 0 && detail.high > detail.low * 1.6 && detail.again === detail.high, JSON.stringify(detail));
  await page.context().close();

  // ============================================================ J4) Çok işlemcili anakartlar
  page = await newPage(1440, 900);
  await patch(page, (st) => { st.money = 900000; st.settings.disasters = false; st.power.nextOutage = 99999999; });
  await place(page, 'rack_l', 3, 3);
  await page.click('.detail [data-open="builder"]');
  await page.waitForSelector('.builder');
  const mcBoards = await G(page, () => Array.from(document.querySelectorAll('#f-Anakart option')).map((o) => `${o.value}:${/(\d) işlemci yuvası/.exec(o.textContent)?.[1]}`).join(' '));
  check('On yedi anakart: tek, çift ve dört işlemci yuvalı; yuva sayısı adında yazar', mcBoards === 'b_am4:1 b_am5:1 b_in4:1 b_in5:1 b_am4d:2 b_am5d:2 b_in4d:2 b_in5d:2 b_in5q:4 b_am4g:1 b_in4g:1 b_am5g:1 b_in5g:1 b_am5dg:2 b_in5dg:2 b_am5x:2 b_in5x:2', mcBoards);
  const mcPlus = '[data-cpu-sockets] .count button[aria-label="Adet artır"]';
  check('Tek yuvalı anakartta işlemci sayısı artırılamaz; nedeni yazar', (await G(page, (sel) => document.querySelector(sel).disabled, mcPlus)) && /tek işlemci yuvası/.test(await txt(page, '[data-cpu-hint]')), await txt(page, '[data-cpu-hint]'));
  await page.selectOption('#f-Kasa', 'c2u');
  await page.selectOption('#f-Anakart', 'b_am5d');
  await page.selectOption('#f-İşlemci', 'cpu_am32');
  await page.selectOption('#f-Bellek', 'ram5_32');
  if (await has(page, '[data-action="fix-psu"]')) await page.click('[data-action="fix-psu"]');
  const mcOne = await G(page, () => ({ cores: Array.from(document.querySelectorAll('.builder .row')).find((r) => /İşlem/.test(r.textContent))?.textContent, price: document.querySelector('[data-build-price]').textContent }));
  await page.click(mcPlus);
  if (await has(page, '[data-action="fix-psu"]')) await page.click('[data-action="fix-psu"]');
  await page.waitForTimeout(200);
  const mcTwo = await G(page, (sel) => ({
    cores: Array.from(document.querySelectorAll('.builder .row')).find((r) => /İşlem/.test(r.textContent))?.textContent, price: document.querySelector('[data-build-price]').textContent,
    ok: document.querySelector('[data-build-ok]').getAttribute('data-build-ok'), maxed: document.querySelector(sel).disabled, hint: !!document.querySelector('[data-cpu-hint]'),
  }), mcPlus);
  check('Çift işlemcili anakartta ikinci işlemci çekirdeği ikiye katlar; üçüncüsü eklenemez', /32 çekirdek/.test(mcOne.cores) && /64 çekirdek/.test(mcTwo.cores) && mcTwo.price !== mcOne.price && mcTwo.ok === '1' && mcTwo.maxed && !mcTwo.hint, JSON.stringify({ mcOne, mcTwo }));
  await assemble(page);
  let mcSock = await G(page, () => ({ cpus: window.__assembly.info().cpus, label: document.querySelector('[data-step="mount-cpu"]').textContent.trim() }));
  check('3D kasada iki işlemci görünür; montaj adımı sayıyı söyler', mcSock.cpus.join() === '2,2' && mcSock.label === 'İşlemciler (2)', JSON.stringify(mcSock));
  await page.locator('.builder canvas').scrollIntoViewIfNeeded();
  await shot(page, 'v4-07-cift-islemci');
  await page.selectOption('#f-Anakart', 'b_in5q');
  await page.selectOption('#f-İşlemci', 'cpu_in24');
  for (let i = 0; i < 2; i++) await page.click(mcPlus);
  if (await has(page, '[data-action="fix-psu"]')) await page.click('[data-action="fix-psu"]');
  await page.waitForTimeout(300);
  mcSock = await G(page, () => ({ cpus: window.__assembly.info().cpus, ram: window.__assembly.info().ram, cores: Array.from(document.querySelectorAll('.builder .row')).find((r) => /İşlem/.test(r.textContent))?.textContent, ok: document.querySelector('[data-build-ok]').getAttribute('data-build-ok') }));
  check('Dört işlemcili anakart: dört işlemci, 96 çekirdek, 32 bellek yuvası', mcSock.cpus.join() === '4,4' && /96 çekirdek/.test(mcSock.cores) && mcSock.ram[1] === 32 && mcSock.ok === '1', JSON.stringify(mcSock));
  await page.selectOption('#f-Kasa', 'c1u');
  check('Dört işlemcili anakart 1U kasaya sığmaz; nedeni yazar', /2U/.test(await txt(page, '.issues')) && (await G(page, () => document.querySelector('[data-build-ok]').getAttribute('data-build-ok'))) === '0', await txt(page, '.issues'));
  await page.selectOption('#f-Kasa', 'c2u');
  await page.selectOption('#f-Anakart', 'b_in5');
  await page.waitForTimeout(200);
  mcSock = await G(page, () => ({ cpus: window.__assembly.info().cpus, cores: Array.from(document.querySelectorAll('.builder .row')).find((r) => /İşlem/.test(r.textContent))?.textContent }));
  check('Tek yuvalı anakarta dönülünce işlemci sayısı bire iner', mcSock.cpus.join() === '1,1' && /24 çekirdek/.test(mcSock.cores), JSON.stringify(mcSock));
  // Çift işlemcili sunucuyu rafa tak: kapasiteye ve kasaya yansır.
  await page.selectOption('#f-Anakart', 'b_in5d');
  await page.click(mcPlus);
  if (await has(page, '[data-action="fix-psu"]')) await page.click('[data-action="fix-psu"]');
  await assemble(page);
  const mcBefore = await st(page);
  const mcCost = await txt(page, '[data-build-price]');
  await page.click('[data-action="install-build"]');
  await page.waitForTimeout(300);
  s = await st(page);
  const mcBuilt = await G(page, () => { const sv = window.__servercore.store.getSnapshot().state.objects.flatMap((o) => o.servers).at(-1); return { cpu: sv.spec.cpu, count: sv.spec.build.cpuCount, price: sv.spec.price }; });
  check('Çift işlemcili sunucu rafa takılır: 48 çekirdek, ücreti kasadan düşer', s.servers === 1 && mcBuilt.cpu === 48 && mcBuilt.count === 2 && mcBefore.money - s.money === mcBuilt.price && !(await has(page, '.builder')), JSON.stringify({ mcBuilt, mcCost, paid: mcBefore.money - s.money }));
  await page.context().close();

  // ============================================================ J5) Ağ cihazları: modemden 100 Gbps omurga anahtarına
  page = await newPage(1440, 900);
  await patch(page, (st) => { st.money = 900000; st.settings.disasters = false; st.power.nextOutage = 99999999; });
  const netBuy = await G(page, () => Array.from(document.querySelectorAll('[data-buy]')).filter((b) => /raf girişi/.test(b.textContent)).map((b) => `${b.getAttribute('data-buy')}=${/(\d+) raf girişi · ([\d,]+ [MG]bps)/.exec(b.textContent)?.slice(1).join('@')}`).join(' '));
  check('Satın al panelinde yedi ağ cihazı: modemden 100 Gbps omurga anahtarına', netBuy === 'modem=4@300 Mbps sw_s=8@1 Gbps sw_m=16@2,5 Gbps sw_l=24@10 Gbps sw_xl=32@25 Gbps sw_40=48@40 Gbps sw_100=64@100 Gbps', netBuy);
  check('Modem ve kurumsal güvenlik duvarı listede adıyla görünür', /Fiber Modem/.test(await txt(page, '[data-buy="modem"]')) && /Kurumsal Güvenlik Duvarı/.test(await txt(page, '[data-buy="firewall_l"]')) && /20 Gbps saldırı trafiğini süzer/.test(await txt(page, '[data-buy="firewall_l"]')), await txt(page, '[data-buy="firewall_l"]'));
  for (let i = 0; i < 5; i++) await place(page, 'rack_s', 2 + i, 4);
  await page.keyboard.press('Escape');
  await place(page, 'modem', 1, 8);
  await page.keyboard.press('Escape');
  s = await st(page);
  check('Modem dört rafı bağlar; beşinci raf bağlantısız kalır', s.objects === 6 && s.unconnected === 1, JSON.stringify({ objects: s.objects, unconnected: s.unconnected }));
  await clickCell(page, 1, 8);
  const modemPanel = await txt(page, '.detail');
  check('Modemin ayrıntı paneli: 4 / 4 giriş, 300 Mbps; çalışmayan aç-kapat düğmesi yok', /Fiber Modem/.test(modemPanel) && /4 \/ 4/.test(modemPanel) && /300 Mbps/.test(modemPanel) && !/Kapat/.test(modemPanel), modemPanel.slice(0, 220));
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  await page.waitForSelector('[data-plan="isp_an100"]');
  await page.click('[data-plan="isp_an100"] button');
  s = await st(page);
  check('100 Gbps tarife alınır ama modem hızı 300 Mbps ile sınırlar', s.plan === 'isp_an100' && s.net === 300, JSON.stringify({ plan: s.plan, net: s.net }));
  await closeModal(page);
  await place(page, 'sw_100', 8, 8);
  await page.keyboard.press('Escape');
  s = await st(page);
  check('100 Gbps omurga anahtarı kalan rafı bağlar; sunulan hız modem ile omurganın toplamı kadar olur', s.unconnected === 0 && s.net === 100000, JSON.stringify({ unconnected: s.unconnected, net: s.net }));
  for (const [type, x] of [['sw_s', 1], ['sw_m', 2], ['sw_l', 3], ['sw_xl', 4], ['sw_40', 5], ['firewall', 6], ['firewall_l', 7]]) { await place(page, type, x, 10); await page.keyboard.press('Escape'); }
  s = await st(page);
  const netModels = await G(page, () => window.__servercore.scene().debug().parts);
  check('Yedi ağ cihazı ve iki güvenlik duvarı sunucu odasına yerleşir ve çizilir', s.objects === 14 && netModels > 60, JSON.stringify({ objects: s.objects, netModels }));
  await page.keyboard.press('n');
  await page.waitForSelector('[data-plan="isp_an100"]');
  const netWin = await G(page, () => { const m = document.querySelector('.modal'); const r = m.getBoundingClientRect(); return { text: m.textContent.slice(0, 400), fits: r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1, rows: m.querySelectorAll('.plain .line').length }; });
  check('Ağ penceresi yedi ağ cihazını ve 100 Gbps hattı gösterir; pencere ekrana sığar', netWin.rows === 7 && netWin.fits && /100\.000 Mbps/.test(netWin.text) && /Ağ cihazları/.test(netWin.text), JSON.stringify(netWin));
  await shot(page, 'v43-02-ag-penceresi');
  await closeModal(page);
  await G(page, () => window.__servercore.scene().setQuality('high'));
  await page.waitForTimeout(500);
  await shot(page, 'v43-03-ag-cihazlari');
  await page.context().close();

  // ============================================================ J6) Gerçek ekran kartları, GPU anakartları ve büyük GPU kasaları
  page = await newPage(1440, 900);
  await patch(page, (st) => { st.money = 2000000; st.settings.disasters = false; st.power.nextOutage = 99999999; });
  await place(page, 'rack_l', 3, 3);
  await page.click('.detail [data-open="builder"]');
  await page.waitForSelector('.builder');
  const gSel = '[id^="f-Ekran"]';
  const gCat = await G(page, (sel) => ({
    gpus: Array.from(document.querySelectorAll(`${sel} option`)).filter((o) => o.value).map((o) => o.textContent),
    boards: Array.from(document.querySelectorAll('#f-Anakart option')).map((o) => Number(/(\d+) ekran kartı yuvası/.exec(o.textContent)?.[1] ?? 0)),
    cases: Array.from(document.querySelectorAll('#f-Kasa option')).map((o) => Number(/(\d+) ekran kartı yeri/.exec(o.textContent)?.[1] ?? -1)).join(),
  }), gSel);
  check('En az 15 gerçek ekran kartı: NVIDIA, AMD ve Intel; RTX PRO 6000 Blackwell Server Edition listede',
    gCat.gpus.length >= 15 && gCat.gpus.every((t) => /^(NVIDIA|AMD|Intel) .* · \d+ GB — \d+ GPU birimi, \d+ W · ₺/.test(t)) && gCat.gpus.some((t) => /RTX PRO 6000 Blackwell Server Edition · 96 GB/.test(t)) &&
    gCat.gpus.some((t) => /^AMD /.test(t)) && gCat.gpus.some((t) => /^Intel /.test(t)) && gCat.gpus.some((t) => /GeForce RTX 5090/.test(t)), `${gCat.gpus.length} kart: ${gCat.gpus.slice(0, 2).join(' | ')}`);
  check('En az 15 anakart; ekran kartı yuvası 4, 6, 8 ve 10 olan modeller; 8 ve 10 kartlık kasalar', gCat.boards.length >= 15 && [4, 6, 8, 10].every((n) => gCat.boards.includes(n)) && gCat.cases === '0,2,4,8,10', JSON.stringify({ boards: gCat.boards.join(), cases: gCat.cases }));
  const gPlus = '[data-gpu-capacity] .count button[aria-label="Adet artır"]';
  const gRead = () => G(page, (plus) => ({
    gpu: window.__assembly.info().gpu, cap: document.querySelector('[data-gpu-capacity]').getAttribute('data-gpu-capacity'), hint: document.querySelector('[data-gpu-hint]').textContent,
    ok: document.querySelector('[data-build-ok]').getAttribute('data-build-ok'), units: Array.from(document.querySelectorAll('.builder .row')).find((r) => /^GPU/.test(r.textContent))?.textContent,
    issues: document.querySelector('.issues')?.textContent ?? '', maxed: document.querySelector(plus).disabled,
  }), gPlus);
  await page.selectOption('#f-Kasa', 'c4g');
  await page.selectOption('#f-Anakart', 'b_am5dg');
  await page.selectOption('#f-İşlemci', 'cpu_am32');
  await page.selectOption('#f-Bellek', 'ram5_64');
  await page.selectOption(gSel, 'gpu_l40s');
  for (let i = 0; i < 7; i++) await page.click(gPlus);
  if (await has(page, '[data-action="fix-psu"]')) await page.click('[data-action="fix-psu"]');
  await page.waitForTimeout(300);
  let gInfo = await gRead();
  check('Sekiz ekran kartı: GPU anakartı ve 8 kartlık kasayla sorunsuz; 3D kasada sekiz kart', gInfo.gpu.join() === '8,8' && gInfo.cap === '8' && gInfo.ok === '1' && /112 birim/.test(gInfo.units) && /En çok 8 ekran kartı/.test(gInfo.hint), JSON.stringify(gInfo));
  await assemble(page);
  await page.waitForTimeout(900);
  await page.locator('.builder canvas').scrollIntoViewIfNeeded();
  await shot(page, 'v43-04-sekiz-ekran-karti');
  await page.selectOption('#f-Anakart', 'b_am5d');
  await page.waitForTimeout(300);
  gInfo = await gRead();
  check('Sıradan anakart büyük kasada dört kartla sınırlıdır; nedeni ve çözümü yazar', gInfo.gpu[1] === 4 && gInfo.ok === '0' && /Anakartta 4 ekran kartı yuvası var; 8 tane sığmaz/.test(gInfo.issues) && /GPU anakartı seç/.test(gInfo.hint), JSON.stringify(gInfo));
  await page.selectOption('#f-Kasa', 'c5g');
  await page.selectOption('#f-Anakart', 'b_am5x');
  await page.selectOption(gSel, 'gpu_l');
  for (let i = 0; i < 2; i++) await page.click(gPlus);
  if (await has(page, '[data-action="fix-psu"]')) await page.click('[data-action="fix-psu"]');
  await page.waitForTimeout(300);
  gInfo = await gRead();
  check('On RTX PRO 6000: 10 yuvalı anakart ve 5U kasayla 240 GPU birimi; yeten güç kaynağı önerilir, on birincisi eklenemez', gInfo.gpu.join() === '10,10' && gInfo.ok === '1' && /240 birim/.test(gInfo.units) && gInfo.maxed && gInfo.hint === 'En çok 10 ekran kartı takılır.', JSON.stringify(gInfo));
  await assemble(page);
  await page.waitForTimeout(900);
  await shot(page, 'v43-05-on-ekran-karti');
  const gBefore = await st(page);
  await page.click('[data-action="install-build"]');
  await page.waitForTimeout(300);
  s = await st(page);
  const gBuilt = await G(page, () => { const sv = window.__servercore.store.getSnapshot().state.objects.flatMap((o) => o.servers).at(-1); return sv ? { gpu: sv.spec.gpu, slots: sv.spec.slots, count: sv.spec.build.gpuCount, price: sv.spec.price, card: sv.spec.build.gpu } : null; });
  check('On ekran kartlı sunucu tam boy rafa takılır: 240 GPU birimi, 5 yuva; ücreti kasadan düşer', s.servers === 1 && gBuilt?.gpu === 240 && gBuilt.slots === 5 && gBuilt.count === 10 && gBuilt.card === 'gpu_l' && gBefore.money - s.money === gBuilt.price && !(await has(page, '.builder')), JSON.stringify({ gBuilt, paid: gBefore.money - s.money }));
  await page.context().close();

  // ============================================================ K) Çözünürlükler
  for (const [wv, hv] of [[1280, 720], [1366, 768], [1920, 1080], [820, 1180], [390, 844]]) {
    page = await newPage(wv, hv);
    const over = await G(page, () => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, canvas: (() => { const c = document.querySelector('canvas'); const r = c.getBoundingClientRect(); return r.width > 150 && r.height > 150; })() }));
    check(`${wv}×${hv}: yatay taşma yok, sahne görünür`, over.sw <= over.cw + 1 && over.canvas, JSON.stringify(over));
    if (wv === 1280) {
      await page.keyboard.press('m');
      await page.waitForSelector('[data-open="facility"]');
      await page.click('.modal [data-open="faults"]');
      const m = await G(page, () => { const el = document.querySelector('.modal'); const r = el.getBoundingClientRect(); return r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1; });
      check('1280×720: pencereler ekrana sığar', m);
    }
    await page.context().close();
  }
  check('Tarayıcı konsolunda hata ya da uyarı yok', problems.length === 0, problems.slice(0, 5).join(' || '));
} catch (err) {
  check('Senaryo yarıda kesildi', false, String(err && err.stack ? err.stack.split('\n').slice(0, 4).join(' | ') : err));
  try { await page.screenshot({ path: `${SHOTS}/v2-hata.png` }); } catch { /* yok */ }
} finally {
  await browser.close();
  server.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\nSONUÇ: ${results.length - failed.length}/${results.length} geçti`);
process.exit(failed.length === 0 ? 0 : 1);

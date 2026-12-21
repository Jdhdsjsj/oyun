import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const core = require('../electron/update-core.cjs') as {
  REPO: string;
  compareVersions(a: string, b: string): number;
  pickAsset(release: unknown): { name: string; size: number; url: string; sha256: string | null } | null;
  isTrustedAssetUrl(url: string): boolean;
  describeRelease(release: unknown, current: string): { latest: string; newer: boolean; asset: { name: string; size: number; url: string; sha256: string | null } | null; page: string };
  verifyDownload(asset: { size: number; sha256: string | null }, got: { bytes: number; sha256: string }): string | null;
  installerArgs(restart: boolean): string[];
  autoStep(state: { phase: string }, info: { newer: boolean; asset: unknown }): 'download' | 'none';
};

const asset = (name: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  name, size: 81_963_604, browser_download_url: `https://github.com/Jdhdsjsj/oyun/releases/download/v3.0.0/${name}`,
  digest: 'sha256:bcbdefd1b11af77b20a9101376f8ce7c7d0b512a50610d07c949450061aa5958', ...extra,
});
const release = (tag: string, assets: unknown[]): Record<string, unknown> => ({ tag_name: tag, html_url: `https://github.com/Jdhdsjsj/oyun/releases/tag/${tag}`, assets });

test('sürüm karşılaştırma: sayısal, bölüm bölüm; ön ek ve eksik bölümler sorun olmaz', () => {
  assert.equal(core.compareVersions('3.0.0', '2.3.0'), 1);
  assert.equal(core.compareVersions('2.3.0', '3.0.0'), -1);
  assert.equal(core.compareVersions('2.10.0', '2.9.9'), 1, 'metin olarak değil sayı olarak');
  assert.equal(core.compareVersions('v3.0.0', '3.0.0'), 0);
  assert.equal(core.compareVersions('3.0', '3.0.0'), 0);
  assert.equal(core.compareVersions('3.0.1', '3.0'), 1);
  assert.equal(core.compareVersions('bozuk', '1.0.0'), -1, 'okunamayan sürüm eski sayılır');
});

test('kurulum dosyası seçimi: yalnızca oyunun kendi kurulum dosyası, kendi deposundan', () => {
  const rel = release('v3.0.0', [asset('latest.yml'), asset('SERVERCORE-Kurulum-3.0.0.exe.blockmap'), asset('SERVERCORE-Kurulum-3.0.0.exe')]);
  const picked = core.pickAsset(rel);
  assert.ok(picked);
  assert.equal(picked.name, 'SERVERCORE-Kurulum-3.0.0.exe');
  assert.equal(picked.size, 81_963_604);
  assert.equal(picked.sha256, 'bcbdefd1b11af77b20a9101376f8ce7c7d0b512a50610d07c949450061aa5958');
  assert.equal(core.pickAsset(release('v3.0.0', [asset('baska.exe')])), null, 'adı uymayan dosya alınmaz');
  assert.equal(core.pickAsset(release('v3.0.0', [asset('SERVERCORE-Kurulum-3.0.0.exe', { browser_download_url: 'https://evil.example/SERVERCORE-Kurulum-3.0.0.exe' })])), null, 'başka siteden gelen dosya alınmaz');
  assert.equal(core.pickAsset(release('v3.0.0', [asset('SERVERCORE-Kurulum-3.0.0.exe', { size: 0 })])), null, 'boş dosya alınmaz');
  assert.equal(core.pickAsset({}), null);
  assert.equal(core.pickAsset(null), null);
  assert.equal(core.pickAsset(release('v3.0.0', [asset('SERVERCORE-Kurulum-3.0.0.exe', { digest: null })]))!.sha256, null, 'özet yoksa boyut denetimi kalır');
});

test('indirme adresi yalnızca oyunun GitHub deposundaki sürüm dosyaları olabilir', () => {
  assert.equal(core.REPO, 'Jdhdsjsj/oyun');
  assert.equal(core.isTrustedAssetUrl('https://github.com/Jdhdsjsj/oyun/releases/download/v3.0.0/SERVERCORE-Kurulum-3.0.0.exe'), true);
  assert.equal(core.isTrustedAssetUrl('http://github.com/Jdhdsjsj/oyun/releases/download/v3.0.0/x.exe'), false, 'şifresiz bağlantı');
  assert.equal(core.isTrustedAssetUrl('https://github.com/baskasi/oyun/releases/download/v3.0.0/x.exe'), false);
  assert.equal(core.isTrustedAssetUrl('https://github.com.evil.example/Jdhdsjsj/oyun/releases/download/v3/x.exe'), false);
  assert.equal(core.isTrustedAssetUrl('https://github.com/Jdhdsjsj/oyun/releases/download/../../../x.exe'), false);
  assert.equal(core.isTrustedAssetUrl('not a url'), false);
});

test('sürüm özeti: yeni sürüm var mı, hangi dosya', () => {
  const rel = release('v3.0.0', [asset('SERVERCORE-Kurulum-3.0.0.exe')]);
  const newer = core.describeRelease(rel, '2.3.0');
  assert.equal(newer.latest, '3.0.0');
  assert.equal(newer.newer, true);
  assert.equal(newer.asset!.name, 'SERVERCORE-Kurulum-3.0.0.exe');
  assert.equal(newer.page, 'https://github.com/Jdhdsjsj/oyun/releases/tag/v3.0.0');
  assert.equal(core.describeRelease(rel, '3.0.0').newer, false, 'aynı sürüm güncel sayılır');
  assert.equal(core.describeRelease(rel, '3.1.0').newer, false, 'daha yeni bir sürüm kuruluysa geri dönülmez');
  assert.equal(core.describeRelease({ tag_name: 'v9.9.9', assets: [] }, '3.0.0').newer, false, 'kurulum dosyası yoksa güncelleme önerilmez');
  assert.equal(core.describeRelease({ tag_name: 'v9.9.9', html_url: 'https://evil.example/', assets: [] }, '3.0.0').page, 'https://github.com/Jdhdsjsj/oyun/releases', 'yabancı sayfa adresi kullanılmaz');
});

test('indirilen dosya denetimi: boyut ve SHA-256 tutmazsa kurulmaz', () => {
  const want = { size: 100, sha256: 'ab'.repeat(32) };
  assert.equal(core.verifyDownload(want, { bytes: 100, sha256: 'ab'.repeat(32) }), null);
  assert.equal(core.verifyDownload(want, { bytes: 100, sha256: 'AB'.repeat(32) }), null, 'büyük-küçük harf fark etmez');
  assert.match(core.verifyDownload(want, { bytes: 99, sha256: 'ab'.repeat(32) })!, /boyut/i);
  assert.match(core.verifyDownload(want, { bytes: 100, sha256: 'cd'.repeat(32) })!, /özet|doğrula/i);
  assert.equal(core.verifyDownload({ size: 100, sha256: null }, { bytes: 100, sha256: 'cd'.repeat(32) }), null, 'özet yayımlanmamışsa boyut yeter');
});

test('otomatik güncelleme: yeni sürüm varsa kendiliğinden indirilir; kapanışta sessizce, istenirse hemen yeniden açarak kurulur', () => {
  assert.deepEqual(core.installerArgs(false), ['/S'], 'kapanışta: sessiz kurulum, oyun yeniden açılmaz');
  assert.deepEqual(core.installerArgs(true), ['/S', '--force-run'], 'şimdi kur: sessiz kurulum, bitince oyun yeniden açılır');
  const fresh = { newer: true, asset: { name: 'SERVERCORE-Kurulum-9.9.9.exe' } };
  assert.equal(core.autoStep({ phase: 'idle' }, fresh), 'download');
  assert.equal(core.autoStep({ phase: 'error' }, fresh), 'download', 'hata sonrası yeniden denenir');
  assert.equal(core.autoStep({ phase: 'downloading' }, fresh), 'none', 'süren indirme yinelenmez');
  assert.equal(core.autoStep({ phase: 'ready' }, fresh), 'none', 'hazır dosya yeniden indirilmez');
  assert.equal(core.autoStep({ phase: 'idle' }, { newer: false, asset: fresh.asset }), 'none', 'oyun güncelse indirme yok');
  assert.equal(core.autoStep({ phase: 'idle' }, { newer: true, asset: null }), 'none', 'kurulum dosyası yoksa indirme yok');
});

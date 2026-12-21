// Oyun içi güncellemenin karar kısmı: sürüm karşılaştırma, kurulum dosyasını seçme, adres ve dosya denetimi.
// Ağ ve dosya işleri main.cjs'tedir; buradaki işlevler yan etkisizdir ve testlerle denetlenir.
const REPO = 'Jdhdsjsj/oyun';
const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
const ASSET_NAME = /^SERVERCORE-Kurulum-\d+(\.\d+){1,3}\.exe$/;

function parts(version) {
  const text = String(version ?? '').trim().replace(/^v/i, '');
  if (!/^\d+(\.\d+)*$/.test(text)) return null;
  return text.split('.').map((n) => Number(n));
}

/** a > b ise 1, a < b ise -1, eşitse 0. Okunamayan sürüm en eski sayılır. */
function compareVersions(a, b) {
  const x = parts(a);
  const y = parts(b);
  if (!x && !y) return 0;
  if (!x) return -1;
  if (!y) return 1;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** İndirme adresi yalnızca bu deponun sürüm dosyası olabilir. */
function isTrustedAssetUrl(url) {
  let u;
  try { u = new URL(String(url)); } catch { return false; }
  if (u.protocol !== 'https:' || u.hostname !== 'github.com' || u.username || u.password || u.port) return false;
  // URL ayrıştırıcısı ".." parçalarını çözer; çözülmüş yol hâlâ deponun sürüm klasöründe olmalı.
  return u.pathname.startsWith(`/${REPO}/releases/download/`) && !String(url).includes('..');
}

function pickAsset(release) {
  const assets = release && Array.isArray(release.assets) ? release.assets : [];
  for (const a of assets) {
    if (!a || typeof a.name !== 'string' || !ASSET_NAME.test(a.name)) continue;
    const size = Number(a.size);
    if (!Number.isFinite(size) || size <= 0) continue;
    if (!isTrustedAssetUrl(a.browser_download_url)) continue;
    const m = typeof a.digest === 'string' ? /^sha256:([0-9a-f]{64})$/i.exec(a.digest) : null;
    return { name: a.name, size, url: a.browser_download_url, sha256: m ? m[1].toLowerCase() : null };
  }
  return null;
}

function describeRelease(release, current) {
  const latest = String((release && release.tag_name) ?? '').replace(/^v/i, '');
  const asset = pickAsset(release);
  const page = release && typeof release.html_url === 'string' && release.html_url.startsWith(`${RELEASES_PAGE}/`) ? release.html_url : RELEASES_PAGE;
  return { latest, newer: !!asset && compareVersions(latest, current) > 0, asset, page };
}

/** İndirilen dosya beklenenle aynı mı? Sorun varsa açıklaması, yoksa null. */
function verifyDownload(asset, got) {
  if (Number(got.bytes) !== Number(asset.size)) return `İndirilen dosyanın boyutu tutmuyor (${got.bytes} / ${asset.size} bayt).`;
  if (asset.sha256 && String(got.sha256).toLowerCase() !== String(asset.sha256).toLowerCase()) return 'İndirilen dosya doğrulanamadı: SHA-256 özeti yayımlanan özetle aynı değil.';
  return null;
}

/** Kurulum dosyasının parametreleri: her zaman sessiz; `restart` ise kurulumdan sonra oyun yeniden açılır. */
function installerArgs(restart) {
  return restart ? ['/S', '--force-run'] : ['/S'];
}

/** Otomatik güncellemede sıradaki adım: yeni sürüm ve dosyası varsa, indirme sürmüyor ve hazır değilse indir. */
function autoStep(state, info) {
  if (!info || !info.newer || !info.asset) return 'none';
  return state && (state.phase === 'downloading' || state.phase === 'ready') ? 'none' : 'download';
}

module.exports = { installerArgs, autoStep, REPO, RELEASES_PAGE, compareVersions, isTrustedAssetUrl, pickAsset, describeRelease, verifyDownload };

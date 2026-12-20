/**
 * Prosedürel dokular: hiçbir dış görsel dosyası yok, hepsi küçük canvas çizimleri.
 * Canvas kullanılamazsa düz renk döner; oyun yine çalışır.
 */
import * as THREE from 'three';

function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    return ctx ? { canvas, ctx } : null;
  } catch {
    return null;
  }
}

function finish(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  return tex;
}

/** Yükseltilmiş döşeme karosu: koyu grafit, ince derz, köşe vidaları. Bir karo = bir ızgara karesi. */
export function floorTileTexture(repeatX: number, repeatY: number): THREE.Texture | null {
  const c = makeCanvas(256, 256);
  if (!c) return null;
  const { canvas, ctx } = c;
  const g = ctx.createLinearGradient(0, 0, 256, 256);
  g.addColorStop(0, '#2a3750');
  g.addColorStop(1, '#222e44');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  // İnce yüzey dokusu
  for (let i = 0; i < 900; i++) {
    const x = (i * 97) % 256;
    const y = (i * 57 + ((i * i) % 31)) % 256;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(x, y, 2, 1);
  }
  // Derz
  ctx.strokeStyle = '#0a0f18';
  ctx.lineWidth = 5;
  ctx.strokeRect(0, 0, 256, 256);
  ctx.strokeStyle = 'rgba(140,170,215,0.16)';
  ctx.lineWidth = 1;
  ctx.strokeRect(4.5, 4.5, 247, 247);
  // Köşe vidaları
  ctx.fillStyle = 'rgba(160,185,225,0.28)';
  for (const [x, y] of [[18, 18], [238, 18], [18, 238], [238, 238]] as const) {
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  return finish(canvas, repeatX, repeatY);
}

/** Duvar paneli: dikey derzli koyu lacivert levhalar. */
export function wallPanelTexture(repeatX: number): THREE.Texture | null {
  const c = makeCanvas(256, 512);
  if (!c) return null;
  const { canvas, ctx } = c;
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#1d2c49');
  g.addColorStop(0.55, '#24365a');
  g.addColorStop(1, '#172339');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 512);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(0, 0, 3, 512);
  ctx.fillStyle = 'rgba(150,180,230,0.10)';
  ctx.fillRect(3, 0, 1, 512);
  // Yatay ek yerleri
  for (const y of [150, 340]) {
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, y, 256, 2);
    ctx.fillStyle = 'rgba(150,180,230,0.07)';
    ctx.fillRect(0, y + 2, 256, 1);
  }
  // Havalandırma ızgarası
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  for (let i = 0; i < 6; i++) ctx.fillRect(70, 420 + i * 9, 116, 4);
  return finish(canvas, repeatX, 1);
}

/** Delikli metal panel (raf arkası, soğutucu ızgarası). */
export function grilleTexture(): THREE.Texture | null {
  const c = makeCanvas(64, 64);
  if (!c) return null;
  const { canvas, ctx } = c;
  ctx.fillStyle = '#1a2230';
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#05080d';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      ctx.beginPath();
      ctx.arc(x * 8 + (y % 2 ? 6 : 2), y * 8 + 4, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = finish(canvas, 4, 4);
  return tex;
}

/** Yumuşak dairesel parıltı (zemindeki LED yansımaları, ışık haleleri). */
export function glowTexture(): THREE.Texture | null {
  const c = makeCanvas(128, 128);
  if (!c) return null;
  const { canvas, ctx } = c;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Uyarı işareti: üçgen içinde ünlem. Renk malzemeden gelir (beyaz çizilir). */
export function warningTexture(): THREE.Texture | null {
  const c = makeCanvas(128, 128);
  if (!c) return null;
  const { canvas, ctx } = c;
  ctx.clearRect(0, 0, 128, 128);
  ctx.beginPath();
  ctx.moveTo(64, 12);
  ctx.lineTo(118, 108);
  ctx.lineTo(10, 108);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.fillStyle = '#0a0f18';
  ctx.fillRect(58, 42, 12, 36);
  ctx.beginPath();
  ctx.arc(64, 92, 7, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

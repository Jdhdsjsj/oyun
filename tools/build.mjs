// Çalışma alanı derlemesi: esbuild ile tek paket üretir (yayınlanan sürüm ve hazır tek dosya için).
// Proje normalde Vite ile çalışır (npm run dev / npm run build); bu betik Vite kurulamayan ortamda kullanıldı.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(process.env.ESBUILD_FROM ?? resolve(root, 'node_modules') + '/');
const esbuild = require('esbuild');

const out = resolve(root, 'dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(resolve(out, 'assets'), { recursive: true });

const result = await esbuild.build({
  absWorkingDir: root,
  entryPoints: { app: 'src/main.tsx' },
  outdir: resolve(out, 'assets'),
  bundle: true,
  format: 'iife',
  target: ['es2020'],
  minify: process.env.NO_MINIFY ? false : true,
  legalComments: 'none',
  loader: { '.woff': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"' },
  metafile: true,
  logLevel: 'warning',
});

const title = 'SERVERCORE — Veri Merkezi Simülatörü';
const search =
  'SERVERCORE, tarayıcıda çalışan 3D bir veri merkezi kurma ve yönetme oyunu. Oyuncu odaya sunucu rafları, soğutucular ve güç üniteleri yerleştirir, müşteri sözleşmeleri alır, ısıyı, elektriği ve kasayı dengeler. Koyu lacivert arayüz, dönen fanlar ve yanıp sönen LED\'ler içerir. Tycoon / management sim türündedir.';
const icon =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%230b1322'/%3E%3Crect x='7' y='8' width='18' height='4' rx='1' fill='%233fe0d0'/%3E%3Crect x='7' y='14' width='18' height='4' rx='1' fill='%234da3ff'/%3E%3Crect x='7' y='20' width='18' height='4' rx='1' fill='%235be38c'/%3E%3C/svg%3E";

const head = `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="claude:search" content="${search.replace(/"/g, '&quot;')}">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="${icon}">
<style>html,body{margin:0;height:100%;background:#060b16;color:#e8eef8;font-family:system-ui,sans-serif}</style>`;

const body = `<body>
<div id="root"></div>
<noscript>SERVERCORE'u oynamak için JavaScript gerekli.</noscript>`;

// 1) Dosyalı sürüm: index.html + assets/app.js + assets/app.css
writeFileSync(
  resolve(out, 'index.html'),
  `${head}
<link rel="stylesheet" href="assets/app.css">
</head>
${body}
<script src="assets/app.js"></script>
</body>
</html>
`,
);

// 2) Tek dosya: çift tıklayınca açılan, kurulum gerektirmeyen sürüm
const js = readFileSync(resolve(out, 'assets/app.js'), 'utf8').replace(/<\/script/gi, '<\\/script');
const css = readFileSync(resolve(out, 'assets/app.css'), 'utf8').replace(/<\/style/gi, '<\\/style');
mkdirSync(resolve(root, 'hazir-surum'), { recursive: true });
writeFileSync(
  resolve(root, 'hazir-surum/index.html'),
  `${head}
<style>${css}</style>
</head>
${body}
<script>${js}</script>
</body>
</html>
`,
);

const sizes = Object.entries(result.metafile.outputs).map(([f, o]) => `${f} ${(o.bytes / 1024).toFixed(0)} KB`);
console.log('derlendi:', sizes.join(', '));

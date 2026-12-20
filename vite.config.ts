import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `base: './'`: derlenen dosyalar göreli yollarla yüklenir; böylece aynı çıktı hem web sunucusunda
// hem de masaüstü uygulamasının içinde (file://) çalışır.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', target: 'es2022', chunkSizeWarningLimit: 1600 },
});

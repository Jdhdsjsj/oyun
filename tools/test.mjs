// Birim testlerini çalıştırır: tests/ klasöründeki *.test.ts dosyalarını bulur ve tsx ile Node'un test koşucusuna verir.
// Dosyalar burada listelenir; böylece komut Windows'ta da (kabuk joker karakteri açmadığında) aynı çalışır.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cli = process.env.TSX_CLI ?? require.resolve('tsx/cli');
const files = readdirSync(new URL('../tests/', import.meta.url)).filter((f) => f.endsWith('.test.ts')).sort().map((f) => `tests/${f}`);
if (files.length === 0) {
  console.error('Test dosyası bulunamadı.');
  process.exit(1);
}
const result = spawnSync(process.execPath, [cli, '--test', ...files], { stdio: 'inherit' });
process.exit(result.status ?? 1);

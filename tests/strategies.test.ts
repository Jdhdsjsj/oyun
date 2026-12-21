import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG } from '../src/sim/config';
import { greedyBot, hotBot, runBot, slowBot, type BotResult } from './bots';

/** Üç oyun tarzı, dört farklı rastgele tohumla 30 gün oynatılır. */
const SEEDS = [42, 7, 2026, 99];
const runs: Record<string, BotResult[]> = {
  slow: SEEDS.map((seed) => runBot(slowBot, 30, seed)),
  hot: SEEDS.map((seed) => runBot(hotBot, 30, seed)),
  greedy: SEEDS.map((seed) => runBot(greedyBot, 30, seed)),
};
const share = (r: BotResult): number => (r.totals.income > 0 ? r.totals.electricity / r.totals.income : 0);

test('ekonomik ve dengeli tesis: batmaz, müşteri kaybetmez, oyunların en az yarısında 30 günde hedefe ulaşır', () => {
  for (const r of runs.slow!) {
    assert.equal(r.bankruptDay, null, 'iflas etmez');
    assert.equal(r.cancelled, 0, 'hiçbir müşteri sözleşmeyi feshetmez');
    assert.ok(r.state.reputation >= 85, `itibar yüksek kalır (${r.state.reputation.toFixed(0)})`);
    assert.ok(r.minNetRatio >= 0.99, 'ağ hiç darboğaz olmaz');
    assert.ok(r.peakTemp < CONFIG.thermal.throttleEnd, `sıcaklık kontrol altında (${r.peakTemp.toFixed(1)} °C)`);
    assert.equal(r.failedServers, 0, 'hiçbir sunucu ısıdan bozulmaz');
    assert.ok(share(r) > 0.08 && share(r) < 0.3, `elektrik gelirin makul bir payı (%${(share(r) * 100).toFixed(0)})`);
    assert.ok(r.incidents >= 1, 'uzun oyunda parça arızaları görülür');
  }
  const won = runs.slow!.filter((r) => r.wonDay !== null);
  assert.ok(won.length >= 2, `dört oyunun en az ikisinde 30 gün içinde hedefe ulaşır (${won.length})`);
  for (const r of won) assert.ok(r.wonDay! >= 18 && r.wonDay! <= 30, `hedef ne çok erken ne çok geç (gün ${r.wonDay})`);
});

test('güçlü ama soğutması yetersiz kurulum: ısınır, yavaşlar, müşteri ve para kaybeder', () => {
  for (const [i, r] of runs.hot!.entries()) {
    const slow = runs.slow![i]!;
    assert.ok(r.peakTemp > CONFIG.thermal.throttleStart + 1, `raflar yavaşlama eşiğini aşar (${r.peakTemp.toFixed(1)} °C)`);
    assert.equal(r.wonDay, null, 'hedefe ulaşamaz');
    assert.ok(r.totals.income < slow.totals.income, 'geliri dengeli tesisin altında kalır');
    assert.ok(r.minNetRatio >= 0.99, 'sorun ağda değil, ısıda');
  }
  // Cezalar bu oyun tarzının büyümesini de frenler; yine de oyunların en az yarısında raflar 38 °C üstüne çıkar.
  assert.ok(runs.hot!.filter((r) => r.peakTemp > 38).length >= 2, 'oyunların en az yarısında raflar 38 °C üstüne çıkar');
  const mean = (g: BotResult[]): number => g.reduce((sum, r) => sum + r.peakTemp, 0) / g.length;
  assert.ok(mean(runs.hot!) > mean(runs.slow!) + 4, `ortalamada dengeli tesisten belirgin biçimde sıcak (${mean(runs.hot!).toFixed(1)} / ${mean(runs.slow!).toFixed(1)} °C)`);
  assert.ok(runs.hot!.filter((r) => r.bankruptDay !== null).length >= 2, 'oyunların en az yarısında iflas eder');
  assert.ok(runs.hot!.filter((r) => r.minService < 0.85).length >= 3, 'hizmet düzeyi belirgin düşer');
  assert.ok(runs.hot!.filter((r) => r.minService < 0.7).length >= 2, 'oyunların en az yarısında hizmet %70 altına iner');
});

test('ağ ve elektriği ihmal eden hızlı büyüme: önce öne geçer, sonra hizmet veremez ve batar', () => {
  for (const [i, r] of runs.greedy!.entries()) {
    const slow = runs.slow![i]!;
    assert.ok(r.minNetRatio < 0.8, `ağ darboğaz olur (%${(r.minNetRatio * 100).toFixed(0)})`);
    assert.ok(r.minService < 0.8, 'müşteriler eksik hizmet alır');
    assert.ok(r.totals.penalties > 0, 'ceza öder');
    assert.ok(r.bankruptDay !== null && r.bankruptDay <= 10, `ilk günlerde iflas eder (gün ${r.bankruptDay})`);
    assert.ok(r.state.reputation < slow.state.reputation - 15, 'itibarı dengeli tesisin çok altında');
    assert.ok(r.finalCpu >= 60, 'başta dengeli tesisten daha çok sunucu kurmuştur');
  }
});

test('stratejiler birbirinden ayrışır ve hiçbirinde sayı bozulması olmaz', () => {
  for (const group of Object.values(runs)) {
    for (const r of group) {
      for (const v of [r.state.money, r.state.reputation, r.totals.income, r.totals.electricity, r.peakTemp, r.minService]) {
        assert.ok(Number.isFinite(v), `${r.name}: ${v}`);
      }
      assert.ok(r.state.temps.every((t) => Number.isFinite(t) && t >= CONFIG.thermal.minTemp && t <= CONFIG.thermal.maxTemp));
      for (const o of r.state.objects) for (const s of o.servers) {
        assert.ok(s.health >= 0 && s.health <= 100);
        assert.ok(Object.values(s.parts).every((p) => p >= 0 && p <= 100));
      }
    }
  }
  const avg = (g: BotResult[]): number => g.reduce((s, r) => s + r.totals.income, 0) / g.length;
  assert.ok(avg(runs.slow!) > avg(runs.hot!) * 2 && avg(runs.hot!) > avg(runs.greedy!) * 3);
});

/** Üç stratejiyi çalıştırıp sonuçlarını yazar: `npx tsx tools/balance.ts [gün] [tohum]` */
import { objectResaleValue } from '../src/sim/actions';
import { greedyBot, hotBot, runBot, slowBot } from '../tests/bots';

const days = Number(process.argv[2] ?? 30);
const seed = Number(process.argv[3] ?? 42);

for (const bot of [slowBot, hotBot, greedyBot]) {
  const r = runBot(bot, days, seed);
  const worth = r.state.money + r.state.objects.reduce((s, o) => s + objectResaleValue(o), 0);
  const share = r.totals.income > 0 ? (r.totals.electricity / r.totals.income) * 100 : 0;
  console.log(
    [
      r.name.padEnd(34),
      `kasa ${Math.round(r.state.money)}`.padEnd(13),
      `varlık ${Math.round(worth)}`.padEnd(15),
      `gelir ${Math.round(r.totals.income)}`.padEnd(13),
      `elk %${share.toFixed(0)}`.padEnd(8),
      `ceza ${Math.round(r.totals.penalties)}`.padEnd(11),
      `itibar ${r.state.reputation.toFixed(0)}`.padEnd(10),
      `cpu ${r.finalCpu}`.padEnd(9),
      `fesih ${r.cancelled}`.padEnd(8),
      `arıza ${r.incidents}`.padEnd(9),
      `görev ${r.missions.kusursuz}/${r.missions.kabul}/${r.missions.basarisiz}`.padEnd(12),
      `tepe ${r.peakTemp.toFixed(0)}°`.padEnd(8),
      `minHizmet %${(r.minService * 100).toFixed(0)}`.padEnd(14),
      `minGüç %${(r.minPowerFactor * 100).toFixed(0)}`.padEnd(11),
      `minAğ %${(r.minNetRatio * 100).toFixed(0)}`.padEnd(10),
      r.bankruptDay ? `İFLAS gün ${r.bankruptDay}` : r.wonDay ? `HEDEF gün ${r.wonDay}` : 'devam',
      `cpu@3 ${r.checkpoints[3]?.cpu ?? '-'} @6 ${r.checkpoints[6]?.cpu ?? '-'} @12 ${r.checkpoints[12]?.cpu ?? '-'}`,
    ].join(' | '),
  );
}

/**
 * Sabit adımlı oyun saati.
 * Çizim döngüsü her karede geçen gerçek süreyi verir; saat bunu oyun dakikasına çevirip biriktirir
 * ve kaç tam simülasyon adımı atılacağını söyler. Böylece 30 karede de 144 karede de
 * ekonomi ve sıcaklık aynı hızda ilerler.
 */
import { CONFIG } from './config';
import { safe } from './num';

export interface ClockStep {
  /** Bu karede atılacak simülasyon adımı sayısı. */
  ticks: number;
  /** Bir sonraki kareye devreden oyun dakikası. */
  carryMinutes: number;
}

export function gameMinutesPerSecond(speed: number): number {
  return (1440 / CONFIG.time.realSecondsPerDay) * Math.max(0, safe(speed));
}

export function advanceClock(carryMinutes: number, realSeconds: number, speed: number): ClockStep {
  const carry = Math.max(0, safe(carryMinutes));
  if (!(speed > 0)) return { ticks: 0, carryMinutes: carry };
  const dt = Math.min(Math.max(0, safe(realSeconds)), CONFIG.time.maxFrameSeconds);
  const total = carry + dt * gameMinutesPerSecond(speed);
  const tick = CONFIG.time.tickMinutes;
  let ticks = Math.floor(total / tick);
  let rest = total - ticks * tick;
  if (ticks > CONFIG.time.maxTicksPerFrame) {
    // Çok geride kalındıysa yetişmeye çalışma; oyun kısa süre yavaşlar ama donmaz.
    ticks = CONFIG.time.maxTicksPerFrame;
    rest = 0;
  }
  return { ticks, carryMinutes: rest };
}

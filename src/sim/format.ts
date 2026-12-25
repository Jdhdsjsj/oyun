import { safe } from './num';

const TR = 'tr-TR';

export function money(value: number): string {
  const v = Math.round(safe(value));
  return `${v < 0 ? '−' : ''}₺${Math.abs(v).toLocaleString(TR)}`;
}

/** Artı/eksi işaretiyle para: +₺120, −₺45 */
export function signedMoney(value: number): string {
  const v = Math.round(safe(value));
  if (v === 0) return '₺0';
  return `${v > 0 ? '+' : '−'}₺${Math.abs(v).toLocaleString(TR)}`;
}

export function percent(value: number, digits = 0): string {
  const v = safe(value) * 100;
  return `%${v.toLocaleString(TR, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function kw(value: number): string {
  return `${safe(value).toLocaleString(TR, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kW`;
}

export function temp(value: number): string {
  return `${safe(value).toLocaleString(TR, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°C`;
}

export function num(value: number, digits = 0): string {
  return safe(value).toLocaleString(TR, { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

/** Ağ hızı: 1.000 Mbps altı "500 Mbps", üstü "2,5 Gbps" / "100 Gbps". */
export function speed(mbps: number): string {
  const v = Math.max(0, safe(mbps));
  if (v < 1000) return `${num(v)} Mbps`;
  return `${num(v / 1000, 1)} Gbps`;
}

export function clock(minuteOfDay: number): string {
  const m = Math.max(0, Math.floor(safe(minuteOfDay))) % 1440;
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** Kalan süreyi "3 gün 4 sa" biçiminde yazar. */
export function duration(minutes: number): string {
  const m = Math.max(0, Math.round(safe(minutes)));
  const days = Math.floor(m / 1440);
  const hours = Math.floor((m % 1440) / 60);
  if (days > 0) return hours > 0 ? `${days} gün ${hours} sa` : `${days} gün`;
  if (hours > 0) return `${hours} sa`;
  return `${m} dk`;
}

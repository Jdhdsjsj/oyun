/** Şirket kimliği seçenekleri: vurgu rengi ve basit, kod ile çizilen logolar. */
export const COMPANY_COLORS: Record<string, { label: string; hex: string }> = {
  turkuaz: { label: 'Turkuaz', hex: '#3fe0d0' },
  mavi: { label: 'Mavi', hex: '#5aaaff' },
  yesil: { label: 'Yeşil', hex: '#5be38c' },
  kehribar: { label: 'Kehribar', hex: '#ffb547' },
  mercan: { label: 'Mercan', hex: '#ff8f7a' },
  leylak: { label: 'Leylak', hex: '#b79cff' },
};

export const COMPANY_LOGOS: Record<string, string> = {
  katman: 'Katmanlar',
  altigen: 'Altıgen',
  halka: 'Halkalar',
  ucgen: 'Üçgen',
  kafes: 'Kafes',
};

export function companyHex(color: string): string {
  return (COMPANY_COLORS[color] ?? (COMPANY_COLORS.turkuaz as { hex: string })).hex;
}

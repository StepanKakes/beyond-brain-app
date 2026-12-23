// Hovory, společné pro mobil a počítač.

/** "za 25 min", "za 3 h 10 min". Prázdné, když už hovor začal. */
export function zaJakDlouho(startIso: string): string {
  const mins = Math.round((Date.parse(startIso) - Date.now()) / 60_000);
  if (!Number.isFinite(mins) || mins <= 0) return '';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `za ${[h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ')}`;
}

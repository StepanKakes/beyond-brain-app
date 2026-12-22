/** Etapy programu, ve kterých klient může být. Klíče zná i server (beyond-etapy.js). */
export const ETAPY = [
  { key: 'start', label: 'Čeká na start' },
  { key: '1', label: '1. Profil a cílovka' },
  { key: '2', label: '2. Nabídka' },
  { key: '3', label: '3. Marketing' },
  { key: '4', label: '4. Prodej' },
];

export const etapaLabel = (key: string | null) => ETAPY.find((e) => e.key === key)?.label ?? null;

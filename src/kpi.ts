// KPI, společné pro mobil a počítač: jak si číslo stojí proti cíli.
import type { KpiMetric, KpiWeek } from './components/beyond/velin/api';

export type KpiStatus = 'good' | 'warn' | 'bad' | 'none' | 'missing';

/** Unread above zero is amber up to this many, red beyond. */
const ZERO_TOLERANCE = 3;

/** `pace` is the share of the period that has passed (1 for a closed one). */
export function statusOf(value: number | null | undefined, target: number | null | undefined, m: Pick<KpiMetric, 'dir' | 'agg'>, pace = 1): KpiStatus {
  if (value == null) return 'missing';
  if (target == null) return 'none';
  if (m.dir === 'max') {
    const expected = m.agg === 'sum' ? target * pace : target;
    if (expected <= 0) return 'good';
    const pct = (value / expected) * 100;
    return pct >= 100 ? 'good' : pct >= 60 ? 'warn' : 'bad';
  }
  if (value <= target) return 'good';
  if (target <= 0) return value <= ZERO_TOLERANCE ? 'warn' : 'bad';
  const pct = (target / value) * 100;
  return pct >= 60 ? 'warn' : 'bad';
}

/** Kolik procent cíle je splněno. U čísel, kde je míň líp, obráceně. */
export function pctOf(value: number | null | undefined, target: number | null | undefined, m: Pick<KpiMetric, 'dir'>): number | null {
  if (value == null || target == null) return null;
  if (m.dir === 'max') return target > 0 ? Math.round((value / target) * 100) : null;
  if (value <= 0) return 100;
  return target > 0 ? Math.round((target / value) * 100) : null;
}

/** Share of the current week or month that has passed, in days. */
export function paceOfWeek(w: Pick<KpiWeek, 'status' | 'from'>): number {
  if (w.status !== 'current') return 1;
  const days = Math.floor((Date.now() - Date.parse(`${w.from}T00:00:00`)) / 86_400_000) + 1;
  return Math.min(1, Math.max(1 / 7, days / 7));
}
export function paceOfMonth(month: string): number {
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  if (ym !== month) return ym > month ? 1 : 0;
  const daysIn = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return Math.max(1 / daysIn, now.getDate() / daysIn);
}

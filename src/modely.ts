// Nabídka modelů, společná pro mobil a počítač. Claude Code vrací i výchozí volbu a starší
// generace, na výběr ale stačí nejnovější model z každé řady.

export type ModelInfo = { value: string; displayName?: string; description?: string };

/** Popis začíná jménem s verzí, třeba „Opus 5.6 · Most capable…“. */
export function modelName(m: ModelInfo): string {
  const match = (m.description || '').match(/^([A-Za-z][A-Za-z ]*?\s\d[\d.]*)/);
  return match ? match[1].trim() : m.displayName || m.value;
}

const family = (name: string) => name.split(/[\s[]/)[0].toLowerCase();
const version = (name: string) => parseFloat(name.match(/\d+(\.\d+)?/)?.[0] || '0');

/**
 * `now` je nejnovější model z každé řady, `older` všechno ostatní bez opakování.
 * `chosen` je řádek, který platí pro uloženou volbu, i když je uložená jako „default“.
 */
export function sortModels<T extends ModelInfo>(models: T[], current: string): { now: T[]; older: T[]; chosen: T | undefined } {
  // Výchozí volba je jen jiné jméno pro model, který v seznamu většinou je i sám za sebe.
  const named = new Map<string, T>();
  const order: string[] = [];
  for (const m of models) {
    const name = modelName(m);
    if (!named.has(name)) order.push(name);
    if (!named.has(name) || named.get(name)?.value === 'default') named.set(name, m);
  }
  const best = new Map<string, string>();
  for (const name of order) {
    const top = best.get(family(name));
    if (top === undefined || version(name) > version(top)) best.set(family(name), name);
  }
  const pick = (names: string[]) => names.map((name) => named.get(name)).filter((m): m is T => Boolean(m));
  const saved = models.find((m) => m.value === current);
  return {
    now: pick([...best.values()]),
    older: pick(order.filter((name) => best.get(family(name)) !== name)),
    chosen: saved && named.get(modelName(saved)),
  };
}

/** Claude Code popisuje modely anglicky. Popis, který neznáme, se radši neukáže. */
const NOTES: [RegExp, string][] = [
  [/hardest and longest/i, 'Na nejtěžší a nejdelší práci'],
  [/toughest/i, 'Na nejtěžší úkoly'],
  [/complex work and everyday/i, 'Na složitou i běžnou práci'],
  [/everyday, complex/i, 'Na každodenní i složitou práci'],
  [/simpler tasks/i, 'Úsporný na jednodušší úkoly'],
  [/routine/i, 'Úsporný na rutinu'],
  [/quick answers/i, 'Nejrychlejší na krátké odpovědi'],
];

export function czechNote(description?: string): string {
  if (!description) return '';
  return NOTES.find(([re]) => re.test(description))?.[1] ?? '';
}

/**
 * Otázka uprostřed obrazovky místo window.prompt a window.confirm. Vrací
 * Promise: null = zrušeno, jinak napsaný text (u pouhého potvrzení prázdný).
 * Zobrazuje ji <AskHost /> v BeyondApp.
 */
export type Ask = {
  title: string;
  text?: string;
  /** Bez něj je to jen potvrzení. */
  input?: { label: string; placeholder?: string; value?: string; multiline?: boolean };
  confirm?: string;
  danger?: boolean;
};
export type PendingAsk = Ask & { resolve: (answer: string | null) => void };

export function ask(question: Ask): Promise<string | null> {
  return new Promise((resolve) => {
    const event = new CustomEvent<PendingAsk>('beyond:ask', { cancelable: true, detail: { ...question, resolve } });
    // Kde <AskHost /> neběží (mobil), zeptá se prohlížeč.
    if (window.dispatchEvent(event)) {
      const { title, text, input } = question;
      const words = text ? `${title}\n${text}` : title;
      resolve(input ? window.prompt(words, input.value || '') : window.confirm(words) ? '' : null);
    }
  });
}

/** Proč návrh není dobrý. Večer si to brain přečte a příště navrhne líp. */
export const askWhy = () =>
  ask({
    title: 'Zahodit návrh',
    text: 'Brain se z důvodu učí, ale vyplnit ho nemusíš',
    input: { label: 'Proč není dobrý', placeholder: 'Třeba moc obecné' },
    confirm: 'Zahodit',
  });

export const askLink = (previous?: string) =>
  ask({
    title: previous ? 'Upravit odkaz' : 'Vložit odkaz',
    text: previous ? 'Prázdné pole odkaz zruší' : undefined,
    input: { label: 'Adresa', placeholder: 'https://', value: previous || '' },
    confirm: 'Uložit',
  });

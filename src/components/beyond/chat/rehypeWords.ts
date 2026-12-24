import type { Element, ElementContent, Root } from 'hast';

/**
 * Obalí slova odpovědi, aby mohla naběhnout po jednom. Každé slovo je vlastní
 * vrstva, proto jich je jen tolik, kolik je zhruba vidět, a zbytek textu přijde
 * po odstavcích zároveň s posledními slovy.
 */
const MAX_WORDS = 80;
const MAX_STEP_MS = 32;
const SPREAD_MS = 620;

/** Delší kus se musí umět zalomit, takže se jen rozsvítí a neskáče. */
const MAX_LEAP = 24;

function textOf(node: ElementContent): string {
  if (node.type === 'text') return node.value;
  return node.type === 'element' ? node.children.map(textOf).join('') : '';
}

function countWords(node: Root | Element): number {
  return node.children.reduce((sum, child) => {
    if (child.type === 'text') return sum + (child.value.match(/\S+/g)?.length ?? 0);
    if (child.type !== 'element' || child.tagName === 'pre' || child.tagName === 'table') return sum;
    return sum + countWords(child);
  }, 0);
}

function mark(node: Element, name: string, at: number) {
  const names = Array.isArray(node.properties.className) ? node.properties.className : [];
  node.properties.className = [...names, name];
  node.properties.style = `--bb-at: ${Math.round(at)}ms`;
}

export function rehypeWords() {
  return (tree: Root) => {
    const total = Math.min(MAX_WORDS, countWords(tree));
    const step = total > 0 ? Math.min(MAX_STEP_MS, SPREAD_MS / total) : 0;
    let index = 0;

    const word = (children: ElementContent[], length: number): Element => {
      const span: Element = { type: 'element', tagName: 'span', properties: {}, children };
      mark(span, length > MAX_LEAP ? 'bb-word-flow' : 'bb-word', index * step);
      index += 1;
      return span;
    };

    const split = (node: Element) => {
      node.children = node.children.flatMap((child): ElementContent[] => {
        if (child.type === 'text') {
          const parts = child.value.split(/(\s+)/).filter(Boolean);
          // Liché kusy jsou mezery, za stropem zůstane zbytek vcelku.
          const cut = parts.length > (MAX_WORDS - index) * 2 ? Math.max(0, MAX_WORDS - index) * 2 : parts.length;
          const rest = parts.slice(cut).join('');
          const out = parts
            .slice(0, cut)
            .map((part): ElementContent => (/^\s/.test(part) ? { type: 'text', value: part } : word([{ type: 'text', value: part }], part.length)));
          return rest ? [...out, word([{ type: 'text', value: rest }], Infinity)] : out;
        }
        if (child.type !== 'element') return [child];
        if (child.tagName === 'code' || child.tagName === 'img') return [word([child], textOf(child).length)];
        visit(child);
        return [child];
      });
    };

    const visit = (node: Element) => {
      if (index >= MAX_WORDS || node.tagName === 'pre' || node.tagName === 'table') {
        mark(node, 'bb-word-block', index * step);
        return;
      }
      // Odrážka a linka citace jsou mimo slova, objeví se s prvním z nich.
      if (node.tagName === 'li' || node.tagName === 'blockquote' || node.tagName === 'hr') mark(node, 'bb-word-flow', index * step);
      split(node);
    };

    for (const child of tree.children) if (child.type === 'element') visit(child);
  };
}

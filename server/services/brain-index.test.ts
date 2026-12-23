import assert from 'node:assert/strict';
import test from 'node:test';

import { parseFlags } from './brain-index.js';

test('sekce Souvisí není vlajka', () => {
  const flags = parseFlags('# Flags\n\n## 🔴 Díra v rozpočtu\n\n**Stav:** aktivní (k 2026-11-03)\n\n## Souvisí\n- clients/a/profil.md\n');
  assert.deepEqual(flags.map((f) => [f.title, f.severity, f.open]), [['Díra v rozpočtu', 'critical', true]]);
});

test('vlajky psané jako odrážky se přečtou a poznámky zůstanou u nich', () => {
  const flags = parseFlags(
    [
      '# Flags',
      '',
      '- **Kapacita na točení (2026-09-28).** Plný úvazek.',
      '  Doplněno z callu 2026-10-13: přišla první várka.',
      '- **CTA dřív než automatizace (2026-10-13).** Čeká se.',
      '  Doplněno z callu 2026-11-14: vyřešeno. Běží.',
      '- Akné: zatím netlačit do obsahu.',
      '- ~~Kapacita na výcviku (call 2026-10-15): celé dny pryč.~~ Splněno.',
      '',
      '## Souvisí',
      '- clients/a/profil.md',
    ].join('\n'),
  );
  assert.deepEqual(flags.map((f) => [f.title, f.open]), [
    ['Kapacita na točení', true],
    ['CTA dřív než automatizace', false],
    ['Akné', true],
    ['Kapacita na výcviku', false],
  ]);
  assert.match(flags[0].body, /první várka/);
});

test('soubor bez vlajek nevrátí nic', () => {
  assert.deepEqual(parseFlags('# Flags\n\n*Zatím žádné flagy.*\n\n## Souvisí\n- a.md\n'), []);
});

test('pod nadpisem s datem callu je každá odrážka vlastní vlajka', () => {
  const flags = parseFlags('# Flags\n\n## 2026-12-10 (call W4)\n- **Málo času.** Točí jen o víkendu.\n- Nemá nabídku: řeší se příště.\n\n## 🔴 Rozpočet\n\n**Stav:** aktivní\n');
  assert.deepEqual(flags.map((f) => [f.title, f.severity]), [['Málo času', 'watch'], ['Nemá nabídku', 'watch'], ['Rozpočet', 'critical']]);
  assert.match(flags[0].body, /call W4/);
});

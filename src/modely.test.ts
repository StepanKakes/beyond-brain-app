import test from 'node:test';
import assert from 'node:assert/strict';

import { sortModels } from './modely';
import { toolTitle } from './nastroje';

const m = (value: string, name: string) => ({ value, displayName: value, description: `${name} · Most capable for complex work and everyday tasks` });
const all = [m('default', 'Opus 5.6'), m('opus', 'Opus 5.6'), m('fable', 'Fable 5.2'), m('sonnet', 'Sonnet 5.6'), m('haiku', 'Haiku 4.5'), m('claude-opus-5-5', 'Opus 5.5'), m('claude-fable-5-1', 'Fable 5.1')];

test('nabídka drží nejnovější model z každé řady a výchozí volbu neopakuje', () => {
  const { now, older, chosen } = sortModels(all, 'default');
  assert.deepEqual(now.map((x) => x.value), ['opus', 'fable', 'sonnet', 'haiku']);
  assert.deepEqual(older.map((x) => x.value), ['claude-opus-5-5', 'claude-fable-5-1']);
  assert.equal(chosen?.value, 'opus');
});

test('vlastní jméno mimo seznam nic neoznačí', () => {
  assert.equal(sortModels(all, 'claude-neco-9').chosen, undefined);
});

test('nástroj má lidské jméno', () => {
  assert.deepEqual(toolTitle('mcp__notion-7f71__*'), { title: 'Notion', sub: 'Celý konektor' });
  assert.deepEqual(toolTitle('mcp__beo-014b__send_dm'), { title: 'Beo', sub: 'Send dm' });
  assert.deepEqual(toolTitle('Bash'), { title: 'Spouštět příkazy', sub: '' });
});

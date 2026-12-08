import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findLostContent, rewriteWikiLinks } from '../src/server/wikiContent.ts';

const F = '```';

test('a merge that keeps everything reports nothing, even when blocks move into a quote', () => {
  const a = `# A\n\n${F}mermaid\ngraph TD\n  A-->B\n${F}\n\n![diagram](../assets/a/flow.png)\n\nSee [[redis-lock]].\n`;
  const b = `# B\n\n> [!WARNING] CONFLICT (Needs Resolution)\n> - **Source A (2026-01-02)**: 30s\n> - **Source B (2026-02-03)**: 3s\n`;
  const merged =
    `# A\n\n> ${F}mermaid\n> graph TD\n>   A-->B\n> ${F}\n\n![diagram](../../assets/a/flow.png)\n\n` +
    `See [[redis-lock|the lock note]].\n\n> [!WARNING] CONFLICT (Needs Resolution)\n> - **Source A (2026-01-02)**: 30s\n> - **Source B (2026-02-03)**: 3s\n`;
  assert.deepEqual(findLostContent([a, b], merged), []);
});

test('dropped code, images, conflict / history lines and links are listed once each', () => {
  const source =
    `# A\n\n${F}bash\nnpm run build\n${F}\n\n${F}bash\nnpm run build\n${F}\n\n![x](../assets/a/shot.png)\n\n` +
    `> [!NOTE] 2026-03-01 演进更新\n> 此前（2026-01-05）记录为 30s\n\n> [!WARNING] CONFLICT\n\n[[kafka]] [[b]]\n`;
  const lost = findLostContent([source], '# A\n\nshort\n', new Set(['b']));
  assert.equal(lost.length, 6, lost.join(' | '));
  assert.ok(lost.some((l) => l.includes('bash') && l.includes('npm run build')));
  assert.ok(lost.some((l) => l.includes('assets/a/shot.png')));
  assert.ok(lost.some((l) => l.includes('2026-03-01')));
  assert.ok(lost.some((l) => l.includes('此前（2026-01-05）记录为 30s')));
  assert.ok(lost.some((l) => l.includes('CONFLICT')));
  assert.ok(lost.includes('内链 [[kafka]]'));
  assert.ok(!lost.some((l) => l.includes('[[b]]')), 'links between the merged notes are ignored');
});

test('a code block whose content changed counts as lost', () => {
  const source = `${F}ts\nconst a = 1;\nconst b = 2;\n${F}\n`;
  assert.equal(findLostContent([source], `${F}ts\nconst a = 1;\n${F}\n`).length, 1);
});

test('links are rewritten with their labels kept, code left alone', () => {
  const md =
    'See [[Old-Note]] and [[topics/old-note|the old one]] but not [[other]].\n' +
    '`[[old-note]]` in inline code\n\n' +
    `${F}md\n[[old-note]]\n${F}\n`;
  const mapping = new Map([
    ['old-note', 'new-note'],
    ['topics/old-note', 'new-note'],
  ]);
  const { text, count } = rewriteWikiLinks(md, mapping);
  assert.equal(count, 2);
  assert.ok(text.startsWith('See [[new-note]] and [[new-note|the old one]] but not [[other]].'));
  assert.ok(text.includes('`[[old-note]]` in inline code'));
  assert.ok(text.includes(`${F}md\n[[old-note]]\n${F}`));
});

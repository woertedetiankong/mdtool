import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectConflictMarker, localDateString, parseFrontmatter } from '../src/shared/frontmatter.ts';

test('inline tag arrays', () => {
  const { frontmatter, body } = parseFrontmatter('---\nname: a\ntags: [redis, "lock", 分布式]\n---\n\n# A\n');
  assert.deepEqual(frontmatter.tags, ['redis', 'lock', '分布式']);
  assert.equal(frontmatter.name, 'a');
  assert.equal(body, '\n# A\n');
});

test('block-list tags', () => {
  const { frontmatter } = parseFrontmatter('---\nname: a\ntags:\n  - redis\n  - lock\nupdated: 2026-01-02\n---\nbody');
  assert.deepEqual(frontmatter.tags, ['redis', 'lock']);
  assert.equal(frontmatter.updated, '2026-01-02');
});

test('folded description and quoted values', () => {
  const { frontmatter } = parseFrontmatter(
    '---\ndescription: >\n  first line\n  second line\nsource: "https://example.com/a: b"\n---\n',
  );
  assert.equal(frontmatter.description, 'first line second line');
  assert.equal(frontmatter.source, 'https://example.com/a: b');
});

test('documents without frontmatter are returned untouched', () => {
  const text = '# Title\n\n---\n\nnot frontmatter\n';
  assert.deepEqual(parseFrontmatter(text), { frontmatter: {}, body: text });
});

test('CRLF frontmatter', () => {
  const { frontmatter, body } = parseFrontmatter('---\r\nname: a\r\ntags:\r\n  - x\r\n---\r\nbody');
  assert.equal(frontmatter.name, 'a');
  assert.deepEqual(frontmatter.tags, ['x']);
  assert.equal(body, 'body');
});

test('conflict markers written by the /wiki skill are detected', () => {
  assert.equal(detectConflictMarker('> [!WARNING] CONFLICT 两处说法不一致'), true);
  assert.equal(detectConflictMarker('> [!WARNING]\n> CONFLICT: A vs B'), true);
  assert.equal(detectConflictMarker('CONFLICT（待确认）'), true);
});

test('ordinary prose and code are not conflicts', () => {
  assert.equal(detectConflictMarker('We hit a merge conflict: resolved by rebase.'), false);
  assert.equal(detectConflictMarker('```\nCONFLICT (content): Merge conflict in a.ts\n```'), false);
  assert.equal(detectConflictMarker('git prints `CONFLICT (content)` here'), false);
});

test('localDateString uses the local calendar day', () => {
  assert.equal(localDateString(new Date(2026, 0, 5, 0, 30)), '2026-01-05');
  assert.equal(localDateString(new Date(2026, 11, 31, 23, 59)), '2026-12-31');
});

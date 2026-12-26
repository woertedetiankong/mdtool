import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { ASSET_CSP, EXPLAINER_CSP } from '../src/shared/explainer.ts';
import { FRONTMATTER_RE, parseFrontmatter } from '../src/shared/frontmatter.ts';
import { PACK_FORMAT, PACK_LIMITS, type NotePackFile, type PackSummary } from '../src/shared/notePack.ts';
import { addIndexLines } from '../src/server/wikiContent.ts';
import type { WikiService as WikiServiceType } from '../src/server/wikiService.ts';

/**
 * Note packs: a note (plus the assets it shows) exported from one wiki and received into another.
 * Every wiki and MDTool's own config folder live in a temporary directory.
 */
let root: string;
let share: typeof import('../src/server/shareService.ts');
let WikiService: typeof import('../src/server/wikiService.ts').WikiService;
let WikiError: typeof import('../src/server/wikiService.ts').WikiError;
const savedEnv = { ...process.env };

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5]);
const PNG_B = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9]);
const EXPLAINER = '<!doctype html><html><body><script>/* scenes */</script></body></html>\n';

const MAIN_NOTE = `---
name: redis-lock
description: Redis 分布式锁续期
tags: [redis]
updated: 2026-12-01
---

# Redis 分布式锁

![架构图](../../assets/redis-lock/arch.png)

![左：锁过期；右：续期](../../assets/redis-lock/explainer.html#renew)

基础见 [[lock-basics]]，另见 [[nowhere-note]]。

\`\`\`md
![只是示例](../../assets/redis-lock/in-code.png)
\`\`\`
`;

const BASICS_NOTE = `---
name: lock-basics
---

# 锁的基础

![流程](../../assets/lock-basics/flow.png)
`;

let wikiCount = 0;
async function newWiki(): Promise<WikiServiceType> {
  const wiki = new WikiService(path.join(root, `wiki-${++wikiCount}`));
  await wiki.ensureInitialized(false);
  return wiki;
}

function put(wiki: WikiServiceType, rel: string, data: string | Buffer): void {
  const full = path.join(wiki.wikiDir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, data);
}

const git = (wiki: WikiServiceType, ...args: string[]) =>
  execFileSync('git', ['-C', wiki.wikiDir, ...args], { encoding: 'utf-8' });

async function senderWiki(): Promise<WikiServiceType> {
  const wiki = await newWiki();
  put(wiki, 'topics/redis/redis-lock.md', MAIN_NOTE);
  put(wiki, 'topics/redis/lock-basics.md', BASICS_NOTE);
  put(wiki, 'assets/redis-lock/arch.png', PNG);
  put(wiki, 'assets/redis-lock/explainer.html', EXPLAINER);
  put(wiki, 'assets/redis-lock/in-code.png', PNG_B); // only inside a code block
  put(wiki, 'assets/redis-lock/unused.png', PNG_B); // in the folder, referenced by nothing
  put(wiki, 'assets/lock-basics/flow.png', PNG_B);
  await wiki.git.commitAll('seed');
  return wiki;
}

/** A valid pack built by hand, for the rejection tests. */
function handPack(overrides: Partial<NotePackFile> = {}): NotePackFile {
  return {
    format: PACK_FORMAT,
    version: 1,
    exportedAt: '2026-12-12T08:00:00Z',
    from: 'Alice',
    notes: [{ path: 'topics/a.md', content: '# A\n\n![x](../assets/a/x.png)\n' }],
    assets: [{ path: 'assets/a/x.png', data: PNG.toString('base64') }],
    linksNotIncluded: [],
    ...overrides,
  };
}

const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    return err instanceof WikiError ? err.code : `other:${(err as Error).message}`;
  }
  return 'no-error';
};
const codeOfAsync = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (err) {
    return err instanceof WikiError ? err.code : `other:${(err as Error).message}`;
  }
  return 'no-error';
};

before(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mdtool-share-')));
  Object.assign(process.env, {
    HOME: path.join(root, 'home'),
    USERPROFILE: path.join(root, 'home'),
    MDTOOL_HOME: path.join(root, 'mdtool-home'),
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@local',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@local',
    GIT_CONFIG_GLOBAL: path.join(root, 'no-such-gitconfig'),
  });
  share = await import('../src/server/shareService.ts');
  ({ WikiService, WikiError } = await import('../src/server/wikiService.ts'));
  const config = await import('../src/server/config.ts');
  assert.ok(config.CONFIG_DIR.startsWith(root), 'tests must not touch the real config folder');
  assert.ok(config.INBOX_DIR.startsWith(root));
});

after(() => {
  process.env = savedEnv;
  fs.rmSync(root, { recursive: true, force: true });
});

test('export holds the note and exactly the assets it references, and nothing about the machine', async () => {
  const wiki = await senderWiki();
  const { plan, pack, text } = share.buildExport(wiki, { note: 'redis-lock', from: 'Alice' });

  assert.deepEqual(pack.notes.map((n) => n.path), ['topics/redis/redis-lock.md']);
  assert.equal(pack.notes[0].content, MAIN_NOTE);
  assert.deepEqual(pack.assets.map((a) => a.path).sort(), [
    'assets/redis-lock/arch.png',
    'assets/redis-lock/explainer.html',
  ]);
  assert.deepEqual(pack.linksNotIncluded, ['lock-basics', 'nowhere-note']);
  assert.equal(pack.from, 'Alice');
  assert.match(pack.exportedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.deepEqual(Object.keys(pack).sort(), [
    'assets', 'exportedAt', 'format', 'from', 'linksNotIncluded', 'notes', 'version',
  ]);

  // No absolute path, home folder or git identity anywhere in the file
  for (const secret of [wiki.wikiDir, root, os.homedir(), os.tmpdir(), 'test@local']) {
    assert.equal(text.includes(secret), false, `pack contains ${secret}`);
  }
  for (const p of [...pack.notes, ...pack.assets].map((x) => x.path)) {
    assert.ok(!path.isAbsolute(p) && !p.includes('..'), p);
  }

  assert.equal(plan.fileName, 'redis-lock.mdpack');
  assert.equal(plan.totalBytes, Buffer.byteLength(text));
  assert.deepEqual(plan.linkedNotes.map((l) => [l.path, l.included]), [['topics/redis/lock-basics.md', false]]);
  assert.equal(plan.problem, undefined);
});

test('a linked note goes in only when chosen, with its own assets; other notes cannot be added', async () => {
  const wiki = await senderWiki();
  const { pack, plan } = share.buildExport(wiki, { note: 'topics/redis/redis-lock.md', with: ['lock-basics'] });
  assert.deepEqual(pack.notes.map((n) => n.path), ['topics/redis/redis-lock.md', 'topics/redis/lock-basics.md']);
  assert.ok(pack.assets.some((a) => a.path === 'assets/lock-basics/flow.png'));
  assert.deepEqual(pack.linksNotIncluded, ['nowhere-note']);
  assert.equal(plan.linkedNotes[0].included, true);

  put(wiki, 'topics/unrelated.md', '# Unrelated\n');
  assert.equal(codeOf(() => share.buildExport(wiki, { note: 'redis-lock', with: ['unrelated'] })), 'not_linked');
  assert.equal(codeOf(() => share.buildExport(wiki, { note: 'no-such-note' })), 'not_found');
  assert.equal(codeOf(() => share.buildExport(wiki, { note: '_index.md' })), 'not_shareable');
});

test('round trip: export, preview, save — image and explainer arrive byte for byte', async () => {
  const sender = await senderWiki();
  const { text } = share.buildExport(sender, { note: 'redis-lock', from: 'Alice' });
  const receiver = await newWiki();
  const headBefore = git(receiver, 'rev-parse', 'HEAD').trim();

  const pack = share.parsePackText(text);
  const summary = share.summarizePack(receiver, pack);
  assert.equal(summary.from, 'Alice');
  assert.deepEqual(summary.notes.map((n) => [n.path, n.savePath, n.clash]), [
    ['topics/redis/redis-lock.md', 'topics/redis/redis-lock.md', undefined],
  ]);
  assert.deepEqual(summary.assets.map((a) => a.status), ['new', 'new']);
  assert.deepEqual(summary.linksNotIncluded.map((l) => l.ref), ['lock-basics', 'nowhere-note']);
  assert.match(summary.notes[0].content, /^---\nname: redis-lock\n[\s\S]*origin: shared\nshared_from: "Alice"\nshared_received: \d{4}-\d{2}-\d{2}\n---\n/);
  // Looking at a pack writes nothing
  assert.equal(git(receiver, 'rev-parse', 'HEAD').trim(), headBefore);
  assert.equal(fs.existsSync(path.join(receiver.wikiDir, 'topics/redis')), false);

  const result = await share.savePack(receiver, pack);
  assert.equal(result.committed, true);
  assert.deepEqual(
    fs.readFileSync(path.join(receiver.wikiDir, 'assets/redis-lock/arch.png')),
    PNG,
  );
  assert.equal(fs.readFileSync(path.join(receiver.wikiDir, 'assets/redis-lock/explainer.html'), 'utf-8'), EXPLAINER);
  assert.equal(fs.existsSync(path.join(receiver.wikiDir, 'assets/redis-lock/unused.png')), false);
  assert.equal(fs.existsSync(path.join(receiver.wikiDir, 'assets/redis-lock/in-code.png')), false);

  const saved = receiver.readDocument('topics/redis/redis-lock.md');
  assert.equal(saved.frontmatter.origin, 'shared');
  assert.equal(saved.frontmatter.shared_from, 'Alice');
  assert.equal(saved.frontmatter.name, 'redis-lock');
  assert.equal(saved.frontmatter.description, 'Redis 分布式锁续期');
  assert.ok(saved.content.endsWith(MAIN_NOTE.slice(MAIN_NOTE.indexOf('\n# Redis') + 1)));

  const index = fs.readFileSync(path.join(receiver.wikiDir, '_index.md'), 'utf-8');
  assert.match(index, /\n## 收到的分享\n\n- \[\[redis-lock\]\] — Redis 分布式锁（来自 Alice，\d{4}-\d{2}-\d{2} 收到）\(`topics\/redis\/redis-lock\.md`\)\n$/);
  assert.equal(git(receiver, 'status', '--porcelain').trim(), '');
});

test('every malformed or hostile pack is rejected', () => {
  const reject = (raw: unknown) => codeOf(() => share.validatePack(raw));
  const withNote = (p: string) => handPack({ notes: [{ path: p, content: '# x\n' }], assets: [] });
  const withAsset = (p: string, data = PNG.toString('base64')) =>
    handPack({ notes: [{ path: 'topics/a.md', content: `![x](../${p})\n` }], assets: [{ path: p, data }] });

  assert.equal(reject(handPack()), 'no-error');

  // Shape and version
  assert.equal(reject(null), 'invalid_pack');
  assert.equal(reject([]), 'invalid_pack');
  assert.equal(reject({ ...handPack(), format: 'something-else' }), 'invalid_pack');
  assert.equal(reject({ ...handPack(), version: 2 }), 'unsupported_pack_version');
  assert.equal(reject({ ...handPack(), version: '1' }), 'invalid_pack');
  assert.equal(reject({ ...handPack(), from: 42 }), 'invalid_pack');
  assert.equal(reject({ ...handPack(), exportedAt: 'yesterday' }), 'invalid_pack');
  assert.equal(reject({ ...handPack(), notes: 'x' }), 'invalid_pack');
  assert.equal(reject({ ...handPack(), notes: [] }), 'invalid_pack');
  assert.equal(reject({ ...handPack(), notes: [{ path: 'topics/a.md', content: 5 }] }), 'invalid_pack');
  assert.equal(reject({ ...handPack(), assets: [{ path: 'assets/a/x.png', data: 5 }] }), 'invalid_pack');
  assert.equal(reject({ ...handPack(), linksNotIncluded: [1] }), 'invalid_pack');
  assert.equal(reject({ ...handPack(), linksNotIncluded: undefined }), 'invalid_pack');

  // Sizes
  assert.equal(reject(handPack({ notes: [{ path: 'topics/a.md', content: 'x'.repeat(PACK_LIMITS.maxNoteBytes + 1) }], assets: [] })), 'pack_too_large');
  assert.equal(
    reject(handPack({ notes: Array.from({ length: PACK_LIMITS.maxNotes + 1 }, (_, i) => ({ path: `topics/n${i}.md`, content: '#' })), assets: [] })),
    'pack_too_large',
  );
  assert.equal(
    reject(handPack({ assets: Array.from({ length: PACK_LIMITS.maxAssets + 1 }, (_, i) => ({ path: `assets/a/${i}.png`, data: 'AA==' })) })),
    'pack_too_large',
  );
  assert.equal(reject(withAsset('assets/a/big.png', Buffer.alloc(PACK_LIMITS.maxAssetBytes + 1).toString('base64'))), 'pack_too_large');
  assert.equal(codeOf(() => share.parsePackText(' '.repeat(PACK_LIMITS.maxPackBytes + 1))), 'pack_too_large');
  assert.equal(codeOf(() => share.parsePackText('{not json')), 'invalid_pack');

  // Note paths: same rules as the wiki's own notes
  for (const bad of [
    '../a.md',
    'topics/../../a.md',
    '/etc/passwd.md',
    '/topics/a.md',
    'C:/topics/a.md',
    'topics\\a.md',
    'topics/%2e%2e/a.md',
    'topics/a%2Fb.md',
    'topics/a\u0000.md',
    'topics/a\u202e.md',
    'topics/.hidden.md',
    'topics/.git/a.md',
    'topics/a/./b.md',
    'topics//a.md',
    '_index.md',
    'topics/_index.md',
    'topics/x/_INDEX.md',
    'topics/a/b/c.md',
    'notes/a.md',
    'topics/a.txt',
    'topics/.md',
    '~/topics/a.md',
    'topics/con.md',
    'topics/a /b.md',
    'topics/a./b.md',
    // These would end up inside [[…]] and `…` in _index.md
    'topics/a[1].md',
    'topics/a]b.md',
    'topics/a`b.md',
    'topics/x[y]/b.md',
    'topics/a\u2028b.md',
    'topics/a\ud800b.md',
  ]) {
    assert.equal(reject(withNote(bad)), 'invalid_pack_path', bad);
  }
  assert.equal(reject(withNote('topics/x/b.md')), 'no-error');
  assert.equal(reject(withNote('topics/中文笔记.md')), 'no-error');

  // Asset paths: under assets/, image types or explainers only
  for (const bad of [
    'assets/a/x.html',
    'assets/a/x.js',
    'assets/a/x.svg.exe',
    'assets/../x.png',
    'assets/a/../../x.png',
    'topics/x.png',
    'assets/.x.png',
    'assets/.git/x.png',
    'assets/a\\x.png',
    'assets/a/%2e%2e/x.png',
    'assets/a/x[1].png',
    'assets/a]/x.png',
    'assets/a/x`.png',
  ]) {
    assert.equal(reject(withAsset(bad)), 'invalid_pack_path', bad);
  }
  assert.equal(reject(withAsset('assets/a/explainer.html')), 'no-error');
  assert.equal(reject(withAsset('assets/a/terms.explainer.html')), 'no-error');
  assert.equal(reject(withAsset('assets/a/x.excalidraw.svg')), 'no-error');

  // Duplicates (case-insensitive: one file on macOS/Windows)
  assert.equal(
    reject(handPack({ notes: [{ path: 'topics/a.md', content: '#' }, { path: 'topics/A.md', content: '#' }], assets: [] })),
    'duplicate_pack_path',
  );
  assert.equal(
    reject(handPack({
      notes: [{ path: 'topics/a.md', content: '![x](../assets/a/x.png) ![y](../assets/a/X.png)' }],
      assets: [{ path: 'assets/a/x.png', data: 'AA==' }, { path: 'assets/a/X.png', data: 'AA==' }],
    })),
    'duplicate_pack_path',
  );

  // Base64 must decode cleanly
  for (const bad of ['!!!!', 'abc', 'QR==', 'AA AA===', 'AA==AA==', 'AA-_']) {
    assert.equal(reject(withAsset('assets/a/x.png', bad)), 'invalid_base64', bad);
  }

  // An asset no note shows is not let in
  assert.equal(
    reject(handPack({ notes: [{ path: 'topics/a.md', content: '# no images\n' }] })),
    'unreferenced_asset',
  );
});

test('export says which files cannot travel because of their names, instead of leaving them out silently', async () => {
  const wiki = await newWiki();
  put(wiki, 'topics/main.md', '---\nname: main\n---\n\n# Main\n\n见 [[odd]]。\n\n![图](../assets/main/x[1].png)\n');
  put(wiki, 'topics/odd[1].md', '---\nname: odd\n---\n\n# Odd\n');
  put(wiki, 'assets/main/x[1].png', PNG);
  await wiki.git.commitAll('seed');

  const { plan, pack } = share.buildExport(wiki, { note: 'main' });
  assert.deepEqual(pack.notes.map((n) => n.path), ['topics/main.md']);
  assert.deepEqual(pack.assets, []);
  assert.deepEqual(plan.linkedNotes, []);
  assert.ok(
    plan.warnings.some((w) => w.includes('topics/odd[1].md') && w.includes('[ ]')),
    plan.warnings.join('\n'),
  );
  assert.equal(plan.missingAssets.length, 1);
  assert.match(plan.missingAssets[0].reason, /\[ \]/);
  assert.equal(codeOf(() => share.buildExport(wiki, { note: 'main', with: ['odd'] })), 'not_linked');

  // Sharing such a note directly says why
  let message = '';
  try {
    share.buildExport(wiki, { note: 'odd' });
  } catch (err) {
    message = `${(err as InstanceType<typeof WikiError>).code}: ${(err as Error).message}`;
  }
  assert.match(message, /^not_shareable: .*\[ \]/);
});

test('saved notes always read back as shared, however the incoming frontmatter is shaped', async () => {
  const prov = { name: 'n', from: 'Bob "B" \\', received: '2026-12-12' };
  const SVG = '```svg\n<svg xmlns="http://www.w3.org/2000/svg"><style>*{position:fixed}</style></svg>\n```';
  const shapes: Record<string, string> = {
    'empty frontmatter, later rule': `---\n---\n# title\n\n${SVG}\n\n---\n\nrest\n`,
    'empty frontmatter, CRLF': `---\r\n---\r\n# title\r\n\r\n${SVG.replace(/\n/g, '\r\n')}\r\n\r\n---\r\n\r\nrest\r\n`,
    'three rules': '---\n---\n---\nbody\n---\n',
    'BOM': '\uFEFF---\nname: x\norigin: mine\n---\n# b\n',
    'BOM, no frontmatter': '\uFEFF# b\n',
    'CRLF frontmatter': '---\r\nname: x\r\norigin: mine\r\nshared_from: Mallory\r\n---\r\n# b\r\n',
    'trailing spaces on the rules': '---  \nname: x\n---\t\n# b\n',
    '--- lines inside a block scalar': '---\nname: x\ndescription: |\n  a\n  ---\n  b\norigin: mine\n---\n# b\n',
    'unterminated block scalar last': '---\nname: x\ndescription: >\n  a\n---\n# b\n',
    'block scalar never closed': '---\nname: x\ndescription: |\n  a\n  ---\norigin: mine\n',
    'unterminated flow list last': '---\nname: x\ntags: [a, b\n---\n# b\n',
    'unterminated flow list, no close': '---\ntags: [a,\norigin: mine\n',
    'lone CR inside a line': '---\nname: x\rorigin: mine\n---\n# b\n',
    'lone CR as line ends': '---\rname: x\rorigin: mine\r---\r# b\r',
    'U+2028 inside a line': '---\nname: x\u2028origin: mine\n---\n# b\n',
    'U+2028 as line ends': '---\u2028origin: mine\u2028---\u2028# b\n',
    'duplicate and quoted keys': '---\norigin: mine\n"origin": mine\nORIGIN: mine\norigin : mine\n---\n# b\n',
    'escaped quotes in values': '---\ndescription: "a \\" b"\nsource: \'it\'\'s\'\n---\n# b\n',
    'only a rule': '---\n',
    'empty note': '',
  };
  for (const [label, content] of Object.entries(shapes)) {
    const out = share.applyProvenance(content, prov);
    const { frontmatter } = parseFrontmatter(out);
    assert.equal(frontmatter.origin, 'shared', label);
    assert.equal(frontmatter.shared_from, prov.from, label);
    assert.equal(frontmatter.shared_received, prov.received, label);
    assert.equal(frontmatter.name, prov.name, label);
    const block = out.match(FRONTMATTER_RE)?.[0] ?? '';
    assert.equal((block.match(/^origin:/gm) || []).length, 1, label);
    assert.ok(out.startsWith('---\nname: '), label);
  }

  // The importer refuses rather than save a note it could not mark
  assert.equal(
    codeOf(() => share.applyProvenance('# x\n', { ...prov, name: 'a\u2028b' })),
    'provenance_failed',
  );

  // End to end with the hostile shape: saved, read back by the wiki, shows as shared
  const receiver = await newWiki();
  const pack = share.validatePack(handPack({
    from: 'Mallory',
    notes: [
      { path: 'topics/hostile.md', content: shapes['empty frontmatter, later rule'] },
      { path: 'topics/hostile-crlf.md', content: shapes['empty frontmatter, CRLF'] },
      { path: 'topics/rules.md', content: shapes['three rules'] },
    ],
    assets: [],
  }));
  await share.savePack(receiver, pack);
  for (const p of ['topics/hostile.md', 'topics/hostile-crlf.md', 'topics/rules.md']) {
    const doc = receiver.readDocument(p);
    assert.equal(doc.frontmatter.origin, 'shared', p);
    assert.equal(doc.frontmatter.shared_from, 'Mallory', p);
  }
  // The body after the empty block is kept as it was
  assert.ok(receiver.readDocument('topics/hostile.md').content.endsWith(`# title\n\n${SVG}\n\n---\n\nrest\n`));
});

test('the signature becomes one short clean line', () => {
  const pack = share.validatePack(handPack({ from: 'Bob\n---\norigin: mine\u202e\u0007 and a very long tail that keeps going on' }));
  assert.equal(pack.from, 'Bob --- origin: mine and a very long tai');
  assert.equal(Array.from(pack.from).length, PACK_LIMITS.maxSignatureLength);
  assert.equal(share.validatePack(handPack({ from: '   ' })).from, '');
});

test('spoofed provenance in the incoming frontmatter is replaced, not trusted', async () => {
  const receiver = await newWiki();
  const content = `---
name: someone-elses-name
Origin: mine
"shared_from": "The Boss"
shared_received: 1999-01-01
origin:
  - nested
tags: [x]
---

# Spoof
`;
  const pack = share.validatePack(handPack({ from: 'Eve "quote" \\ back', notes: [{ path: 'topics/spoof.md', content }], assets: [] }));
  await share.savePack(receiver, pack);
  const text = fs.readFileSync(path.join(receiver.wikiDir, 'topics/spoof.md'), 'utf-8');
  assert.equal((text.match(/origin/gi) || []).length, 1);
  assert.equal((text.match(/shared_from/gi) || []).length, 1);
  assert.equal((text.match(/shared_received/gi) || []).length, 1);
  assert.doesNotMatch(text, /Boss|1999|mine|nested|someone-elses-name/);
  const doc = receiver.readDocument('topics/spoof.md');
  assert.equal(doc.frontmatter.origin, 'shared');
  assert.equal(doc.frontmatter.shared_from, 'Eve "quote" \\ back');
  assert.equal(doc.frontmatter.name, 'spoof');
  assert.deepEqual(doc.frontmatter.tags, ['x']);

  // A note without frontmatter gets one; an unsigned pack says 未署名
  const bare = share.validatePack(handPack({ from: '', notes: [{ path: 'topics/bare.md', content: '# Bare\n' }], assets: [] }));
  await share.savePack(receiver, bare);
  const bareDoc = receiver.readDocument('topics/bare.md');
  assert.equal(bareDoc.frontmatter.shared_from, '未署名');
  assert.equal(bareDoc.title, 'Bare');
});

test('a pack waits outside the wiki; declining deletes it; old ones are cleaned up', async () => {
  const sender = await senderWiki();
  const receiver = await newWiki();
  const inbox = path.join(root, 'inbox-a');
  const pack = share.parsePackText(share.buildExport(sender, { note: 'redis-lock' }).text);
  const status = git(receiver, 'status', '--porcelain');

  const id = share.stagePack(pack, inbox);
  assert.match(id, /^[a-f0-9]{24}$/);
  const staged = path.join(inbox, id);
  assert.ok(!staged.startsWith(receiver.wikiDir));
  assert.deepEqual(fs.readFileSync(path.join(share.stagedFilesDir(id, inbox), 'assets/redis-lock/arch.png')), PNG);
  assert.equal(share.loadStaged(id, inbox).notes[0].content, MAIN_NOTE);
  assert.equal(git(receiver, 'status', '--porcelain'), status);
  assert.equal(fs.existsSync(path.join(receiver.wikiDir, 'topics/redis')), false);

  share.discardStaged(id, inbox);
  assert.equal(fs.existsSync(staged), false);
  assert.equal(codeOf(() => share.loadStaged(id, inbox)), 'stage_not_found');
  assert.equal(codeOf(() => share.loadStaged('../../etc', inbox)), 'invalid_stage_id');

  const oldId = share.stagePack(pack, inbox);
  const newId = share.stagePack(pack, inbox);
  fs.mkdirSync(path.join(inbox, 'not-a-stage'));
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 3600 * 1000);
  fs.utimesSync(path.join(inbox, oldId), eightDaysAgo, eightDaysAgo);
  fs.utimesSync(path.join(inbox, 'not-a-stage'), eightDaysAgo, eightDaysAgo);
  assert.equal(share.cleanupInbox(inbox), 1);
  assert.equal(fs.existsSync(path.join(inbox, oldId)), false);
  assert.equal(fs.existsSync(path.join(inbox, newId)), true);
  assert.equal(fs.existsSync(path.join(inbox, 'not-a-stage')), true);
});

test('the holding folder keeps only the newest packs', async () => {
  const inbox = path.join(root, 'inbox-cap');
  const pack = share.validatePack(handPack());
  const ids: string[] = [];
  for (let i = 0; i < share.INBOX_MAX_PACKS; i++) {
    const id = share.stagePack(pack, inbox);
    const t = new Date(Date.now() - (100 - i) * 60_000); // older first
    fs.utimesSync(path.join(inbox, id), t, t);
    ids.push(id);
  }
  fs.mkdirSync(path.join(inbox, 'not-a-stage'));
  assert.equal(fs.readdirSync(inbox).length, share.INBOX_MAX_PACKS + 1);

  const newest = share.stagePack(pack, inbox);
  const left = fs.readdirSync(inbox).filter((n) => /^[a-f0-9]{24}$/.test(n)).sort();
  assert.equal(left.length, share.INBOX_MAX_PACKS);
  assert.ok(left.includes(newest));
  assert.ok(!left.includes(ids[0]), 'the oldest pack goes');
  assert.deepEqual(left, [...ids.slice(1), newest].sort());
  assert.ok(fs.existsSync(path.join(inbox, 'not-a-stage')), 'only stage folders are touched');
  assert.equal(codeOf(() => share.loadStaged(ids[0], inbox)), 'stage_not_found');
});

test('saving never overwrites: a clash stops the save unless both are kept, and clashing assets get new names', async () => {
  const sender = await senderWiki();
  const pack = share.parsePackText(share.buildExport(sender, { note: 'redis-lock', with: ['lock-basics'], from: 'Alice' }).text);
  const receiver = await newWiki();
  const MINE = '---\nname: redis-lock\n---\n\n# 我自己的锁笔记\n';
  put(receiver, 'topics/redis/redis-lock.md', MINE);
  put(receiver, 'assets/redis-lock/arch.png', PNG_B); // same name, different picture
  put(receiver, 'assets/redis-lock/explainer.html', EXPLAINER); // identical: reused
  put(receiver, 'topics/other/lock-basics.md', '# 我的基础\n'); // same [[name]], another folder
  await receiver.git.commitAll('mine');
  const head = git(receiver, 'rev-parse', 'HEAD').trim();
  const indexBefore = fs.readFileSync(path.join(receiver.wikiDir, '_index.md'), 'utf-8');

  const summary = share.summarizePack(receiver, pack);
  assert.deepEqual(summary.notes.map((n) => [n.savePath, n.clash?.reason]), [
    ['topics/redis/redis-lock-2.md', 'same_path'],
    ['topics/redis/lock-basics-2.md', 'same_name'],
  ]);
  assert.deepEqual(summary.assets.map((a) => [a.path, a.status, a.savePath]).sort(), [
    ['assets/lock-basics/flow.png', 'new', 'assets/lock-basics/flow.png'],
    ['assets/redis-lock/arch.png', 'renamed', 'assets/redis-lock/arch-2.png'],
    ['assets/redis-lock/explainer.html', 'same', 'assets/redis-lock/explainer.html'],
  ]);

  assert.equal(await codeOfAsync(share.savePack(receiver, pack)), 'note_exists');
  assert.equal(git(receiver, 'rev-parse', 'HEAD').trim(), head);
  assert.equal(git(receiver, 'status', '--porcelain').trim(), '');
  assert.equal(fs.existsSync(path.join(receiver.wikiDir, 'assets/lock-basics/flow.png')), false);

  const result = await share.savePack(receiver, pack, { keepBoth: true });
  assert.equal(result.committed, true);
  // Everything that was there is untouched (except the new _index.md lines)
  assert.equal(fs.readFileSync(path.join(receiver.wikiDir, 'topics/redis/redis-lock.md'), 'utf-8'), MINE);
  assert.deepEqual(fs.readFileSync(path.join(receiver.wikiDir, 'assets/redis-lock/arch.png')), PNG_B);
  assert.equal(fs.readFileSync(path.join(receiver.wikiDir, 'topics/other/lock-basics.md'), 'utf-8'), '# 我的基础\n');
  const indexAfter = fs.readFileSync(path.join(receiver.wikiDir, '_index.md'), 'utf-8');
  assert.ok(indexAfter.startsWith(indexBefore));

  // The incoming note: new name, name matches the stem, its image link follows the renamed file,
  // the explainer link is unchanged (reused), and its link to the other incoming note follows it
  const kept = fs.readFileSync(path.join(receiver.wikiDir, 'topics/redis/redis-lock-2.md'), 'utf-8');
  assert.match(kept, /^---\nname: redis-lock-2\n/);
  assert.ok(kept.includes('![架构图](../../assets/redis-lock/arch-2.png)'));
  assert.ok(kept.includes('![左：锁过期；右：续期](../../assets/redis-lock/explainer.html#renew)'));
  assert.ok(kept.includes('基础见 [[lock-basics-2]]，另见 [[nowhere-note]]'));
  assert.ok(kept.includes('![只是示例](../../assets/redis-lock/in-code.png)'), 'code blocks are left alone');
  assert.deepEqual(fs.readFileSync(path.join(receiver.wikiDir, 'assets/redis-lock/arch-2.png')), PNG);
  assert.match(
    fs.readFileSync(path.join(receiver.wikiDir, 'topics/redis/lock-basics-2.md'), 'utf-8'),
    /^---\nname: lock-basics-2\n/,
  );
  assert.equal(receiver.getSlugMap()['lock-basics'], 'topics/other/lock-basics.md');
  assert.match(indexAfter, /- \[\[redis-lock-2\]\] — Redis 分布式锁（来自 Alice，/);
  assert.match(indexAfter, /- \[\[lock-basics-2\]\] — 锁的基础（来自 Alice，/);
});

test('an explainer whose name is taken keeps an explainer name', async () => {
  const receiver = await newWiki();
  put(receiver, 'assets/x/explainer.html', '<p>mine</p>');
  await receiver.git.commitAll('mine');
  const pack = share.validatePack(handPack({
    notes: [{ path: 'topics/x.md', content: '![a](../assets/x/explainer.html#one)\n' }],
    assets: [{ path: 'assets/x/explainer.html', data: Buffer.from(EXPLAINER).toString('base64') }],
  }));
  await share.savePack(receiver, pack);
  const note = fs.readFileSync(path.join(receiver.wikiDir, 'topics/x.md'), 'utf-8');
  assert.ok(note.includes('![a](../assets/x/explainer-2.explainer.html#one)'));
  assert.equal(fs.readFileSync(path.join(receiver.wikiDir, 'assets/x/explainer.html'), 'utf-8'), '<p>mine</p>');
});

test('links are never followed out of the wiki, on either side', async () => {
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'secret.png'), 'not for sharing');

  // Sender: a note referencing a link that points out of the wiki does not carry its target
  const sender = await senderWiki();
  fs.symlinkSync(path.join(outside, 'secret.png'), path.join(sender.wikiDir, 'assets/redis-lock/leak.png'));
  put(sender, 'topics/leaky.md', '# Leaky\n\n![x](../assets/redis-lock/leak.png)\n');
  const { pack, plan } = share.buildExport(sender, { note: 'leaky' });
  assert.deepEqual(pack.assets, []);
  assert.deepEqual(plan.missingAssets.map((m) => m.ref), ['../assets/redis-lock/leak.png']);

  // Receiver: an assets folder that is a link to elsewhere is not written through
  const receiver = await newWiki();
  fs.mkdirSync(path.join(outside, 'target'), { recursive: true });
  fs.symlinkSync(path.join(outside, 'target'), path.join(receiver.wikiDir, 'assets', 'a'));
  const code = await codeOfAsync(share.savePack(receiver, share.validatePack(handPack())));
  assert.equal(code, 'invalid_pack_path');
  assert.deepEqual(fs.readdirSync(path.join(outside, 'target')), []);
  assert.equal(fs.existsSync(path.join(receiver.wikiDir, 'topics/a.md')), false);
});

test('the commit holds only the paths the import wrote', async () => {
  const receiver = await newWiki();
  put(receiver, 'topics/draft.md', '# 未提交的草稿\n'); // someone else's work in progress
  put(receiver, 'topics/tracked.md', '# v1\n');
  await receiver.git.commitPaths(['topics/tracked.md'], 'tracked');
  put(receiver, 'topics/tracked.md', '# v2 (uncommitted)\n');
  git(receiver, 'add', 'topics/tracked.md'); // even when staged

  const pack = share.validatePack(handPack());
  const result = await share.savePack(receiver, pack);
  assert.equal(result.committed, true);
  const files = git(receiver, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort();
  assert.deepEqual(files, ['_index.md', 'assets/a/x.png', 'topics/a.md']);
  const status = git(receiver, 'status', '--porcelain');
  assert.match(status, /topics\/draft\.md/);
  assert.match(status, /topics\/tracked\.md/);
});

test('_index.md gets a targeted edit under 收到的分享', () => {
  const index = '# 地图\n\n## 工作流\n- [[a]] — A\n\n## 收到的分享\n\n- [[old]] — 旧的\n\n## 其他\n- [[b]] — B\n';
  const next = addIndexLines(index, share.SHARED_INDEX_HEADING, ['- [[new]] — 新的']);
  assert.equal(next, '# 地图\n\n## 工作流\n- [[a]] — A\n\n## 收到的分享\n\n- [[old]] — 旧的\n- [[new]] — 新的\n\n## 其他\n- [[b]] — B\n');
  assert.equal(addIndexLines(next, share.SHARED_INDEX_HEADING, ['- [[new]] — 新的']), next);
  assert.equal(addIndexLines('# 地图\n', share.SHARED_INDEX_HEADING, ['- x']), '# 地图\n\n## 收到的分享\n\n- x\n');
  assert.equal(addIndexLines('# 地图', share.SHARED_INDEX_HEADING, ['- x']), '# 地图\n\n## 收到的分享\n\n- x\n');
  assert.equal(addIndexLines('## 收到的分享\n', share.SHARED_INDEX_HEADING, ['- x']), '## 收到的分享\n\n- x\n');
});

test('the organizer cannot merge a shared note or drop its provenance', async () => {
  const dream = await import('../src/server/dreamService.ts');
  const receiver = await newWiki();
  await share.savePack(receiver, share.validatePack(handPack({ notes: [{ path: 'topics/theirs.md', content: '# Theirs\n' }], assets: [] })));
  put(receiver, 'topics/mine.md', '# Mine\n');
  await receiver.git.commitAll('mine');
  const theirs = fs.readFileSync(path.join(receiver.wikiDir, 'topics/theirs.md'), 'utf-8');

  const merge = dream.applyDreamProposal(receiver, {
    merges: [{ keepPath: 'topics/mine.md', mergePaths: ['topics/theirs.md'], mergedContent: '# Mine\n\nTheirs\n', reason: '' }],
    updates: [],
  });
  await assert.rejects(merge, /收到的分享/);
  const update = dream.applyDreamProposal(receiver, {
    merges: [],
    updates: [{ path: 'topics/theirs.md', updatedContent: '---\nname: theirs\n---\n\n# Theirs\n', reason: '' }],
  });
  await assert.rejects(update, /收到的分享/);
  assert.equal(fs.readFileSync(path.join(receiver.wikiDir, 'topics/theirs.md'), 'utf-8'), theirs);
});

test('HTTP: import stages and previews, staged assets carry the asset CSP, the origin check covers every new route', async () => {
  const { createServer } = await import('../src/server/index.ts');
  const sender = await senderWiki();
  const { text } = share.buildExport(sender, { note: 'redis-lock', from: 'Alice' });
  const inbox = path.join(root, 'inbox-http');
  const wikiDir = path.join(root, 'wiki-http');
  const { server } = await createServer({ wikiDir, port: 0, inboxDir: inbox });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (url: string, body: string, headers: Record<string, string> = {}) =>
    fetch(`${base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
  try {
    const res = await post('/api/share/import', text);
    assert.equal(res.status, 200);
    const summary = (await res.json()) as PackSummary;
    assert.match(summary.id!, /^[a-f0-9]{24}$/);
    assert.equal(summary.notes[0].path, 'topics/redis/redis-lock.md');
    assert.equal(fs.existsSync(path.join(wikiDir, 'topics/redis')), false);

    const img = await fetch(`${base}/inbox-assets/${summary.id}/assets/redis-lock/arch.png`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-security-policy'), ASSET_CSP);
    assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG);
    const explainer = await fetch(`${base}/inbox-assets/${summary.id}/assets/redis-lock/explainer.html`);
    assert.equal(explainer.headers.get('content-security-policy'), EXPLAINER_CSP);
    assert.equal((await fetch(`${base}/inbox-assets/${summary.id}/pack.mdpack`)).status, 404);
    assert.equal((await fetch(`${base}/inbox-assets/${summary.id}/../${summary.id}/pack.mdpack`)).status, 404);
    assert.equal((await fetch(`${base}/inbox-assets/not-an-id/x.png`)).status, 404);

    // A cross-site page can neither import, save, discard nor build packs
    const evil = { Origin: 'https://evil.example' };
    assert.equal((await post('/api/share/import', text, evil)).status, 403);
    assert.equal((await post(`/api/share/inbox/${summary.id}/save`, '{}', evil)).status, 403);
    assert.equal((await fetch(`${base}/api/share/inbox/${summary.id}`, { method: 'DELETE', headers: evil })).status, 403);
    assert.equal((await post('/api/share/plan', JSON.stringify({ path: 'topics/cards/one-card-one-idea.md' }), evil)).status, 403);
    assert.equal((await post('/api/share/export', JSON.stringify({ path: 'topics/cards/one-card-one-idea.md' }), evil)).status, 403);
    // fetch() cannot forge Host; a DNS-rebinding page would send its own name there
    const rebindStatus = await new Promise<number>((resolve, reject) => {
      const req = http.get(
        `${base}/inbox-assets/${summary.id}/assets/redis-lock/arch.png`,
        { headers: { Host: 'evil.example' } },
        (r) => {
          r.resume();
          resolve(r.statusCode ?? 0);
        },
      );
      req.on('error', reject);
    });
    assert.equal(rebindStatus, 403);

    // Bodies above the general 25 MB limit reach the pack checks; above the pack limit they are refused
    const padded = JSON.stringify({ format: 'nope', pad: 'a'.repeat(26 * 1024 * 1024) });
    const big = await post('/api/share/import', padded);
    assert.equal(big.status, 400);
    assert.equal(((await big.json()) as { code: string }).code, 'invalid_pack');
    const huge = await post('/api/share/import', JSON.stringify({ pad: 'a'.repeat(PACK_LIMITS.maxPackBytes) }));
    assert.equal(huge.status, 413);
    const notJson = await post('/api/share/import', '{oops');
    assert.equal(notJson.status, 400);
    assert.equal(((await notJson.json()) as { code: string }).code, 'invalid_pack');

    // Declining removes the staged copy
    const discard = await fetch(`${base}/api/share/inbox/${summary.id}`, { method: 'DELETE' });
    assert.equal(discard.status, 200);
    assert.equal(fs.existsSync(path.join(inbox, summary.id!)), false);
    assert.equal((await fetch(`${base}/inbox-assets/${summary.id}/assets/redis-lock/arch.png`)).status, 404);

    // Saving from the holding folder writes the wiki and removes the staged copy
    const again = (await (await post('/api/share/import', text)).json()) as PackSummary;
    const saved = await post(`/api/share/inbox/${again.id}/save`, JSON.stringify({ keepBoth: false }));
    assert.equal(saved.status, 200);
    assert.ok(fs.existsSync(path.join(wikiDir, 'topics/redis/redis-lock.md')));
    assert.equal(fs.existsSync(path.join(inbox, again.id!)), false);

    // Export over HTTP remembers the signature in MDTool's config (never in the wiki)
    const exp = await post('/api/share/export', JSON.stringify({ path: 'topics/cards/one-card-one-idea.md', from: 'Carol' }));
    assert.equal(exp.status, 200);
    assert.match(exp.headers.get('content-disposition') || '', /one-card-one-idea\.mdpack/);
    const config = JSON.parse(fs.readFileSync(path.join(process.env.MDTOOL_HOME!, 'config.json'), 'utf-8'));
    assert.equal(config.shareSignature, 'Carol');
    assert.equal(config.wikiDir, undefined);
  } finally {
    await new Promise<void>((resolve) => (server as http.Server).close(() => resolve()));
  }
});

test('CLI: import shows the summary and saves nothing without --save', () => {
  const tsx = path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const cli = path.join(process.cwd(), 'src', 'cli', 'index.ts');
  const packFile = path.join(root, 'cli.mdpack');
  fs.writeFileSync(packFile, JSON.stringify(handPack({ from: 'Dora' })));
  const wikiDir = path.join(root, 'wiki-cli');
  const receiver = new WikiService(wikiDir);
  return receiver.ensureInitialized(false).then(() => {
    const env = { ...process.env, MDTOOL_WIKI_DIR: wikiDir };
    const run = (...args: string[]) => execFileSync(process.execPath, [tsx, cli, ...args], { env, encoding: 'utf-8' });
    const out = run('import', packFile);
    assert.match(out, /署名:\s+Dora/);
    assert.match(out, /topics\/a\.md/);
    assert.match(out, /未保存任何内容/);
    assert.equal(fs.existsSync(path.join(wikiDir, 'topics/a.md')), false);
    const saved = run('import', packFile, '--save');
    assert.match(saved, /已保存到知识库/);
    assert.ok(fs.existsSync(path.join(wikiDir, 'topics/a.md')));
  });
});

test('installing the skill fills in an absolute command for the CLI', async () => {
  const { installWikiSkill, resolveCliCommand } = await import('../src/server/skillService.ts');
  const destFile = path.join(root, 'skill-home', 'agent', 'skills', 'wiki', 'SKILL.md');
  installWikiSkill('/tmp/some-wiki', false, [
    { label: 'test agent', destFile, alwaysInstall: true, detectDir: root },
  ]);
  const skill = fs.readFileSync(destFile, 'utf-8');
  assert.doesNotMatch(skill, /\{\{[A-Z_]+\}\}/);
  const command = resolveCliCommand();
  assert.ok(skill.includes(`${command} share <note path or slug>`));
  assert.ok(skill.includes(`${command} import <file> --save`));
  const parts = [...command.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(parts.length >= 2);
  for (const p of parts) {
    assert.ok(path.isAbsolute(p), p);
    assert.ok(fs.existsSync(p), p);
  }
  assert.ok(parts.some((p) => /cli[\\/]index\.(js|ts)$/.test(p)));
});

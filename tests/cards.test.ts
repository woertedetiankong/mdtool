import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, test } from 'node:test';
import {
  FILM_BRIEF,
  cardSlug,
  composeCard,
  firstSentence,
  isCardNote,
  parseCard,
  readingLength,
} from '../src/shared/card.ts';
import { parseFrontmatter, setFrontmatter } from '../src/shared/frontmatter.ts';
import { MAX_UPLOAD_BYTES, posterPathFor } from '../src/shared/media.ts';
import type { TreeNode, WikiService as WikiServiceType } from '../src/server/wikiService.ts';

/**
 * Cards: one claim, one film or picture, a few sentences, and a back. The wikis used here, and
 * MDTool's own config folder, live in a temporary directory.
 */
let root: string;
let WikiService: typeof import('../src/server/wikiService.ts').WikiService;
const savedEnv = { ...process.env };
const REPO = path.resolve(import.meta.dirname, '..');
const STARTER = path.join(REPO, 'starter');

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdtool-cards-'));
  Object.assign(process.env, {
    HOME: root,
    USERPROFILE: root,
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@local',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@local',
    GIT_CONFIG_GLOBAL: path.join(root, 'no-such-gitconfig'),
  });
  ({ WikiService } = await import('../src/server/wikiService.ts'));
});

after(() => {
  process.env = savedEnv;
  fs.rmSync(root, { recursive: true, force: true });
});

let wikiCount = 0;
async function newWiki(seedDemo = false): Promise<WikiServiceType> {
  const wiki = new WikiService(path.join(root, `wiki-${++wikiCount}`));
  await wiki.ensureInitialized(seedDemo);
  return wiki;
}
function put(wiki: WikiServiceType, rel: string, data: string | Buffer): void {
  const full = path.join(wiki.wikiDir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, data);
}
const has = (wiki: WikiServiceType, rel: string) => fs.existsSync(path.join(wiki.wikiDir, rel));
const read = (wiki: WikiServiceType, rel: string) => fs.readFileSync(path.join(wiki.wikiDir, rel), 'utf-8');
const git = (wiki: WikiServiceType, ...args: string[]) =>
  execFileSync('git', ['-C', wiki.wikiDir, ...args], { encoding: 'utf-8' });
function notesOf(wiki: WikiServiceType): Map<string, TreeNode> {
  const out = new Map<string, TreeNode>();
  const walk = (nodes: TreeNode[]) => {
    for (const n of nodes) {
      if (n.type === 'file') out.set(n.path, n);
      if (n.children) walk(n.children);
    }
  };
  walk(wiki.getTree());
  return out;
}

const COVER = fs.readFileSync(path.join(STARTER, 'assets/set-a-timeout/film.jpg'));
const FILM = Buffer.from('not really a film');
const CARD = `---
name: turn-it-off
description: 先关掉再打开
tags: [card, 后端]
owner: somebody
updated: 2026-12-01
set: 修东西
order: 2
by: Some One
link: https://example.com/thread
---

# 先关掉，再打开

![一个开关被按下，灯灭了又亮](../../assets/turn-it-off/film.mp4)

大多数时候这就够了。

\`\`\`sh
---
![不是画面](../../assets/no.png)
\`\`\`

---

**怎么看出做对了**：灯亮了。

---

第二条线还在背面。
`;

test('a card file comes apart into claim, film, front and back', () => {
  const card = parseCard(CARD);
  assert.equal(card.claim, '先关掉，再打开');
  assert.deepEqual(card.media, { src: '../../assets/turn-it-off/film.mp4', alt: '一个开关被按下，灯灭了又亮' });
  // A rule or a picture shown as code belongs to the text
  assert.equal(card.front, '大多数时候这就够了。\n\n```sh\n---\n![不是画面](../../assets/no.png)\n```');
  // Only the first rule turns the card over
  assert.equal(card.back, '**怎么看出做对了**：灯亮了。\n\n---\n\n第二条线还在背面。');

  assert.deepEqual(parseCard('# 只有标题\n'), { claim: '只有标题', front: '', back: '' });
  assert.equal(parseCard('# 标题\n\n![动画](../../assets/x/explainer.html)\n').media, undefined, 'a page is not a picture');
  assert.equal(parseCard('# 标题\r\n\r\n正面\r\n\r\n---\r\n\r\n背面\r\n').back, '背面');
});

test('putting a card back together changes nothing but what was edited', () => {
  assert.equal(composeCard(parseCard(CARD), {}, CARD), CARD);

  const edited = composeCard({ ...parseCard(CARD), claim: '重启一下' }, { order: 3, by: undefined }, CARD);
  assert.equal(parseCard(edited).claim, '重启一下');
  assert.match(edited, /^owner: somebody$/m, 'fields MDTool does not know stay');
  assert.match(edited, /^order: 3$/m);
  assert.doesNotMatch(edited, /^by:/m);

  const fresh = composeCard(
    { claim: '新的\n一张', media: { src: '../../assets/a b/c.png', alt: 'x [y]' }, front: '正面。', back: '' },
    { name: 'new', tags: ['card', 'a, b'], link: 'https://example.com/?a=1&b=2', set: 'yes' },
  );
  assert.equal(parseCard(fresh).claim, '新的 一张');
  assert.equal(parseCard(fresh).media?.src, '../../assets/a b/c.png');
  assert.equal(parseCard(fresh).back, '');
  const { frontmatter } = parseFrontmatter(fresh);
  assert.deepEqual(frontmatter.tags, ['card', 'a  b']);
  assert.equal(frontmatter.link, 'https://example.com/?a=1&b=2');
  assert.equal(frontmatter.set, 'yes');
  assert.match(fresh, /^set: "yes"$/m, 'quoted, so that a YAML parser reads text too');
});

test('setting a frontmatter key leaves every other line alone', () => {
  const note = '---\nname: a\n# a comment\ntags:\n  - one\n  - two\ndescription: >\n  folded\n  text\n---\n\n# A\n';
  assert.equal(setFrontmatter(note, { name: 'b' }), note.replace('name: a', 'name: b'));
  assert.equal(
    setFrontmatter(note, { tags: ['three'] }),
    '---\nname: a\n# a comment\ntags: [three]\ndescription: >\n  folded\n  text\n---\n\n# A\n',
  );
  assert.equal(setFrontmatter('# 没有属性\n', { name: 'x' }), '---\nname: x\n---\n\n# 没有属性\n');
});

test('a frontmatter key that already says the same keeps the way it was written', () => {
  const note = '---\ndescription: 先定好最多等多久，不然会占满\ntags:\n  - card\n  - 后端\nlink: https://example.com/a\norder: 2\n---\n\n# 标题\n';
  const same = { description: '先定好最多等多久，不然会占满', tags: ['card', '后端'], link: 'https://example.com/a', order: 2 };
  assert.equal(setFrontmatter(note, same), note);
  assert.equal(setFrontmatter(note, { ...same, order: 3 }), note.replace('order: 2', 'order: 3'));
});

test('small helpers: which notes are cards, names, first sentence, length', () => {
  assert.ok(isCardNote('topics/cards/x.md'));
  assert.ok(isCardNote('topics/backend/x.md', ['Card']));
  assert.ok(!isCardNote('topics/backend/x.md', ['cards']));
  assert.equal(cardSlug('调用别的服务，先定好最多等多久'), '调用别的服务-先定好最多等多久');
  assert.equal(cardSlug('???'), 'card');
  assert.ok(cardSlug('word '.repeat(40)).length <= 48);
  assert.equal(firstSentence('**先**看[这里](https://x.y/z)。再看别处。'), '先看这里。');
  assert.equal(readingLength('ab 中文'), 7);
});

test('the tree says what a card shows: its film, the cover beside it, and the shape of the picture', async () => {
  const wiki = await newWiki();
  put(wiki, 'topics/cards/turn-it-off.md', CARD);
  put(wiki, 'assets/turn-it-off/film.mp4', FILM);
  put(wiki, 'assets/turn-it-off/film.jpg', COVER);
  put(wiki, 'topics/plain.md', '# 长笔记\n\n正文\n');
  put(wiki, 'topics/cards/no-film-yet.md', '# 还没有画面\n\n![以后补](../../assets/later/film.mp4)\n\n正面。\n');
  const notes = notesOf(wiki);
  const card = notes.get('topics/cards/turn-it-off.md')!;
  const { version, ...media } = card.card!.media!;
  assert.ok(version);
  assert.deepEqual(media, {
    path: 'assets/turn-it-off/film.mp4',
    kind: 'video',
    alt: '一个开关被按下，灯灭了又亮',
    poster: 'assets/turn-it-off/film.jpg',
    ratio: 1.778,
  });
  assert.equal(card.cover, 'assets/turn-it-off/film.jpg');
  assert.equal(card.card?.set, '修东西');
  assert.equal(card.card?.order, 2);
  assert.equal(card.card?.link, 'https://example.com/thread');
  assert.equal(notes.get('topics/plain.md')?.card, undefined);
  const bare = notes.get('topics/cards/no-film-yet.md')!.card!;
  assert.equal(bare.media, undefined);
  assert.equal(bare.missing, '../../assets/later/film.mp4');
  assert.deepEqual(wiki.getStats().totalCards, 2);
  assert.deepEqual(wiki.cardsInSet('修东西'), ['topics/cards/turn-it-off.md']);
});

test('search: a card about a word is not buried under a long note that only repeats it', async () => {
  const wiki = await newWiki();
  put(wiki, 'topics/long.md', `---\nname: long\n---\n\n# 一篇长文\n\n${'这里又提到了重试。\n\n'.repeat(60)}`);
  put(wiki, 'topics/cards/retry.md', '---\nname: retry\ntags: [card]\n---\n\n# 失败了再重试一次\n\n只在一层做。\n');
  assert.deepEqual(wiki.search('重试').map((r) => r.path), ['topics/cards/retry.md', 'topics/long.md']);
});

test('a received card cannot make the browser call another server, and its link must be a web page', async () => {
  const wiki = await newWiki();
  const remote = '# 远处的图\n\n![x](https://tracker.example/pixel.png)\n';
  put(wiki, 'topics/cards/mine.md', remote);
  put(wiki, 'topics/cards/theirs.md', `---\norigin: shared\nlink: javascript:alert(1)\n---\n\n${remote}`);
  const notes = notesOf(wiki);
  assert.equal(notes.get('topics/cards/mine.md')?.card?.media?.path, 'https://tracker.example/pixel.png');
  const theirs = notes.get('topics/cards/theirs.md')?.card;
  assert.equal(theirs?.media, undefined);
  assert.equal(theirs?.missing, 'https://tracker.example/pixel.png');
  assert.equal(theirs?.link, undefined);
  assert.equal(theirs?.sharedFrom, '未署名');
});

test('uploads: films and pictures only, a cover goes beside its film, and nothing half-written stays', async () => {
  const wiki = await newWiki();
  const code = (p: Promise<unknown>) => p.then(() => 'saved', (err: { code?: string }) => err.code);
  const film = await wiki.saveUpload('关机', '屏幕 录制.MOV', Readable.from([FILM]));
  assert.match(film.assetRelPath, /^assets\/关机\/屏幕-录制-[a-z0-9]+\.mov$/);
  assert.deepEqual(fs.readFileSync(path.join(wiki.wikiDir, film.assetRelPath)), FILM);

  const cover = await wiki.saveUpload('', '', Readable.from([COVER]), { coverOf: film.assetRelPath });
  assert.equal(cover.assetRelPath, posterPathFor(film.assetRelPath));

  assert.equal(await code(wiki.saveUpload('x', 'page.html', Readable.from(['<h1>']))), 'invalid_asset_type');
  assert.equal(await code(wiki.saveUpload('x', 'a.mp4', Readable.from([]))), 'empty_asset');
  assert.equal(await code(wiki.saveUpload('', '', Readable.from(['x']), { coverOf: 'topics/a.md' })), 'invalid_asset_path');
  await assert.rejects(wiki.saveUpload('', '', Readable.from(['x']), { coverOf: '../../x.mp4' }));
  const chunk = Buffer.alloc(4 * 1024 * 1024);
  const tooMuch = Array.from({ length: MAX_UPLOAD_BYTES / chunk.length + 1 }, () => chunk);
  assert.equal(await code(wiki.saveUpload('x', 'big.mp4', Readable.from(tooMuch))), 'asset_too_large');
  assert.deepEqual(fs.readdirSync(path.join(wiki.wikiDir, 'assets/x')), []);
});

test('HTTP: a film is sent as the raw file; a refusal comes back as a readable error', async () => {
  const { createServer } = await import('../src/server/index.ts');
  const wikiDir = path.join(root, 'http-wiki');
  const { server } = await createServer({ wikiDir, port: 0, inboxDir: path.join(root, 'inbox') });
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const send = (query: string, body: Buffer) =>
      fetch(`${base}/api/assets/file?${query}`, { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream' } });
    const big = Buffer.alloc(30 * 1024 * 1024, 7); // past the limit JSON bodies have
    const saved = (await (await send('topic=t&name=film.mp4', big)).json()) as { assetRelPath: string; url: string };
    assert.equal(fs.statSync(path.join(wikiDir, saved.assetRelPath)).size, big.length);

    const range = await fetch(base + saved.url, { headers: { Range: 'bytes=0-9' } });
    assert.equal(range.status, 206, 'a film can be sought');
    assert.match(range.headers.get('content-type') ?? '', /^video\/mp4/);

    const refused = await send('topic=t&name=page.html', Buffer.from('<h1>'));
    assert.equal(refused.status, 400);
    assert.equal(((await refused.json()) as { code: string }).code, 'invalid_asset_type');

    const again = (await (await fetch(`${base}/api/cards/starter`, { method: 'POST' })).json()) as { added: unknown[]; stats: { totalCards: number } };
    assert.deepEqual(again.added, [], 'a new wiki already has them');
    assert.equal(again.stats.totalCards, 6);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('a new wiki opens with the example cards; adding them later replaces nothing', async () => {
  const wiki = await newWiki(true);
  const cards = [...notesOf(wiki).values()].filter((n) => n.card);
  assert.equal(cards.length, 6);
  for (const { card, path: rel, title } of cards) {
    assert.equal(card?.media?.kind, 'video', rel);
    assert.ok(card?.media?.poster && card.media.ratio, rel);
    assert.ok(card?.front && card.back, rel);
    assert.ok(title && !title.includes('-'), `${rel} has a sentence for a title`);
  }
  const set = cards.filter((n) => n.card?.set).sort((a, b) => a.card!.order! - b.card!.order!);
  assert.deepEqual(set.map((n) => n.card!.order), [1, 2, 3, 4, 5]);
  assert.equal(new Set(set.map((n) => n.card!.set)).size, 1);
  const listed = [...read(wiki, '_index.md').split('## 卡片')[1].matchAll(/^- \[\[([^\]]+)\]\]/gm)].map((m) => m[1]);
  assert.deepEqual(listed, [...set.map((n) => n.slug), 'one-card-one-idea'], 'the newest card stands last');
  assert.equal(git(wiki, 'status', '--porcelain').trim(), '');

  const mine = await newWiki();
  put(mine, 'topics/notes/set-a-timeout.md', '# 我自己的\n');
  put(mine, 'assets/retry-in-one-layer/film.jpg', 'my own picture');
  const added = await mine.addStarterCards();
  assert.equal(added.length, 5);
  assert.ok(!has(mine, 'topics/cards/set-a-timeout.md'), 'the name is taken');
  assert.ok(!has(mine, 'assets/set-a-timeout'));
  assert.equal(read(mine, 'assets/retry-in-one-layer/film.jpg'), 'my own picture');
  assert.deepEqual(await mine.addStarterCards(), []);
});

test('sharing a card takes its film, the cover, and its place in the set along', async () => {
  const share = await import('../src/server/shareService.ts');
  const sender = await newWiki();
  put(sender, 'topics/cards/turn-it-off.md', CARD);
  put(sender, 'topics/cards/and-on.md', '---\nset: 修东西\norder: 1\n---\n\n# 开着\n');
  put(sender, 'assets/turn-it-off/film.mp4', FILM);
  put(sender, 'assets/turn-it-off/film.jpg', COVER);
  put(sender, 'assets/turn-it-off/film.js', 'film({})');

  const { plan, text } = share.buildExport(sender, { note: 'turn-it-off' }, '');
  assert.deepEqual(plan.assets.map((a) => a.path), ['assets/turn-it-off/film.mp4', 'assets/turn-it-off/film.jpg']);
  assert.deepEqual(plan.linkedNotes.map((l) => [l.path, l.included]), [['topics/cards/and-on.md', false]]);
  const both = share.buildExport(sender, { note: 'turn-it-off', with: ['and-on'] }, '');
  assert.equal(both.plan.notes.length, 2);

  // The receiver has another film under that name: film and cover move together
  const receiver = await newWiki();
  put(receiver, 'assets/turn-it-off/film.jpg', 'another cover');
  const pack = share.validatePack(JSON.parse(text));
  await share.savePack(receiver, pack);
  assert.equal(read(receiver, 'assets/turn-it-off/film.jpg'), 'another cover');
  const saved = notesOf(receiver).get('topics/cards/turn-it-off.md')!.card!;
  assert.equal(saved.media?.path, 'assets/turn-it-off/film-2.mp4');
  assert.equal(saved.media?.poster, 'assets/turn-it-off/film-2.jpg');
  assert.deepEqual([saved.set, saved.order, saved.by, saved.link], ['修东西', 2, 'Some One', 'https://example.com/thread']);
  assert.ok(saved.sharedFrom);

  // A cover is let in only beside the film a note shows
  const file = JSON.parse(text) as { notes: Array<{ content: string }> };
  file.notes[0].content = '# 没有短片了\n';
  assert.throws(() => share.validatePack(file), { code: 'unreferenced_asset' });
});

test('the organizer cannot fold a card into a long note or lose its film', async () => {
  const dream = await import('../src/server/dreamService.ts');
  const wiki = await newWiki();
  put(wiki, 'topics/cards/turn-it-off.md', CARD);
  put(wiki, 'topics/cards/same-thing.md', '# 关了再开\n\n一样的事。\n');
  put(wiki, 'topics/long.md', '# 长笔记\n');
  await wiki.git.commitAll('notes');
  const merge = (keepPath: string, mergePaths: string[], mergedContent: string) =>
    dream.applyDreamProposal(wiki, { merges: [{ keepPath, mergePaths, mergedContent, reason: '' }], updates: [] });
  const update = (updatedContent: string) =>
    dream.applyDreamProposal(wiki, { merges: [], updates: [{ path: 'topics/cards/turn-it-off.md', updatedContent, reason: '' }] });

  await assert.rejects(merge('topics/long.md', ['topics/cards/turn-it-off.md'], '# 长笔记\n\n都在这里\n'), /不能和长笔记合并/);
  await assert.rejects(merge('topics/cards/turn-it-off.md', ['topics/long.md'], CARD), /不能和长笔记合并/);
  await assert.rejects(update(CARD.replace(/^!\[.*$/m, '')), /画面/);
  await assert.rejects(update(CARD.replace('order: 2\n', '')), /order/);
  assert.equal(read(wiki, 'topics/cards/turn-it-off.md'), CARD);

  await update(CARD.replace('灯亮了。', '灯亮了，风扇也转了。'));
  await merge('topics/cards/turn-it-off.md', ['topics/cards/same-thing.md'], CARD);
  assert.ok(!has(wiki, 'topics/cards/same-thing.md'), 'two cards that say the same thing may become one');
});

test('the reminder to organize counts what was written, not the example cards or a film added to a card', async () => {
  const dream = await import('../src/server/dreamService.ts');
  const wiki = await newWiki(true);
  const fresh = await dream.getDreamStatus(wiki);
  assert.equal(wiki.getStats().totalCards, 6);
  assert.equal(wiki.getStats().written, 0);
  assert.equal(fresh.shouldRemind, false);

  put(wiki, 'topics/cards/turn-it-off.md', CARD);
  await wiki.git.commitAll('wiki: 坏了先关掉再打开');
  put(wiki, 'assets/turn-it-off/film.js', '// …');
  await wiki.git.commitAll('wiki: film for turn-it-off');
  assert.equal((await dream.getDreamStatus(wiki)).commitsSinceDream, fresh.commitsSinceDream + 1);
  assert.deepEqual([wiki.getStats().written, wiki.getStats().totalNotes], [1, 0]);
});

test('a long note counts as split once a card names it as its origin, not when one mentions it', async () => {
  const { splitSlugs } = await import('../src/web/utils/cards.ts');
  const from = (back: string) => [...splitSlugs([{ card: { front: '', back } }] as Parameters<typeof splitSlugs>[0])];
  assert.deepEqual(from('命令：`x`\n\n出处：[[agent-teams]]，第 2 节'), ['agent-teams']);
  assert.deepEqual(from('- **出处**：[[超时|五个词]]、[[retry]]'), ['超时', 'retry']);
  assert.deepEqual(from('Source: [[evals]]'), ['evals']);
  assert.deepEqual(from('相关：[[agent-teams]]\n\n出处：https://example.com'), []);
  assert.deepEqual(from('From there, go on to [[evals]].'), []);
});

test('every place that asks for a film uses the same brief', () => {
  const flat = (rel: string) => fs.readFileSync(path.join(REPO, rel), 'utf-8').replace(/\s+/g, ' ');
  for (const rel of ['skills/wiki/SKILL.md', 'skills/wiki/film-stage.html', 'starter/topics/cards/one-card-one-idea.md', 'README.md']) {
    assert.ok(flat(rel).includes(FILM_BRIEF), rel);
  }
});

test('mdtool film: a script becomes a film with its cover beside it, and nothing else', async (t) => {
  const { canFilm, makeFilm, makeStill } = await import('../src/server/filmService.ts');
  if (!canFilm()) return t.skip('needs Chrome and ffmpeg');
  const dir = path.join(root, 'film');
  fs.mkdirSync(dir);
  // Every camera has to take the script, also when its names are ones the browser and the stage use
  fs.writeFileSync(
    path.join(dir, 'film.js'),
    `const top = 540, rows = 80, stage = (x) => dot(x, top, rows);
film({ ink: 'pine', scenes: [{
  say: [{ text: '一句话。', s: 0.6 }, { text: '又一句。', s: 0.6 }],
  draw({ during }) { return stage(400 + 1000 * during([0, 1])) },
}] })`,
  );
  const report = await makeFilm(path.join(dir, 'film.js'), path.join(dir, 'film.mp4'));
  assert.equal(report.ink, 'pine');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['film.jpg', 'film.js', 'film.mp4']);
  assert.equal(fs.readFileSync(path.join(dir, 'film.mp4')).toString('latin1', 4, 8), 'ftyp');

  const broken = (script: string) => {
    fs.writeFileSync(path.join(dir, 'broken.js'), script);
    return makeStill(path.join(dir, 'broken.js'), path.join(dir, 'broken.png'));
  };
  await assert.rejects(broken("film({ ink: 'pine', scenes: [{ say: '一句话。',\n draw() { return nope() } }] })"), /nope is not defined \(line 2 of the script\)/);
  await assert.rejects(broken("const a = 1;\n\nconst b = = 2;"), /SyntaxError.*\(line 3 of the script\)/);
  await assert.rejects(broken('const a = 1;'), /never calls film/);
  assert.ok(!fs.existsSync(path.join(dir, 'broken.png')));
});

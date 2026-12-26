import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isExplainerPath } from '../shared/explainer.js';
import { FRONTMATTER_RE, localDateString, parseFrontmatter, yamlScalar } from '../shared/frontmatter.js';
import {
  PACK_FORMAT,
  PACK_LIMITS,
  PACK_VERSION,
  UNSIGNED,
  cleanSignature,
  formatBytes,
  type ExportPlan,
  type IncomingAssetStatus,
  type NotePackFile,
  type PackSaveResult,
  type PackSummary,
} from '../shared/notePack.js';
import { ASSET_EXTENSIONS, isVideoPath, posterPathFor } from '../shared/media.js';
import { INBOX_DIR } from './config.js';
import { addIndexLines, rewriteWikiLinks, wikiLinkRefs } from './wikiContent.js';
import { WikiError, type WikiService } from './wikiService.js';

/**
 * Note packs (see src/shared/notePack.ts): building one from a note, and taking one in.
 * The web server and the CLI both go through this file.
 *
 * A pack comes from another machine, so everything in it is checked here before any of it is
 * used: its shape and sizes, every path, every base64 payload. A received pack waits in a holding
 * folder outside the wiki (INBOX_DIR) until the receiver decides; saving only ever creates new
 * files (plus one line per note in _index.md) and commits just those paths.
 */

// ------------------------------------------------------------------------------------------
// Paths
// ------------------------------------------------------------------------------------------

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

function badPath(what: string, raw: unknown, why: string): WikiError {
  const shown = typeof raw === 'string' ? JSON.stringify(raw.slice(0, 120)) : typeof raw;
  return new WikiError(`${what}路径不合法（${why}）：${shown}`, 400, 'invalid_pack_path');
}

/**
 * A relative POSIX path as written in a pack: no traversal, no absolute or drive paths, no
 * backslashes, no percent-encoding, no control characters, no hidden or odd segments.
 */
function checkRelPath(raw: unknown, what: string): string {
  if (typeof raw !== 'string') throw badPath(what, raw, '不是字符串');
  if (!raw || raw.length > PACK_LIMITS.maxPathLength) throw badPath(what, raw, '长度');
  const p = raw.normalize('NFC');
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}]/u.test(p)) throw badPath(what, raw, '含控制字符、换行符或无效字符');
  // [ ] and ` also go: the paths end up inside [[…]] links and `code` in _index.md
  if (/[\\%:*?"<>|#[\]`]/.test(p)) throw badPath(what, raw, '含 \\ % : * ? " < > | # [ ] ` 等字符');
  if (p.startsWith('/') || p.startsWith('~')) throw badPath(what, raw, '不是相对路径');
  for (const seg of p.split('/')) {
    if (!seg || seg === '.' || seg === '..') throw badPath(what, raw, '含空段、. 或 ..');
    if (seg.startsWith('.')) throw badPath(what, raw, '含隐藏文件或目录');
    if (/[ .]$/.test(seg) || seg !== seg.trim()) throw badPath(what, raw, '段首尾有空格或点');
    if (WINDOWS_RESERVED.test(seg)) throw badPath(what, raw, '使用了系统保留名');
  }
  return p;
}

/**
 * A note path a pack may carry: `topics/<name>.md` or `topics/<folder>/<name>.md` (at most two
 * folder levels, as the /wiki skill lays notes out), never `_index.md`.
 */
export function checkNotePath(raw: unknown): string {
  const p = checkRelPath(raw, '笔记');
  const segs = p.split('/');
  const name = segs[segs.length - 1];
  if (segs[0] !== 'topics' || segs.length < 2 || segs.length > 3) {
    throw badPath('笔记', raw, '只能是 topics/ 下、最多一层子目录');
  }
  if (!/\.md$/i.test(name) || name.length <= 3) throw badPath('笔记', raw, '不是 .md 文件');
  if (name.toLowerCase() === '_index.md') throw badPath('笔记', raw, '不能是 _index.md');
  return p;
}

/** An asset path a pack may carry: a picture or film the upload route accepts, or an explainer, under assets/. */
export function checkAssetPath(raw: unknown): string {
  const p = checkRelPath(raw, '资源');
  const segs = p.split('/');
  if (segs[0] !== 'assets' || segs.length < 2 || segs.length > 5) {
    throw badPath('资源', raw, '只能在 assets/ 下');
  }
  const ext = path.posix.extname(p).toLowerCase();
  if (!ASSET_EXTENSIONS.has(ext) && !isExplainerPath(p)) {
    throw badPath('资源', raw, '类型不支持');
  }
  return p;
}

const pathKey = (p: string) => p.normalize('NFC').toLowerCase();

/** True when `full` is a regular file (not a link) whose folder really lies inside `root`. */
function isPlainFileInside(root: string, full: string): boolean {
  try {
    if (!fs.lstatSync(full).isFile()) return false;
    const realRoot = fs.realpathSync(root);
    const realDir = fs.realpathSync(path.dirname(full));
    return realDir === realRoot || realDir.startsWith(realRoot + path.sep);
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------------------------------
// References inside a note
// ------------------------------------------------------------------------------------------

/** Blank out fenced code blocks and inline code, keeping every offset, so examples are not references. */
function maskCode(text: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  let out = '';
  let fence: { ch: string; len: number } | null = null;
  for (const line of text.split(/(?<=\n)/)) {
    const open = line.match(/^[ \t]{0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (open && open[1][0] === fence.ch && open[1].length >= fence.len && /^[ \t]{0,3}[`~]+[ \t]*\r?\n?$/.test(line)) {
        fence = null;
      }
      out += blank(line);
      continue;
    }
    if (open) {
      fence = { ch: open[1][0], len: open[1].length };
      out += blank(line);
      continue;
    }
    out += line.replace(/`[^`\n]+`/g, blank);
  }
  return out;
}

interface AssetRef {
  /** Offsets of the URL in the note text (without angle brackets). */
  start: number;
  end: number;
  /** The wiki-relative path the URL points at (not yet validated). */
  target: string;
}

/** The wiki-relative path a link in `notePath` points at, or null for external / in-page / escaping links. */
function resolveRef(notePath: string, url: string): string | null {
  if (!url || url.startsWith('#') || url.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  let clean = url.split(/[?#]/)[0];
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // keep the text as written
  }
  clean = clean.replace(/\\/g, '/');
  let rel: string;
  if (clean.startsWith('/wiki-assets/')) rel = clean.slice('/wiki-assets/'.length);
  else if (clean.startsWith('/')) rel = clean.replace(/^\/+/, '');
  else rel = path.posix.join(path.posix.dirname(notePath), clean);
  rel = path.posix.normalize(rel);
  if (!rel || rel === '.' || rel === '..' || rel.startsWith('../') || path.posix.isAbsolute(rel)) return null;
  return rel;
}

/** Every link and image URL in a note (inline and reference-style), outside code. */
export function findAssetRefs(content: string, notePath: string): AssetRef[] {
  const masked = maskCode(content);
  const refs: AssetRef[] = [];
  const add = (matchIndex: number, matchText: string, urlGroup: string) => {
    let start = matchIndex + matchText.length - urlGroup.length;
    let end = matchIndex + matchText.length;
    if (urlGroup.startsWith('<') && urlGroup.endsWith('>')) {
      start += 1;
      end -= 1;
    }
    const target = resolveRef(notePath, content.slice(start, end).trim());
    if (target) refs.push({ start, end, target });
  };
  for (const m of masked.matchAll(/!?\[[^\]\n]*\]\(\s*(<[^>\n]*>|[^)\s]+)/g)) add(m.index!, m[0], m[1]);
  for (const m of masked.matchAll(/^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*(<[^>\n]*>|\S+)/gm)) add(m.index!, m[0], m[1]);
  return refs.sort((a, b) => a.start - b.start);
}

/** Every name a [[link]] may use for a note: file stem, frontmatter name, path without `.md` (lower-cased). */
function noteKeys(notePath: string, content: string): string[] {
  const stem = path.posix.basename(notePath).replace(/\.md$/i, '');
  const name = parseFrontmatter(content).frontmatter.name?.trim() || stem;
  return [...new Set([stem, name, notePath.replace(/\.md$/i, '')].map((k) => k.toLowerCase()))];
}

const stemOf = (notePath: string) => path.posix.basename(notePath).replace(/\.md$/i, '');

/** [[slug]] targets of `notes` that none of `notes` answers to. */
function linksLeftOut(notes: Array<{ path: string; content: string }>): string[] {
  const inside = new Set(notes.flatMap((n) => noteKeys(n.path, n.content)));
  const out = new Set<string>();
  for (const n of notes) {
    for (const ref of wikiLinkRefs(n.content)) {
      if (!inside.has(ref) && ref.length <= PACK_LIMITS.maxLinkRefLength) out.add(ref);
    }
  }
  return [...out].sort();
}

/** One short line of untrusted text for a list, a terminal or _index.md. */
export function printable(text: string, max = 120): string {
  const line = text
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/[\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(line);
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : line;
}

// ------------------------------------------------------------------------------------------
// Export
// ------------------------------------------------------------------------------------------

/** Find the note to share from a wiki path (`topics/a.md`, with or without `.md`) or a [[slug]]. */
function resolveNote(wiki: WikiService, input: string): string {
  const raw = input.trim().replace(/\\/g, '/');
  if (!raw) throw new WikiError('没有指定要分享的笔记', 400, 'missing_note');
  const slugMap = wiki.getSlugMap();
  const found =
    slugMap[raw.toLowerCase()] ||
    slugMap[raw.replace(/\.md$/i, '').toLowerCase()] ||
    (/\.md$/i.test(raw) && fs.existsSync(wiki.resolveSafePath(raw)) ? wiki.normalizeDocPath(raw) : undefined);
  if (!found) throw new WikiError(`知识库里没有这篇笔记：${input}`, 404, 'not_found');
  try {
    checkNotePath(found);
  } catch (err) {
    throw new WikiError(
      `这篇笔记不能分享：${(err as Error).message}。只能分享 topics/ 下（最多一层子目录）、文件名不含特殊字符的笔记`,
      400,
      'not_shareable',
    );
  }
  return found;
}

function readNoteFile(wiki: WikiService, relPath: string): string {
  const full = wiki.resolveSafePath(relPath);
  if (!isPlainFileInside(wiki.wikiDir, full)) {
    throw new WikiError(`笔记不存在或不是普通文件：${relPath}`, 404, 'not_found');
  }
  const content = fs.readFileSync(full, 'utf-8');
  if (Buffer.byteLength(content, 'utf8') > PACK_LIMITS.maxNoteBytes) {
    throw new WikiError(
      `笔记 ${relPath} 超过 ${formatBytes(PACK_LIMITS.maxNoteBytes)}，无法分享`,
      413,
      'pack_too_large',
    );
  }
  return content;
}

/** File-name stem for the pack: the note's slug, kept to letters, digits, - and _. */
function packFileName(slug: string): string {
  const safe = slug
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${safe || 'note'}.mdpack`;
}

export interface ExportRequest {
  /** Note path or [[slug]]. */
  note: string;
  /** Linked notes to include, by [[slug]] or path; each must be one the note links to. */
  with?: string[];
  /** Signature; when undefined the plan carries `rememberedSignature`. */
  from?: string;
}

/**
 * Work out what a pack of `req.note` would hold, and build it. Only the chosen notes and the
 * files under assets/ they reference go in; nothing about the sender's machine does.
 */
export function buildExport(
  wiki: WikiService,
  req: ExportRequest,
  rememberedSignature = '',
): { plan: ExportPlan; pack: NotePackFile; text: string } {
  const mainPath = resolveNote(wiki, req.note);
  const mainContent = readNoteFile(wiki, mainPath);
  const mainMeta = wiki.parseMeta(mainContent, path.posix.basename(mainPath));
  const slugMap = wiki.getSlugMap();

  // Notes that exist here and could travel with it: the rest of a card's set, and what it links to
  const linked = new Map<string, { ref: string; path: string }>();
  const cannotTravel = new Map<string, string>();
  const siblings = wiki.cardsInSet(mainMeta.frontmatter.set).map((p) => p.replace(/\.md$/i, '').toLowerCase());
  for (const ref of new Set([...siblings, ...wikiLinkRefs(mainContent)])) {
    const target = slugMap[ref];
    if (!target || target === mainPath || linked.has(target)) continue;
    try {
      checkNotePath(target);
    } catch (err) {
      // Said in the plan, so the sender knows why it is not offered
      if (!cannotTravel.has(target)) {
        cannotTravel.set(target, `[[${ref}]] 链接到的 ${target} 不能一起分享：${(err as Error).message}`);
      }
      continue;
    }
    if (!isPlainFileInside(wiki.wikiDir, wiki.resolveSafePath(target))) continue;
    linked.set(target, { ref, path: target });
  }

  const wanted = new Set<string>();
  for (const w of req.with ?? []) {
    const key = String(w).trim().replace(/\\/g, '/').toLowerCase();
    const target = slugMap[key] || slugMap[key.replace(/\.md$/i, '')];
    if (!target || !linked.has(target)) {
      throw new WikiError(`「${w}」不是 ${mainPath} 用 [[…]] 链接到的笔记，也不是同一组的卡片`, 400, 'not_linked');
    }
    wanted.add(target);
  }

  const notes: Array<{ path: string; content: string }> = [{ path: mainPath, content: mainContent }];
  for (const target of linked.keys()) {
    if (wanted.has(target)) notes.push({ path: target, content: readNoteFile(wiki, target) });
  }

  // Exactly the files under assets/ these notes reference
  const assets = new Map<string, { path: string; data: Buffer }>();
  const missingAssets: ExportPlan['missingAssets'] = [];
  for (const note of notes) {
    for (const ref of findAssetRefs(note.content, note.path)) {
      if (!ref.target.startsWith('assets/')) continue;
      const shown = note.content.slice(ref.start, ref.end);
      let assetPath: string;
      try {
        assetPath = checkAssetPath(ref.target);
      } catch (err) {
        missingAssets.push({ note: note.path, ref: shown, reason: (err as Error).message });
        continue;
      }
      if (assets.has(pathKey(assetPath))) continue;
      const full = wiki.resolveSafePath(assetPath);
      if (!isPlainFileInside(wiki.wikiDir, full)) {
        missingAssets.push({ note: note.path, ref: shown, reason: '文件不存在或不是普通文件' });
        continue;
      }
      assets.set(pathKey(assetPath), { path: assetPath, data: fs.readFileSync(full) });
      // A film travels with its cover, which the note does not name
      if (!isVideoPath(assetPath)) continue;
      const cover = posterPathFor(assetPath);
      const coverFull = wiki.resolveSafePath(cover);
      if (!assets.has(pathKey(cover)) && isPlainFileInside(wiki.wikiDir, coverFull)) {
        assets.set(pathKey(cover), { path: cover, data: fs.readFileSync(coverFull) });
      }
    }
  }

  const from = cleanSignature(req.from ?? rememberedSignature);
  const pack: NotePackFile = {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    exportedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    from,
    notes,
    assets: [...assets.values()].map((a) => ({ path: a.path, data: a.data.toString('base64') })),
    linksNotIncluded: linksLeftOut(notes),
  };
  const text = `${JSON.stringify(pack, null, 1)}\n`;
  const totalBytes = Buffer.byteLength(text, 'utf8');

  let problem: string | undefined;
  const assetTotal = [...assets.values()].reduce((sum, a) => sum + a.data.length, 0);
  const tooBig = [...assets.values()].find((a) => a.data.length > PACK_LIMITS.maxAssetBytes);
  if (notes.length > PACK_LIMITS.maxNotes) problem = `一次最多分享 ${PACK_LIMITS.maxNotes} 篇笔记`;
  else if (assets.size > PACK_LIMITS.maxAssets) problem = `引用的资源超过 ${PACK_LIMITS.maxAssets} 个`;
  else if (tooBig) problem = `${tooBig.path} 超过单个资源上限 ${formatBytes(PACK_LIMITS.maxAssetBytes)}`;
  else if (assetTotal > PACK_LIMITS.maxAssetTotalBytes) {
    problem = `资源合计 ${formatBytes(assetTotal)}，超过上限 ${formatBytes(PACK_LIMITS.maxAssetTotalBytes)}`;
  } else if (totalBytes > PACK_LIMITS.maxPackBytes) {
    problem = `分享文件 ${formatBytes(totalBytes)}，超过上限 ${formatBytes(PACK_LIMITS.maxPackBytes)}`;
  }

  // The sender chose the note text, but may not have noticed their own folders written in it
  const warnings: string[] = [...cannotTravel.values()];
  const home = os.homedir();
  for (const note of notes) {
    for (const [label, dir] of [
      ['主目录', home],
      ['知识库目录', wiki.wikiDir],
    ] as const) {
      if (dir.length > 3 && (note.content.includes(dir) || note.content.includes(dir.replace(/\\/g, '/')))) {
        warnings.push(`${note.path} 正文里写着你的${label}路径（${dir}），对方会看到`);
      }
    }
  }

  const title = (n: { path: string; content: string }) =>
    printable(wiki.parseMeta(n.content, path.posix.basename(n.path)).title);
  const plan: ExportPlan = {
    note: {
      path: mainPath,
      slug: mainMeta.slug,
      title: printable(mainMeta.title),
      size: Buffer.byteLength(mainContent, 'utf8'),
    },
    linkedNotes: [...linked.values()].map((l) => {
      let content = '';
      try {
        content = fs.readFileSync(wiki.resolveSafePath(l.path), 'utf-8');
      } catch {
        // listed by path only
      }
      return {
        ref: l.ref,
        path: l.path,
        title: content ? title({ path: l.path, content }) : l.path,
        size: Buffer.byteLength(content, 'utf8'),
        included: wanted.has(l.path),
      };
    }),
    notes: notes.map((n) => ({ path: n.path, title: title(n), size: Buffer.byteLength(n.content, 'utf8') })),
    assets: [...assets.values()].map((a) => ({ path: a.path, size: a.data.length })),
    missingAssets,
    linksNotIncluded: pack.linksNotIncluded,
    totalBytes,
    fileName: packFileName(mainMeta.slug || stemOf(mainPath)),
    signature: from,
    warnings,
    ...(problem ? { problem } : {}),
  };
  return { plan, pack, text };
}

// ------------------------------------------------------------------------------------------
// Reading a pack
// ------------------------------------------------------------------------------------------

export interface ValidatedPack {
  version: number;
  exportedAt: string;
  from: string;
  notes: Array<{ path: string; content: string }>;
  assets: Array<{ path: string; data: Buffer }>;
  linksNotIncluded: string[];
}

const invalid = (why: string) => new WikiError(`不是有效的 MDTool 分享文件：${why}`, 400, 'invalid_pack');
const tooLarge = (why: string) => new WikiError(`分享文件过大：${why}`, 413, 'pack_too_large');

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Decode strict, canonical base64 only (no whitespace, no URL alphabet, correct padding). */
function decodeBase64(data: unknown, where: string): Buffer {
  if (typeof data !== 'string') throw invalid(`${where} 的 data 不是字符串`);
  if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
    throw new WikiError(`${where} 的 base64 数据损坏`, 400, 'invalid_base64');
  }
  if ((data.length / 4) * 3 > PACK_LIMITS.maxAssetBytes + 2) {
    throw tooLarge(`${where} 超过单个资源上限 ${formatBytes(PACK_LIMITS.maxAssetBytes)}`);
  }
  const buf = Buffer.from(data, 'base64');
  if (buf.toString('base64') !== data) {
    throw new WikiError(`${where} 的 base64 数据损坏`, 400, 'invalid_base64');
  }
  if (buf.length > PACK_LIMITS.maxAssetBytes) {
    throw tooLarge(`${where} 超过单个资源上限 ${formatBytes(PACK_LIMITS.maxAssetBytes)}`);
  }
  return buf;
}

/** Check everything in a parsed pack. Throws a WikiError naming the first problem. */
export function validatePack(raw: unknown): ValidatedPack {
  if (!isPlainObject(raw)) throw invalid('顶层不是对象');
  if (raw.format !== PACK_FORMAT) throw invalid('format 标记不对');
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version)) throw invalid('version 不是整数');
  if (raw.version !== PACK_VERSION) {
    throw new WikiError(
      `分享文件版本 ${raw.version} 不受支持（本机支持 ${PACK_VERSION}），请升级 MDTool`,
      400,
      'unsupported_pack_version',
    );
  }
  if (typeof raw.exportedAt !== 'string' || raw.exportedAt.length > 40 || Number.isNaN(Date.parse(raw.exportedAt))) {
    throw invalid('exportedAt 不是日期');
  }
  if (typeof raw.from !== 'string') throw invalid('from 不是字符串');
  if (!Array.isArray(raw.notes) || raw.notes.length === 0) throw invalid('没有笔记');
  if (raw.notes.length > PACK_LIMITS.maxNotes) throw tooLarge(`笔记超过 ${PACK_LIMITS.maxNotes} 篇`);
  if (!Array.isArray(raw.assets)) throw invalid('assets 不是数组');
  if (raw.assets.length > PACK_LIMITS.maxAssets) throw tooLarge(`资源超过 ${PACK_LIMITS.maxAssets} 个`);
  if (!Array.isArray(raw.linksNotIncluded)) throw invalid('linksNotIncluded 不是数组');
  if (raw.linksNotIncluded.length > PACK_LIMITS.maxLinkRefs) throw tooLarge('未包含的链接过多');

  const seen = new Set<string>();
  const unique = (p: string, what: string) => {
    const key = pathKey(p);
    if (seen.has(key)) throw new WikiError(`${what}路径重复：${p}`, 400, 'duplicate_pack_path');
    seen.add(key);
  };

  const notes = raw.notes.map((n, i) => {
    if (!isPlainObject(n)) throw invalid(`第 ${i + 1} 篇笔记不是对象`);
    if (typeof n.content !== 'string') throw invalid(`第 ${i + 1} 篇笔记的 content 不是字符串`);
    const notePath = checkNotePath(n.path);
    unique(notePath, '笔记');
    if (Buffer.byteLength(n.content, 'utf8') > PACK_LIMITS.maxNoteBytes) {
      throw tooLarge(`${notePath} 超过 ${formatBytes(PACK_LIMITS.maxNoteBytes)}`);
    }
    return { path: notePath, content: n.content };
  });

  let assetTotal = 0;
  const assets = raw.assets.map((a, i) => {
    if (!isPlainObject(a)) throw invalid(`第 ${i + 1} 个资源不是对象`);
    const assetPath = checkAssetPath(a.path);
    unique(assetPath, '资源');
    const data = decodeBase64(a.data, assetPath);
    assetTotal += data.length;
    if (assetTotal > PACK_LIMITS.maxAssetTotalBytes) {
      throw tooLarge(`资源合计超过 ${formatBytes(PACK_LIMITS.maxAssetTotalBytes)}`);
    }
    return { path: assetPath, data };
  });

  // Every asset must be one the notes show (or the cover of a film they show): nothing rides along unseen
  const referenced = new Set(
    notes.flatMap((n) =>
      findAssetRefs(n.content, n.path).flatMap(({ target }) =>
        isVideoPath(target) ? [pathKey(target), pathKey(posterPathFor(target))] : [pathKey(target)],
      ),
    ),
  );
  for (const a of assets) {
    if (!referenced.has(pathKey(a.path))) {
      throw new WikiError(`资源 ${a.path} 没有被包里的任何笔记引用`, 400, 'unreferenced_asset');
    }
  }

  const linksNotIncluded = raw.linksNotIncluded.map((ref) => {
    if (typeof ref !== 'string' || ref.length > PACK_LIMITS.maxLinkRefLength) {
      throw invalid('linksNotIncluded 里有不是短字符串的项');
    }
    return ref;
  });

  return {
    version: raw.version,
    exportedAt: raw.exportedAt,
    from: cleanSignature(raw.from),
    notes,
    assets,
    linksNotIncluded,
  };
}

/** Parse and check the text of a `.mdpack` file. */
export function parsePackText(text: string): ValidatedPack {
  if (Buffer.byteLength(text, 'utf8') > PACK_LIMITS.maxPackBytes) {
    throw tooLarge(`超过 ${formatBytes(PACK_LIMITS.maxPackBytes)}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw invalid('不是 JSON');
  }
  return validatePack(raw);
}

/** Read and check a `.mdpack` file from disk (size checked before reading). */
export function readPackFile(filePath: string): ValidatedPack {
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) throw invalid('不是文件');
  if (stat.size > PACK_LIMITS.maxPackBytes) throw tooLarge(`超过 ${formatBytes(PACK_LIMITS.maxPackBytes)}`);
  return parsePackText(fs.readFileSync(filePath, 'utf-8'));
}

function serializePack(pack: ValidatedPack): string {
  const file: NotePackFile = {
    format: PACK_FORMAT,
    version: pack.version,
    exportedAt: pack.exportedAt,
    from: pack.from,
    notes: pack.notes,
    assets: pack.assets.map((a) => ({ path: a.path, data: a.data.toString('base64') })),
    linksNotIncluded: pack.linksNotIncluded,
  };
  return `${JSON.stringify(file, null, 1)}\n`;
}

// ------------------------------------------------------------------------------------------
// Provenance and _index.md
// ------------------------------------------------------------------------------------------

/**
 * Write who a received note came from into its frontmatter.
 *
 * The incoming frontmatter is never copied: the importer writes the whole block itself from the
 * fields MDTool knows (description, tags, updated, source, and a card's set, order, by and link;
 * one clean line each), with `name` set to the file stem it is saved under and `origin` /
 * `shared_from` / `shared_received` last.
 * Anything else the sender put there, including their own provenance fields, is dropped.
 *
 * The result is then read back with the same parser the app uses. If it does not say exactly
 * this provenance, a bare block (name and provenance only) is put in front of the untouched
 * original text; if even that fails, the note is refused.
 */
export function applyProvenance(
  content: string,
  prov: { name: string; from: string; received: string },
): string {
  const text = content.replace(/^\uFEFF/, '');
  const m = text.match(FRONTMATTER_RE);
  const incoming = m ? parseFrontmatter(text).frontmatter : {};
  const body = m ? text.slice(m[0].length) : text;
  const provenance = [
    'origin: shared',
    `shared_from: ${JSON.stringify(prov.from)}`,
    `shared_received: ${prov.received}`,
  ];

  const lines = [`name: ${yamlScalar(prov.name)}`];
  const description = printable(incoming.description ?? '', 300);
  if (description) lines.push(`description: ${JSON.stringify(description)}`);
  const tags = (incoming.tags ?? [])
    .map((t) => printable(t, 60).replace(/[,，"\\[\]{}]/g, '').trim())
    .filter(Boolean)
    .slice(0, 30);
  if (tags.length) lines.push(`tags: [${tags.map((t) => JSON.stringify(t)).join(', ')}]`);
  if (incoming.updated && /^\d{4}-\d{2}-\d{2}$/.test(incoming.updated)) lines.push(`updated: ${incoming.updated}`);
  const source = printable(incoming.source ?? '', 120);
  if (source) lines.push(`source: ${JSON.stringify(source)}`);
  const set = printable(incoming.set ?? '', 60);
  if (set) lines.push(`set: ${JSON.stringify(set)}`);
  if (set && Number.isInteger(incoming.order)) lines.push(`order: ${incoming.order}`);
  const by = printable(incoming.by ?? '', 80);
  if (by) lines.push(`by: ${JSON.stringify(by)}`);
  const link = printable(incoming.link ?? '', 500);
  if (/^https?:\/\/\S+$/i.test(link)) lines.push(`link: ${JSON.stringify(link)}`);

  const holds = (out: string) => {
    const fm = parseFrontmatter(out).frontmatter;
    return (
      fm.origin === 'shared' &&
      fm.shared_from === prov.from &&
      fm.shared_received === prov.received &&
      fm.name === prov.name
    );
  };

  const full = `---\n${[...lines, ...provenance].join('\n')}\n---\n${m ? '' : '\n'}${body}`;
  if (holds(full)) return full;
  const bare = `---\nname: ${JSON.stringify(prov.name)}\n${provenance.join('\n')}\n---\n\n${text}`;
  if (holds(bare)) return bare;
  throw new WikiError('无法为这篇笔记写入来源信息，已拒绝保存这个分享文件', 400, 'provenance_failed');
}

export const SHARED_INDEX_HEADING = '## 收到的分享';

/** Text from a pack made safe for one _index.md line: no links, code, HTML or line breaks. */
const indexText = (text: string, max: number) => printable(text.replace(/[[\]`<>|]/g, ''), max);

// ------------------------------------------------------------------------------------------
// Planning and saving
// ------------------------------------------------------------------------------------------

interface SavePlan {
  notes: Array<{
    path: string;
    savePath: string;
    clash?: { path: string; reason: 'same_path' | 'same_name' };
    title: string;
    previewContent: string;
    finalContent: string;
  }>;
  assets: Array<{ path: string; savePath: string; status: IncomingAssetStatus; data: Buffer }>;
}

/** `assets/x/a.png` -> `assets/x/a-2.png`; keeps compound endings so an explainer stays an explainer. */
function numberedAssetPath(p: string, n: number): string {
  const dir = path.posix.dirname(p);
  const name = path.posix.basename(p);
  const lower = name.toLowerCase();
  let base: string;
  let ext: string;
  if (lower === 'explainer.html') {
    base = 'explainer';
    ext = '.explainer.html';
  } else {
    const compound = ['.explainer.html', '.excalidraw.svg'].find((e) => lower.endsWith(e));
    ext = compound ? name.slice(-compound.length) : path.posix.extname(name);
    base = name.slice(0, name.length - ext.length);
  }
  return `${dir}/${base}-${n}${ext}`;
}

/** Point the URLs of `refs` whose target was renamed at the new file (same folder, new file name). */
function rewriteAssetRefs(content: string, notePath: string, renamed: Map<string, string>): string {
  if (renamed.size === 0) return content;
  let out = content;
  for (const ref of findAssetRefs(content, notePath).reverse()) {
    const next = renamed.get(pathKey(ref.target));
    if (!next) continue;
    const url = out.slice(ref.start, ref.end);
    const cut = url.search(/[?#]/);
    const pathPart = cut >= 0 ? url.slice(0, cut) : url;
    const suffix = cut >= 0 ? url.slice(cut) : '';
    const slash = pathPart.lastIndexOf('/');
    const oldBase = pathPart.slice(slash + 1);
    const newBase = path.posix.basename(next);
    const encoded = /%[0-9a-f]{2}/i.test(oldBase) ? encodeURIComponent(newBase) : newBase;
    out = out.slice(0, ref.start) + pathPart.slice(0, slash + 1) + encoded + suffix + out.slice(ref.end);
  }
  return out;
}

function planSave(wiki: WikiService, pack: ValidatedPack, received: string): SavePlan {
  const slugMap = wiki.getSlugMap();
  const exists = (rel: string) => fs.existsSync(wiki.resolveSafePath(rel));
  const takenStems = new Map<string, string>();
  const takenPaths = new Set<string>();

  const notes = pack.notes.map((note) => {
    const stem = stemOf(note.path);
    let clash: SavePlan['notes'][number]['clash'];
    if (exists(note.path)) clash = { path: note.path, reason: 'same_path' };
    else if (slugMap[stem.toLowerCase()]) clash = { path: slugMap[stem.toLowerCase()], reason: 'same_name' };
    else if (takenStems.has(stem.toLowerCase())) {
      clash = { path: takenStems.get(stem.toLowerCase())!, reason: 'same_name' };
    }
    let savePath = note.path;
    if (clash) {
      const dir = path.posix.dirname(note.path);
      for (let n = 2; ; n++) {
        const candidate = `${dir}/${stem}-${n}.md`;
        const key = `${stem}-${n}`.toLowerCase();
        if (!exists(candidate) && !slugMap[key] && !takenStems.has(key) && !takenPaths.has(pathKey(candidate))) {
          savePath = candidate;
          break;
        }
        if (n > 999) throw new WikiError(`找不到可用的新文件名：${note.path}`, 409, 'no_free_name');
      }
    }
    takenStems.set(stemOf(savePath).toLowerCase(), note.path);
    takenPaths.add(pathKey(savePath));
    return { note, savePath, clash };
  });

  // Links between the incoming notes follow them to the names they are saved under
  const linkMap = new Map<string, string>();
  for (const { note, savePath } of notes) {
    const finalStem = stemOf(savePath);
    for (const key of noteKeys(note.path, note.content)) {
      if (key !== finalStem.toLowerCase() && !linkMap.has(key)) linkMap.set(key, finalStem);
    }
  }

  // A film finds its cover by name, so the two are always placed (and renamed) together
  const filmsFirst = [...pack.assets].sort((a, b) => Number(isVideoPath(b.path)) - Number(isVideoPath(a.path)));
  const placed = new Set<string>();
  const takenAssets = new Set<string>();
  const differs = (rel: string, data: Buffer) => {
    const full = wiki.resolveSafePath(rel);
    try {
      return fs.existsSync(full) && !(fs.lstatSync(full).isFile() && fs.readFileSync(full).equals(data));
    } catch {
      return true;
    }
  };
  const assets: SavePlan['assets'] = [];
  for (const asset of filmsFirst) {
    if (placed.has(pathKey(asset.path))) continue;
    const coverKey = isVideoPath(asset.path) ? pathKey(posterPathFor(asset.path)) : '';
    const cover = placed.has(coverKey) ? undefined : pack.assets.find((a) => pathKey(a.path) === coverKey);
    const clash = differs(asset.path, asset.data) || (cover !== undefined && differs(cover.path, cover.data));
    let savePath = asset.path;
    for (let n = 2; clash; n++) {
      if (n > 999) throw new WikiError(`找不到可用的新文件名：${asset.path}`, 409, 'no_free_name');
      savePath = numberedAssetPath(asset.path, n);
      const wanted = cover ? [savePath, posterPathFor(savePath)] : [savePath];
      if (wanted.every((p) => !exists(p) && !takenAssets.has(pathKey(p)))) break;
    }
    for (const [file, to] of cover ? ([[asset, savePath], [cover, posterPathFor(savePath)]] as const) : ([[asset, savePath]] as const)) {
      placed.add(pathKey(file.path));
      takenAssets.add(pathKey(to));
      assets.push({ path: file.path, savePath: to, status: clash ? 'renamed' : exists(file.path) ? 'same' : 'new', data: file.data });
    }
  }
  const renamed = new Map(
    assets.filter((a) => a.status === 'renamed').map((a) => [pathKey(a.path), a.savePath] as const),
  );

  const from = pack.from || UNSIGNED;
  return {
    notes: notes.map(({ note, savePath, clash }) => {
      const prov = { name: stemOf(savePath), from, received };
      const linked = rewriteWikiLinks(note.content, linkMap).text;
      const finalContent = applyProvenance(
        rewriteWikiLinks(rewriteAssetRefs(note.content, note.path, renamed), linkMap).text,
        prov,
      );
      return {
        path: note.path,
        savePath,
        clash,
        title: printable(wiki.parseMeta(note.content, path.posix.basename(note.path)).title),
        // The preview loads assets from the holding folder, where they keep the pack's names
        previewContent: applyProvenance(linked, prov),
        finalContent,
      };
    }),
    assets,
  };
}

/** What the receiver is shown before deciding (and what `mdtool import` prints). */
export function summarizePack(wiki: WikiService, pack: ValidatedPack, id?: string): PackSummary {
  const received = localDateString();
  const plan = planSave(wiki, pack, received);
  const slugMap = wiki.getSlugMap();
  const missingAssets = new Set<string>();
  const carried = new Set(pack.assets.map((a) => pathKey(a.path)));
  for (const n of pack.notes) {
    for (const ref of findAssetRefs(n.content, n.path)) {
      if (ref.target.startsWith('assets/') && !carried.has(pathKey(ref.target))) missingAssets.add(ref.target);
    }
  }
  return {
    ...(id ? { id } : {}),
    version: pack.version,
    exportedAt: pack.exportedAt,
    from: pack.from,
    received,
    notes: plan.notes.map((n) => ({
      path: n.path,
      title: n.title,
      size: Buffer.byteLength(n.finalContent, 'utf8'),
      savePath: n.savePath,
      ...(n.clash ? { clash: n.clash } : {}),
      content: n.previewContent,
    })),
    assets: plan.assets.map((a) => ({ path: a.path, size: a.data.length, status: a.status, savePath: a.savePath })),
    // Recomputed from the notes themselves rather than taken from the file
    linksNotIncluded: linksLeftOut(pack.notes).map((ref) => ({
      ref,
      ...(slugMap[ref] ? { localPath: slugMap[ref] } : {}),
    })),
    missingAssets: [...missingAssets].sort(),
    totalBytes: Buffer.byteLength(serializePack(pack), 'utf8'),
  };
}

/** Create a new file; never replaces anything, and never writes through a link out of the wiki. */
function writeNewFile(wiki: WikiService, relPath: string, data: string | Buffer): void {
  const full = wiki.resolveSafePath(relPath);
  const realRoot = fs.realpathSync(wiki.wikiDir);
  const assertInside = (dir: string) => {
    const real = fs.realpathSync(dir);
    if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
      throw new WikiError(`${relPath} 所在目录指向知识库之外`, 400, 'invalid_pack_path');
    }
  };
  // Check the nearest folder that exists before creating any below it (it may be a link)
  let existing = path.dirname(full);
  while (!fs.existsSync(existing)) existing = path.dirname(existing);
  assertInside(existing);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  assertInside(path.dirname(full));
  fs.writeFileSync(full, data, { flag: 'wx' });
}

/**
 * Save a received pack into the wiki. Only new files are created: a note whose path or name is
 * taken is saved under a new free name when `keepBoth` is set (otherwise nothing is saved), and
 * an asset that differs from the file already at its path is saved next to it under a new name,
 * with the incoming notes' links rewritten to match. One line per note goes into _index.md, and
 * only the paths written are committed.
 */
export async function savePack(
  wiki: WikiService,
  pack: ValidatedPack,
  options: { keepBoth?: boolean } = {},
): Promise<PackSaveResult> {
  const received = localDateString();
  const plan = planSave(wiki, pack, received);
  const clashes = plan.notes.filter((n) => n.clash);
  if (clashes.length > 0 && !options.keepBoth) {
    throw new WikiError(
      `知识库里已有同名笔记：${clashes.map((n) => n.clash!.path).join('、')}。可以选择「保留两份」，或者不保存`,
      409,
      'note_exists',
    );
  }

  const created: string[] = [];
  const undo = () => {
    for (const rel of created.reverse()) fs.rmSync(wiki.resolveSafePath(rel), { force: true });
  };
  let indexChanged = false;
  try {
    for (const asset of plan.assets) {
      if (asset.status === 'same') continue;
      writeNewFile(wiki, asset.savePath, asset.data);
      created.push(asset.savePath);
    }
    for (const note of plan.notes) {
      writeNewFile(wiki, note.savePath, note.finalContent);
      created.push(note.savePath);
    }

    const from = indexText(pack.from || UNSIGNED, PACK_LIMITS.maxSignatureLength);
    const lines = plan.notes.map(
      (n) => `- [[${stemOf(n.savePath)}]] — ${indexText(n.title, 80)}（来自 ${from}，${received} 收到）(\`${n.savePath}\`)`,
    );
    const indexPath = wiki.resolveSafePath('_index.md');
    const indexBefore = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf-8') : '';
    const nextIndex = addIndexLines(indexBefore, SHARED_INDEX_HEADING, lines);
    if (nextIndex !== indexBefore) {
      wiki.writeDocumentFile('_index.md', nextIndex);
      indexChanged = true;
    }
  } catch (err) {
    undo();
    if (err instanceof WikiError) throw err;
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') {
      throw new WikiError('保存途中发现同名文件刚被创建，已撤回本次保存，请重新导入', 409, 'write_conflict');
    }
    throw err;
  }

  const first = plan.notes[0];
  const more = plan.notes.length > 1 ? ` 等 ${plan.notes.length} 篇` : '';
  const commit = await wiki.git.commitPaths(
    [...created, ...(indexChanged ? ['_index.md'] : [])],
    `wiki: 收到分享 ${indexText(first.title, 60)}${more}（来自 ${indexText(pack.from || UNSIGNED, 40)}）`,
  );
  return {
    notes: plan.notes.map((n) => ({ path: n.path, savePath: n.savePath })),
    assets: plan.assets.map((a) => ({ path: a.path, savePath: a.savePath, status: a.status })),
    indexUpdated: indexChanged,
    committed: commit.committed,
    hash: commit.hash,
  };
}

// ------------------------------------------------------------------------------------------
// Holding folder for received packs (outside the wiki)
// ------------------------------------------------------------------------------------------

const STAGE_ID = /^[a-f0-9]{24}$/;
export const INBOX_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Most packs kept waiting at once; staging one more drops the oldest. */
export const INBOX_MAX_PACKS = 10;

function stagedDir(id: string, inboxDir: string): string {
  if (!STAGE_ID.test(id)) throw new WikiError('无效的分享编号', 400, 'invalid_stage_id');
  return path.join(inboxDir, id);
}

/** Folder the staged assets are served from (by `/inbox-assets/<id>/...`). */
export function stagedFilesDir(id: string, inboxDir = INBOX_DIR): string {
  return path.join(stagedDir(id, inboxDir), 'files');
}

/** Put a checked pack in the holding folder; returns its id. Nothing goes near the wiki. */
export function stagePack(pack: ValidatedPack, inboxDir = INBOX_DIR): string {
  fs.mkdirSync(inboxDir, { recursive: true, mode: 0o700 });
  const id = crypto.randomBytes(12).toString('hex');
  const dir = stagedDir(id, inboxDir);
  fs.mkdirSync(dir, { mode: 0o700 });
  try {
    fs.writeFileSync(path.join(dir, 'pack.mdpack'), serializePack(pack), { mode: 0o600, flag: 'wx' });
    const files = path.join(dir, 'files');
    for (const asset of pack.assets) {
      const full = path.join(files, ...asset.path.split('/'));
      fs.mkdirSync(path.dirname(full), { recursive: true, mode: 0o700 });
      fs.writeFileSync(full, asset.data, { mode: 0o600, flag: 'wx' });
    }
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
  pruneInbox(inboxDir, INBOX_MAX_PACKS, id);
  return id;
}

/**
 * Keep only the `keep` newest staged packs (the one just staged, `justStaged`, always stays), so
 * imported-but-never-answered packs cannot pile up. Returns how many were removed.
 */
export function pruneInbox(inboxDir: string, keep: number, justStaged?: string): number {
  if (!fs.existsSync(inboxDir)) return 0;
  const staged: Array<{ id: string; mtime: number }> = [];
  for (const entry of fs.readdirSync(inboxDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !STAGE_ID.test(entry.name) || entry.name === justStaged) continue;
    try {
      staged.push({ id: entry.name, mtime: fs.statSync(path.join(inboxDir, entry.name)).mtimeMs });
    } catch {
      // vanished meanwhile
    }
  }
  staged.sort((a, b) => b.mtime - a.mtime || (a.id < b.id ? 1 : -1));
  const room = justStaged ? keep - 1 : keep;
  let removed = 0;
  for (const old of staged.slice(Math.max(0, room))) {
    fs.rmSync(path.join(inboxDir, old.id), { recursive: true, force: true });
    removed++;
  }
  return removed;
}

/** Read a staged pack back (checked again: the holding folder is just files on disk). */
export function loadStaged(id: string, inboxDir = INBOX_DIR): ValidatedPack {
  const file = path.join(stagedDir(id, inboxDir), 'pack.mdpack');
  if (!fs.existsSync(file)) {
    throw new WikiError('这份分享已不在暂存区（可能已保存、已放弃或已过期），请重新导入', 404, 'stage_not_found');
  }
  return parsePackText(fs.readFileSync(file, 'utf-8'));
}

export function discardStaged(id: string, inboxDir = INBOX_DIR): void {
  fs.rmSync(stagedDir(id, inboxDir), { recursive: true, force: true });
}

/** Remove staged packs older than `maxAgeMs`. Only folders named like a stage id are touched. */
export function cleanupInbox(inboxDir = INBOX_DIR, maxAgeMs = INBOX_MAX_AGE_MS, now = Date.now()): number {
  if (!fs.existsSync(inboxDir)) return 0;
  let removed = 0;
  for (const entry of fs.readdirSync(inboxDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !STAGE_ID.test(entry.name)) continue;
    const full = path.join(inboxDir, entry.name);
    try {
      if (now - fs.statSync(full).mtimeMs > maxAgeMs) {
        fs.rmSync(full, { recursive: true, force: true });
        removed++;
      }
    } catch {
      // vanished meanwhile
    }
  }
  return removed;
}

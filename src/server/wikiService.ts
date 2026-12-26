import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isCardNote, parseCard, type CardInfo, type CardMedia, type CardParts } from '../shared/card.js';
import { detectConflictMarker, parseFrontmatter, type DocFrontmatter } from '../shared/frontmatter.js';
import { isExplainerPath } from '../shared/explainer.js';
import { ASSET_EXTENSIONS, MAX_UPLOAD_BYTES, isVideoPath, posterPathFor } from '../shared/media.js';
import { UNSIGNED, formatBytes } from '../shared/notePack.js';
import { addIndexLines, rewriteWikiLinks } from './wikiContent.js';
import { GitService } from './gitService.js';
import { imageSize, type ImageSize } from './imageSize.js';
import { GUIDE_CARD, STARTER_SOURCE, copyStarterCards, type StarterCard } from './starterService.js';

export { parseFrontmatter };
export type { DocFrontmatter };

/**
 * Error carrying an HTTP status and a machine-readable code, so the API layer can tell
 * "already exists" / "changed on disk" apart from plain bad requests.
 */
export class WikiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'WikiError';
  }
}

export function contentVersion(content: string): string {
  return crypto.createHash('sha1').update(content, 'utf8').digest('hex').slice(0, 16);
}

/** Keep letters/digits of any script (so Chinese slugs survive) and collapse the rest to "-". */
function toSafeSegment(input: string, fallback: string, maxLength = 48): string {
  const cleaned = input
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '');
  return cleaned || fallback;
}

export interface TreeNode {
  name: string;
  slug?: string;
  title: string;
  description?: string;
  tags?: string[];
  hasConflict?: boolean;
  path: string; // POSIX relative path e.g. "_index.md" or "topics/backend/redis.md"
  type: 'file' | 'folder';
  updatedAt?: string;
  /** First local image the note shows, as a path from the wiki root (the gallery's thumbnail). */
  cover?: string;
  /** What a training-phenomenon entry calls the phenomenon (first line under its name heading). */
  term?: string;
  /** Set when the note is a card (see src/shared/card.ts): what its two sides hold. */
  card?: CardInfo;
  children?: TreeNode[];
}

export interface BacklinkItem {
  path: string;
  slug: string;
  title: string;
}

export interface WikiDocument {
  path: string;
  slug: string;
  title: string;
  frontmatter: DocFrontmatter;
  hasConflict: boolean;
  backlinks: BacklinkItem[];
  content: string;
  /** Hash of `content`; send it back as `baseVersion` when saving to detect concurrent edits. */
  version: string;
  updatedAt: string;
  size: number;
}

export interface DocMeta {
  title: string;
  slug: string;
  frontmatter: DocFrontmatter;
  hasConflict: boolean;
  /** Source of the first local image, exactly as the note writes it (relative to the note). */
  coverRaw?: string;
  term?: string;
}

/** A line of prose reduced to the name it opens with: no list marker or emphasis, first sentence only. */
function cleanTerm(line: string): string | undefined {
  const text = line
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/(^|[^\w*])\*([^*]+)\*/g, '$1$2')
    .trim();
  const firstSentence = text.split(/[。；;]|\.(?:\s|$)/)[0].trim();
  return firstSentence.slice(0, 40) || undefined;
}

/**
 * What the phenomenon gallery shows for a note besides its title: the first local image, and
 * the first line under a "名字" / "Name" heading. Code fences are skipped.
 */
function extractGalleryMeta(body: string): { coverRaw?: string; term?: string } {
  let coverRaw: string | undefined;
  let term: string | undefined;
  let inFence = false;
  let inNameSection = false;
  let nameSeen = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (!coverRaw) {
      const img = line.match(/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?/);
      if (img && !/^(https?:|data:)/i.test(img[1]) && !isExplainerPath(img[1])) coverRaw = img[1];
    }
    const heading = line.match(/^#{1,6}\s+(.+?)\s*#*$/);
    if (heading) {
      inNameSection = !nameSeen && /^(名字|name)$/i.test(heading[1].trim());
      nameSeen = nameSeen || inNameSection;
      continue;
    }
    if (inNameSection && line.trim()) {
      term = cleanTerm(line);
      inNameSection = false;
    }
    if (coverRaw && nameSeen && !inNameSection) break;
  }
  return { coverRaw, term };
}

interface CachedDoc {
  mtimeMs: number;
  size: number;
  content: string;
  meta: DocMeta;
  /** Lower-cased body with code removed, built lazily for backlink scans. */
  linkText?: string;
  /** The note taken apart as a card, built the first time it is listed as one. */
  card?: CardParts;
}

export interface WikiStats {
  /** Every Markdown file, the index included. */
  totalDocs: number;
  totalCards: number;
  /** Long notes: neither a card nor the index. */
  totalNotes: number;
  /** Cards and notes that did not come with MDTool. */
  written: number;
  totalAssets: number;
  wikiDir: string;
}

export interface SearchResult {
  path: string;
  slug: string;
  title: string;
  description?: string;
  tags?: string[];
  hasConflict?: boolean;
  score: number;
  matches: Array<{
    line: number;
    snippet: string;
  }>;
}

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'assets', '.obsidian', '.trash']);

export class WikiService {
  public readonly git: GitService;
  private readonly docCache = new Map<string, CachedDoc>();
  private readonly sizeCache = new Map<string, { key: string; size?: ImageSize }>();

  constructor(public readonly wikiDir: string) {
    this.git = new GitService(wikiDir);
  }

  /**
   * Read a markdown file through an mtime+size keyed cache, so listing the tree, building
   * the slug map and scanning backlinks do not each re-read every file from disk.
   */
  private loadDoc(fullPath: string): CachedDoc {
    const stat = fs.statSync(fullPath);
    const cached = this.docCache.get(fullPath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached;
    }
    const content = fs.readFileSync(fullPath, 'utf-8');
    const entry: CachedDoc = {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      content,
      meta: this.parseMeta(content, path.basename(fullPath)),
    };
    this.docCache.set(fullPath, entry);
    return entry;
  }

  private pruneCache(liveFiles: string[]): void {
    if (this.docCache.size <= liveFiles.length) return;
    const live = new Set(liveFiles);
    for (const key of this.docCache.keys()) {
      if (!live.has(key)) this.docCache.delete(key);
    }
  }

  /**
   * Normalize a path that must name a wiki document: a `.md` file outside hidden
   * directories (so `.git/` internals can never be read, written or deleted via the API).
   */
  normalizeDocPath(relPath: string): string {
    const normalized = this.normalizeRelPath(relPath);
    const segments = normalized.split('/');
    const hidden = segments.some((seg, i) => {
      if (!seg.startsWith('.')) return false;
      // A file literally named ".md" is tolerated for backwards compatibility.
      return !(i === segments.length - 1 && seg.toLowerCase() === '.md');
    });
    if (!normalized || hidden || !/\.md$/i.test(normalized)) {
      throw new WikiError('Only .md documents inside the wiki can be accessed', 400, 'invalid_doc_path');
    }
    return normalized;
  }

  normalizeRelPath(relPath: string): string {
    const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const resolved = path.resolve(this.wikiDir, cleaned);
    const rootResolved = path.resolve(this.wikiDir);
    if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) {
      throw new Error('Access outside wiki directory is forbidden');
    }
    return path.relative(rootResolved, resolved).replace(/\\/g, '/');
  }

  resolveSafePath(relPath: string): string {
    const normalized = this.normalizeRelPath(relPath);
    return path.resolve(this.wikiDir, normalized);
  }

  async ensureInitialized(seedDemo = true): Promise<{ created: boolean }> {
    fs.mkdirSync(this.wikiDir, { recursive: true });
    fs.mkdirSync(path.join(this.wikiDir, 'topics'), { recursive: true });
    fs.mkdirSync(path.join(this.wikiDir, 'assets'), { recursive: true });

    const indexPath = path.join(this.wikiDir, '_index.md');
    const created = !fs.existsSync(indexPath);
    if (created) {
      // The example cards come only with a brand-new wiki, never on later starts
      const seed = seedDemo && this.collectMarkdownFiles(path.join(this.wikiDir, 'topics')).length === 0;
      const start = seed
        ? `- 第一次使用 → [[${GUIDE_CARD}]]：一张卡只说一件事，怎么存、怎么配短片`
        : '- （卡片多起来后，`/wiki organize` 会在这里维护一份入口地图：每个领域先看哪 1~3 张）';
      const index = `# 本地 AI 技术知识库地图

> 整个知识库的索引。在 Claude Code / Codex / Antigravity 里输入 \`/wiki\` 时，AI 先读这里，再决定是改一张已有的卡片，还是写一张新的。积累多了运行 \`/wiki organize\`，它会去重、归类、修好内链，并重写这份索引。

## 从这里开始
${start}
`;
      fs.writeFileSync(indexPath, index, 'utf-8');
      if (seed) this.copyStarter();
    }

    await this.git.ensureRepo();
    if (created) {
      await this.git.commitAll('wiki: 初始化本地 AI 技术知识库');
    }

    return { created };
  }

  /** Copy the example cards in and list them in _index.md, without committing. */
  private copyStarter(): StarterCard[] {
    const slugs = this.getSlugMap();
    const added = copyStarterCards(this.wikiDir, (slug) => Boolean(slugs[slug]));
    if (added.length > 0) {
      const indexPath = path.join(this.wikiDir, '_index.md');
      const index = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf-8') : '';
      const listed = [...added].sort((a, b) => Number(a.slug === GUIDE_CARD) - Number(b.slug === GUIDE_CARD));
      const lines = listed.map((c) => `- [[${c.slug}]] — ${c.claim}（\`${c.path}\`）`);
      this.writeFileAtomic(indexPath, addIndexLines(index, '## 卡片', lines));
    }
    return added;
  }

  /** Put the example cards that ship with MDTool into this wiki. Nothing that exists is replaced. */
  async addStarterCards(): Promise<StarterCard[]> {
    const added = this.copyStarter();
    if (added.length > 0) await this.git.commitAll(`wiki: 放入 ${added.length} 张示例卡片`);
    return added;
  }

  /** Title, slug and frontmatter of a note's text (`fallbackName` is its file name). */
  parseMeta(content: string, fallbackName: string): DocMeta {
    const stem = fallbackName.replace(/\.md$/i, '');
    const { frontmatter, body } = parseFrontmatter(content);
    const slug = frontmatter.name?.trim() || stem;
    const hasConflict = detectConflictMarker(body);

    // Title = first level-1 heading near the top, ignoring "# ..." lines inside code fences
    let inFence = false;
    for (const line of body.split(/\r?\n/, 40)) {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const match = line.match(/^#\s+(.+?)\s*#*$/);
      if (match) {
        return { title: match[1].trim(), slug, frontmatter, hasConflict, ...extractGalleryMeta(body) };
      }
    }
    return { title: stem, slug, frontmatter, hasConflict, ...extractGalleryMeta(body) };
  }

  /**
   * Turn a picture or film source written in a note into a path from the wiki root, or nothing
   * when it does not name an existing asset file inside the wiki.
   */
  private resolveAsset(docRelPath: string, source: string): string | undefined {
    let raw = source.split(/[?#]/)[0].replace(/\\/g, '/');
    try {
      raw = decodeURIComponent(raw);
    } catch {
      // keep the text as written
    }
    const joined = raw.startsWith('/')
      ? path.posix.normalize(raw.replace(/^\/+/, ''))
      : path.posix.normalize(path.posix.join(path.posix.dirname(docRelPath), raw));
    if (!joined || joined === '.' || joined.startsWith('..') || path.posix.isAbsolute(joined)) {
      return undefined;
    }
    if (joined.split('/').some((seg) => seg.startsWith('.'))) return undefined;
    if (!ASSET_EXTENSIONS.has(path.posix.extname(joined).toLowerCase())) return undefined;
    return this.isFile(joined) ? joined : undefined;
  }

  private isFile(relPath: string): boolean {
    try {
      return fs.statSync(path.join(this.wikiDir, relPath)).isFile();
    } catch {
      return false;
    }
  }

  /** The picture that stands for a note in a gallery: its first image, or the cover of its first film. */
  private resolveCover(docRelPath: string, coverRaw?: string): string | undefined {
    const asset = coverRaw && this.resolveAsset(docRelPath, coverRaw);
    if (!asset || !isVideoPath(asset)) return asset || undefined;
    const poster = posterPathFor(asset);
    return this.isFile(poster) ? poster : undefined;
  }

  /** What a card's two sides hold, with its film or picture looked up on disk. */
  private cardInfo(relPath: string, doc: CachedDoc): CardInfo {
    const { front, back, media } = (doc.card ??= parseCard(doc.content));
    const fm = doc.meta.frontmatter;
    const shared = fm.origin === 'shared';
    const info: CardInfo = {
      front,
      back,
      set: fm.set || undefined,
      order: fm.order,
      by: fm.by || undefined,
      link: /^https?:\/\/\S+$/i.test(fm.link ?? '') ? fm.link : undefined,
      updated: fm.updated || undefined,
      ...(shared ? { sharedFrom: fm.shared_from || UNSIGNED } : {}),
    };
    if (!media) return info;
    const kind: CardMedia['kind'] = isVideoPath(media.src) ? 'video' : 'image';
    if (/^https?:/i.test(media.src)) {
      // Someone else's card does not get to make this browser call their server
      return shared ? { ...info, missing: media.src } : { ...info, media: { path: media.src, kind, alt: media.alt } };
    }
    const asset = this.resolveAsset(relPath, media.src);
    if (!asset) return { ...info, missing: media.src };
    const cover = kind === 'image' ? asset : posterPathFor(asset);
    const hasCover = kind === 'image' || this.isFile(cover);
    const size = hasCover ? this.sizeOf(cover) : undefined;
    const changed = [asset, ...(hasCover ? [cover] : [])].map((p) => fs.statSync(path.join(this.wikiDir, p)).mtimeMs);
    return {
      ...info,
      media: {
        path: asset,
        kind,
        alt: media.alt,
        version: Math.round(Math.max(...changed)).toString(36),
        ...(kind === 'video' && hasCover ? { poster: cover } : {}),
        ...(size ? { ratio: Math.round((size.width / size.height) * 1000) / 1000 } : {}),
      },
    };
  }

  /** Pixel size of an image in the wiki, read once per version of the file. */
  private sizeOf(relPath: string): ImageSize | undefined {
    const full = path.join(this.wikiDir, relPath);
    const stat = fs.statSync(full);
    const key = `${stat.mtimeMs}:${stat.size}`;
    const known = this.sizeCache.get(relPath);
    if (known?.key === key) return known.size;
    const size = imageSize(full);
    this.sizeCache.set(relPath, { key, size });
    return size;
  }

  private extractMeta(filePath: string, fallbackName: string): DocMeta {
    try {
      return this.loadDoc(filePath).meta;
    } catch {
      const stem = fallbackName.replace(/\.md$/i, '');
      return { title: stem, slug: stem, frontmatter: {}, hasConflict: false };
    }
  }

  getBacklinks(targetRelPath: string, targetSlug: string): BacklinkItem[] {
    const files = this.collectMarkdownFiles(this.wikiDir);
    const backlinks: BacklinkItem[] = [];
    const targetLowerPath = targetRelPath.toLowerCase();
    const targetStem = path.basename(targetRelPath, '.md').toLowerCase();
    const targetLowerSlug = targetSlug.toLowerCase();

    for (const fullPath of files) {
      const relPath = path.relative(this.wikiDir, fullPath).replace(/\\/g, '/');
      if (relPath.toLowerCase() === targetLowerPath) continue;

      try {
        const cached = this.loadDoc(fullPath);
        cached.linkText ??= cached.content
          .replace(/```[\s\S]*?```/g, '')
          .replace(/`[^`\n]+`/g, '')
          .toLowerCase();
        const withoutCode = cached.linkText;
        let matched = false;

        // Check [[slug]] references
        const wikiLinkRe = /\[\[([^\]|\n]+)(?:\|[^\]\n]+)?\]\]/g;
        let m: RegExpExecArray | null;
        while ((m = wikiLinkRe.exec(withoutCode)) !== null) {
          const ref = m[1].trim().toLowerCase();
          if (ref === targetLowerSlug || ref === targetStem || ref === targetLowerPath.replace(/\.md$/, '')) {
            matched = true;
            break;
          }
        }

        // Check standard markdown links to the target .md file
        if (!matched && withoutCode.includes(targetLowerPath)) {
          matched = true;
        }

        if (matched) {
          const meta = cached.meta;
          backlinks.push({
            path: relPath,
            slug: meta.slug,
            title: meta.title,
          });
        }
      } catch {
        // ignore unreadable file
      }
    }

    return backlinks.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
  }

  getSlugMap(): Record<string, string> {
    const map: Record<string, string> = {};
    const files = this.collectMarkdownFiles(this.wikiDir);
    this.pruneCache(files);
    for (const fullPath of files) {
      const relPath = path.relative(this.wikiDir, fullPath).replace(/\\/g, '/');
      const stem = path.basename(relPath, '.md');
      const { slug } = this.extractMeta(fullPath, path.basename(relPath));
      map[stem.toLowerCase()] = relPath;
      map[slug.toLowerCase()] = relPath;
      map[relPath.replace(/\.md$/i, '').toLowerCase()] = relPath;
    }
    return map;
  }

  getTree(): TreeNode[] {
    if (!fs.existsSync(this.wikiDir)) {
      return [];
    }

    const walk = (dirPath: string): TreeNode[] => {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      const nodes: TreeNode[] = [];

      for (const entry of entries) {
        if (entry.name.startsWith('.') && entry.name !== '.md') continue;
        if (IGNORED_DIRS.has(entry.name)) continue;

        const fullPath = path.join(dirPath, entry.name);
        const relPath = path.relative(this.wikiDir, fullPath).replace(/\\/g, '/');

        if (entry.isDirectory()) {
          const children = walk(fullPath);
          if (children.length > 0 || relPath === 'topics') {
            nodes.push({
              name: entry.name,
              title: entry.name === 'topics' ? '知识主题 (topics)' : entry.name,
              path: relPath,
              type: 'folder',
              children,
            });
          }
        } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
          const stat = fs.statSync(fullPath);
          const meta = this.extractMeta(fullPath, entry.name);
          nodes.push({
            name: entry.name,
            slug: meta.slug,
            title: meta.title,
            description: meta.frontmatter.description,
            tags: meta.frontmatter.tags,
            hasConflict: meta.hasConflict,
            path: relPath,
            type: 'file',
            updatedAt: stat.mtime.toISOString(),
            cover: this.resolveCover(relPath, meta.coverRaw),
            term: meta.term,
            card: isCardNote(relPath, meta.frontmatter.tags) ? this.cardInfo(relPath, this.loadDoc(fullPath)) : undefined,
          });
        }
      }

      return nodes.sort((a, b) => {
        if (a.path === '_index.md') return -1;
        if (b.path === '_index.md') return 1;
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return a.title.localeCompare(b.title, 'zh-CN');
      });
    };

    return walk(this.wikiDir);
  }

  /** Paths of the cards that say they belong to `set`, in the order they give. */
  cardsInSet(set: string | undefined): string[] {
    if (!set) return [];
    return this.collectMarkdownFiles(this.wikiDir)
      .map((full) => ({
        path: path.relative(this.wikiDir, full).replace(/\\/g, '/'),
        fm: this.extractMeta(full, path.basename(full)).frontmatter,
      }))
      .filter((c) => c.fm.set === set && isCardNote(c.path, c.fm.tags))
      .sort((a, b) => (a.fm.order ?? Infinity) - (b.fm.order ?? Infinity) || a.path.localeCompare(b.path))
      .map((c) => c.path);
  }

  readDocument(relPath: string): WikiDocument {
    const normalized = this.normalizeDocPath(relPath);
    const fullPath = this.resolveSafePath(normalized);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      throw new WikiError(`Document not found: ${normalized}`, 404, 'not_found');
    }
    const cached = this.loadDoc(fullPath);
    const { content, meta } = cached;
    return {
      path: normalized,
      slug: meta.slug,
      title: meta.title,
      frontmatter: meta.frontmatter,
      hasConflict: meta.hasConflict,
      backlinks: this.getBacklinks(normalized, meta.slug),
      content,
      version: contentVersion(content),
      updatedAt: new Date(cached.mtimeMs).toISOString(),
      size: cached.size,
    };
  }

  /**
   * Create or update a document.
   * - `createOnly`: fail with 409 `already_exists` instead of replacing an existing file.
   * - `baseVersion`: the `version` the caller last read; fail with 409 `version_conflict`
   *   if the file changed on disk since (e.g. an AI agent wrote to it meanwhile).
   * - neither: what is on disk is replaced, after going into the Git history if it is not there yet.
   */
  async writeDocument(
    relPath: string,
    content: string,
    commitMessage?: string,
    options: { createOnly?: boolean; baseVersion?: string } = {},
  ): Promise<{ doc: WikiDocument; committed: boolean; hash?: string }> {
    let candidate = this.normalizeRelPath(relPath);
    if (!candidate.toLowerCase().endsWith('.md')) {
      candidate += '.md';
    }
    const normalized = this.normalizeDocPath(candidate);
    const fullPath = this.resolveSafePath(normalized);
    const exists = fs.existsSync(fullPath);

    if (exists && options.createOnly) {
      throw new WikiError(`已存在同名笔记：${normalized}`, 409, 'already_exists');
    }
    if (exists && options.baseVersion) {
      const current = fs.readFileSync(fullPath, 'utf-8');
      if (contentVersion(current) !== options.baseVersion) {
        throw new WikiError(
          `${normalized} 在你编辑期间已被其他程序修改`,
          409,
          'version_conflict',
        );
      }
    } else if (exists) {
      await this.git.commitPaths([normalized], `wiki: ${normalized} 被覆盖前的版本`);
    }

    this.writeFileAtomic(fullPath, content);

    const doc = this.readDocument(normalized);
    const msg = commitMessage?.trim() || `wiki: 更新 ${doc.title} (${normalized})`;
    const commitRes = await this.git.commitAll(msg);
    return {
      doc,
      committed: commitRes.committed,
      hash: commitRes.hash,
    };
  }

  /** Write to a temp file and rename, so a crash mid-write cannot leave a half-written note. */
  private writeFileAtomic(fullPath: string, content: string): void {
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    const tmpPath = `${fullPath}.${process.pid}.${Date.now().toString(36)}.tmp`;
    try {
      fs.writeFileSync(tmpPath, content, 'utf-8');
      fs.renameSync(tmpPath, fullPath);
    } catch (err) {
      fs.rmSync(tmpPath, { force: true });
      throw err;
    }
    this.docCache.delete(fullPath);
  }

  /**
   * Write a document without committing, for callers that change several files and commit once
   * (e.g. the Dream organizer). Same atomic write and cache invalidation as `writeDocument`.
   */
  writeDocumentFile(relPath: string, content: string): void {
    this.writeFileAtomic(this.resolveSafePath(this.normalizeDocPath(relPath)), content);
  }

  /** Remove a document without committing; does nothing if it is already gone. */
  removeDocumentFile(relPath: string): void {
    const fullPath = this.resolveSafePath(this.normalizeDocPath(relPath));
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    this.docCache.delete(fullPath);
  }

  /**
   * Every lower-cased name a [[link]] can use for this note: its file stem, its frontmatter name
   * and its path without ".md" (the same keys getSlugMap resolves).
   */
  linkRefsOf(relPath: string, content?: string): string[] {
    const normalized = this.normalizeDocPath(relPath);
    const stem = path.basename(normalized, '.md');
    let slug = stem;
    try {
      const text = content ?? fs.readFileSync(this.resolveSafePath(normalized), 'utf-8');
      slug = this.parseMeta(text, path.basename(normalized)).slug;
    } catch {
      // missing file: the stem and path still identify it
    }
    return [...new Set([stem, slug, normalized.replace(/\.md$/i, '')].map((r) => r.toLowerCase()))];
  }

  /**
   * Rewrite [[old]] links across the wiki using `mapping` (lower-cased ref -> new slug), without
   * committing. Code blocks are left alone. Returns the files changed and the links rewritten.
   */
  repointWikiLinks(mapping: Map<string, string>): { files: string[]; links: number } {
    const files: string[] = [];
    let links = 0;
    if (mapping.size === 0) return { files, links };
    for (const fullPath of this.collectMarkdownFiles(this.wikiDir)) {
      const { text, count } = rewriteWikiLinks(this.loadDoc(fullPath).content, mapping);
      if (count === 0) continue;
      this.writeFileAtomic(fullPath, text);
      files.push(path.relative(this.wikiDir, fullPath).replace(/\\/g, '/'));
      links += count;
    }
    return { files, links };
  }

  async deleteDocument(relPath: string): Promise<void> {
    const normalized = this.normalizeDocPath(relPath);
    if (normalized.toLowerCase() === '_index.md') {
      throw new WikiError('Cannot delete _index.md', 400, 'protected_doc');
    }
    const fullPath = this.resolveSafePath(normalized);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      throw new WikiError(`Document not found: ${normalized}`, 404, 'not_found');
    }
    // The history is where a deleted note can be found again, so it has to be in there
    await this.git.commitPaths([normalized], `wiki: ${normalized} 删除前的版本`);
    fs.unlinkSync(fullPath);
    this.docCache.delete(fullPath);
    await this.git.commitAll(`wiki: 删除 ${normalized}`);
  }

  private collectMarkdownFiles(dirPath: string): string[] {
    if (!fs.existsSync(dirPath)) return [];
    const results: string[] = [];
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        results.push(...this.collectMarkdownFiles(full));
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        results.push(full);
      }
    }
    return results;
  }

  search(query: string, tagFilter?: string): SearchResult[] {
    const q = query.trim().toLowerCase();
    const tagQ = tagFilter?.trim().toLowerCase() || '';
    if (!q && !tagQ) return [];

    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const files = this.collectMarkdownFiles(this.wikiDir);
    const results: SearchResult[] = [];

    for (const fullPath of files) {
      const relPath = path.relative(this.wikiDir, fullPath).replace(/\\/g, '/');
      let content: string;
      let meta: DocMeta;
      try {
        ({ content, meta } = this.loadDoc(fullPath));
      } catch {
        continue; // file vanished or is unreadable: skip it instead of failing the search
      }
      const docTags = (meta.frontmatter.tags || []).map((t) => t.toLowerCase());

      if (tagQ && !docTags.includes(tagQ)) {
        continue;
      }

      const lowerTitle = meta.title.toLowerCase();
      const lowerSlug = meta.slug.toLowerCase();
      const lowerDesc = (meta.frontmatter.description || '').toLowerCase();
      const lowerPath = relPath.toLowerCase();
      const lines = content.split(/\r?\n/);

      let score = tagQ ? 10 : 0;
      let lineHits = 0;
      const matches: Array<{ line: number; snippet: string }> = [];

      for (const term of terms) {
        if (lowerTitle.includes(term)) score += 10;
        if (lowerSlug.includes(term)) score += 8;
        if (lowerDesc.includes(term)) score += 6;
        if (docTags.some((t) => t.includes(term))) score += 7;
        if (lowerPath.includes(term)) score += 4;
      }

      if (terms.length > 0) {
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const lowerLine = line.toLowerCase();
          const hitCount = terms.reduce((acc, term) => (lowerLine.includes(term) ? acc + 1 : acc), 0);
          if (hitCount > 0) {
            lineHits += hitCount;
            if (matches.length < 4) {
              const trimmed = line.trim();
              matches.push({
                line: i + 1,
                snippet: trimmed.length > 140 ? `${trimmed.slice(0, 140)}…` : trimmed,
              });
            }
          }
        }
      }

      // However often a long note repeats a word, that counts no more than having it in the title:
      // the card about it should not come after every long note that mentions it
      score += Math.min(10, lineHits * 2);

      const fullLower = `${lowerTitle}\n${lowerSlug}\n${lowerDesc}\n${docTags.join(' ')}\n${lowerPath}\n${content.toLowerCase()}`;
      const allMatched = terms.every((t) => fullLower.includes(t));

      if (allMatched && score > 0) {
        results.push({
          path: relPath,
          slug: meta.slug,
          title: meta.title,
          description: meta.frontmatter.description,
          tags: meta.frontmatter.tags,
          hasConflict: meta.hasConflict,
          score,
          matches,
        });
      }
    }

    return results.sort((a, b) => b.score - a.score).slice(0, 30);
  }

  async saveAsset(
    topicSlug: string,
    filename: string,
    base64Data?: string,
    options?: { textContent?: string; overwritePath?: string },
  ): Promise<{ assetRelPath: string; url: string }> {
    let assetRelPath: string;

    if (options?.overwritePath) {
      const normalized = this.normalizeRelPath(options.overwritePath);
      if (!normalized.startsWith('assets/') || !/\.excalidraw\.svg$/i.test(normalized)) {
        throw new WikiError(
          'Only .excalidraw.svg files inside assets/ can be overwritten',
          400,
          'invalid_asset_path',
        );
      }
      assetRelPath = normalized;
    } else {
      assetRelPath = this.newAssetPath(topicSlug, filename);
    }

    const fullPath = this.resolveSafePath(assetRelPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });

    if (typeof options?.textContent === 'string') {
      fs.writeFileSync(fullPath, options.textContent, 'utf-8');
    } else if (base64Data) {
      const cleanBase64 = base64Data.replace(/^data:[^;]+;base64,/, '');
      fs.writeFileSync(fullPath, Buffer.from(cleanBase64, 'base64'));
    } else {
      throw new Error('Missing asset payload');
    }

    const commitMsg = options?.overwritePath
      ? `wiki: 更新白板图 ${assetRelPath}`
      : `wiki: 保存资源 ${assetRelPath}`;
    await this.git.commitAll(commitMsg);

    return {
      assetRelPath,
      url: `/wiki-assets/${assetRelPath}`,
    };
  }

  /** A fresh name under assets/<topic>/ for an uploaded file. */
  private newAssetPath(topicSlug: string, filename: string): string {
    const isExcalidrawSvg = filename.toLowerCase().endsWith('.excalidraw.svg');
    const plainExt = path.extname(filename).toLowerCase() || '.png';
    // Assets are served from the app's own origin: only pictures and films may be stored,
    // never something a browser would open as a page (.html etc.).
    if (!isExcalidrawSvg && !ASSET_EXTENSIONS.has(plainExt)) {
      throw new WikiError(`不支持的文件类型：${plainExt}`, 400, 'invalid_asset_type');
    }
    const ext = isExcalidrawSvg ? '.excalidraw.svg' : plainExt;
    const rawBase = isExcalidrawSvg
      ? filename.slice(0, -'.excalidraw.svg'.length)
      : path.basename(filename, path.extname(filename));
    const baseName = toSafeSegment(rawBase, 'diagram');
    return `assets/${toSafeSegment(topicSlug, 'misc')}/${baseName}-${Date.now().toString(36)}${ext}`;
  }

  /**
   * Store an uploaded picture or film, streamed to disk (a film does not fit in a JSON body).
   * Nothing is committed here: the card that shows the file is saved right after, and that commit
   * takes both. With `coverOf`, the upload becomes the cover of a film already stored: the JPEG
   * beside it under the same name.
   */
  async saveUpload(
    topicSlug: string,
    filename: string,
    data: Readable,
    options: { coverOf?: string } = {},
  ): Promise<{ assetRelPath: string; url: string }> {
    let assetRelPath: string;
    if (options.coverOf) {
      const film = this.normalizeRelPath(options.coverOf);
      if (!film.startsWith('assets/') || !isVideoPath(film) || !this.isFile(film)) {
        throw new WikiError(`没有这段视频：${options.coverOf}`, 400, 'invalid_asset_path');
      }
      assetRelPath = posterPathFor(film);
    } else {
      assetRelPath = this.newAssetPath(topicSlug, filename);
    }

    const fullPath = this.resolveSafePath(assetRelPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    const partial = `${fullPath}.${process.pid}.tmp`;
    let bytes = 0;
    const counted = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        if (bytes <= MAX_UPLOAD_BYTES) done(null, chunk);
        else done(new WikiError(`文件超过 ${formatBytes(MAX_UPLOAD_BYTES)}，先压缩一下再放进来`, 413, 'asset_too_large'));
      },
    });
    try {
      await pipeline(data, counted, fs.createWriteStream(partial));
      if (bytes === 0) throw new WikiError('文件是空的', 400, 'empty_asset');
      fs.renameSync(partial, fullPath);
    } catch (err) {
      fs.rmSync(partial, { force: true });
      throw err;
    }
    return { assetRelPath, url: `/wiki-assets/${assetRelPath}` };
  }

  getStats(): WikiStats {
    const stats: WikiStats = { totalDocs: 0, totalCards: 0, totalNotes: 0, written: 0, totalAssets: 0, wikiDir: this.wikiDir };
    for (const full of this.collectMarkdownFiles(this.wikiDir)) {
      const relPath = path.relative(this.wikiDir, full).replace(/\\/g, '/');
      const { tags, source } = this.extractMeta(full, path.basename(full)).frontmatter;
      stats.totalDocs++;
      if (relPath === '_index.md') continue;
      if (isCardNote(relPath, tags)) stats.totalCards++;
      else stats.totalNotes++;
      if (source !== STARTER_SOURCE) stats.written++;
    }
    const assetsDir = path.join(this.wikiDir, 'assets');
    const countFiles = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) countFiles(full);
        else stats.totalAssets++;
      }
    };
    countFiles(assetsDir);
    return stats;
  }
}

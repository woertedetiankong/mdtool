/**
 * Pure helpers for checking and rewriting note content during the Dream organizer run.
 * They follow knowledge-wiki's organizer rules: a merge carries every fact across (checked here
 * for the parts a model is most likely to drop silently), and links to a merged-away note are
 * repointed to the note that took its content.
 */

/** Indentation and blockquote markers at the start of a line. */
const LINE_PREFIX = /^(?:[ \t]*>)*[ \t]*/;

/** Compare text by its content lines, ignoring indentation, quote markers and blank lines. */
function normalizeLines(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(LINE_PREFIX, '').replace(/\s+/g, ' ').trimEnd())
    .filter(Boolean);
}

/** Bodies of the fenced code blocks (``` or ~~~) in a document, with their language. */
function fencedBodies(markdown: string): Array<{ lang: string; body: string }> {
  const out: Array<{ lang: string; body: string }> = [];
  let open: { ch: string; len: number; lang: string } | null = null;
  let buf: string[] = [];
  for (const raw of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.replace(LINE_PREFIX, '');
    if (!open) {
      const m = line.match(/^(`{3,}|~{3,})[ \t]*([^\s`]*)/);
      if (m) {
        open = { ch: m[1][0], len: m[1].length, lang: m[2].toLowerCase() };
        buf = [];
      }
      continue;
    }
    const close = line.match(/^(`{3,}|~{3,})[ \t]*$/);
    if (close && close[1][0] === open.ch && close[1].length >= open.len) {
      out.push({ lang: open.lang, body: buf.join('\n') });
      open = null;
      continue;
    }
    buf.push(line);
  }
  return out;
}

/** Remove fenced code blocks and inline code, so links shown as code examples are left alone. */
function withoutCode(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '').replace(/`[^`\n]+`/g, '');
}

const WIKI_LINK = /\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g;

/** Lower-cased targets of the [[links]] in a note, code excluded. */
export function wikiLinkRefs(markdown: string): Set<string> {
  const refs = new Set<string>();
  for (const m of withoutCode(markdown).matchAll(WIKI_LINK)) refs.add(m[1].trim().toLowerCase());
  return refs;
}

/** An image is identified by its path under assets/ (or its file name), so a moved note still matches. */
function imageKeys(markdown: string): Set<string> {
  const keys = new Set<string>();
  for (const m of markdown.matchAll(/!\[[^\]]*\]\(\s*<?([^)\s>]+)/g)) {
    let src = m[1].split(/[?#]/)[0];
    try {
      src = decodeURI(src);
    } catch {
      // keep the raw form
    }
    const idx = src.lastIndexOf('assets/');
    keys.add((idx >= 0 ? src.slice(idx) : src.split('/').pop() || src).toLowerCase());
  }
  return keys;
}

/** CONFLICT marks and dated notes in callouts / quotes: the history a merge must keep. */
function historyLines(markdown: string): string[] {
  const lines: string[] = [];
  for (const raw of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const isQuote = /^[ \t]*>/.test(raw);
    if (/CONFLICT/.test(raw) || (isQuote && /\d{4}-\d{2}-\d{2}/.test(raw))) {
      const norm = normalizeLines(raw)[0];
      if (norm) lines.push(norm);
    }
  }
  return lines;
}

const clip = (text: string, max = 40) => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * List what the source notes hold that `result` no longer does: code blocks and diagrams, images,
 * CONFLICT marks and dated history notes, and [[links]] (except links among `ignoreRefs`, the notes
 * being merged into each other). Indentation and quote markers are ignored when comparing.
 */
export function findLostContent(
  sources: string[],
  result: string,
  ignoreRefs: Set<string> = new Set(),
): string[] {
  const lost: string[] = [];
  const resultText = normalizeLines(result).join('\n');
  const resultLines = new Set(normalizeLines(result));
  const resultImages = imageKeys(result);
  const resultRefs = wikiLinkRefs(result);
  const seen = new Set<string>();
  const once = (key: string, message: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    lost.push(message);
  };

  for (const source of sources) {
    for (const block of fencedBodies(source)) {
      const body = normalizeLines(block.body).join('\n');
      if (body && !resultText.includes(body)) {
        const first = normalizeLines(block.body)[0] || '';
        once(`code:${body}`, `代码块/图表 \`${block.lang || 'text'}\`（${clip(first)}）`);
      }
    }
    for (const key of imageKeys(source)) {
      if (!resultImages.has(key)) once(`img:${key}`, `图片 ${key}`);
    }
    for (const line of historyLines(source)) {
      if (!resultLines.has(line)) once(`hist:${line}`, `冲突/演进记录「${clip(line)}」`);
    }
    for (const ref of wikiLinkRefs(source)) {
      if (!ignoreRefs.has(ref) && !resultRefs.has(ref)) once(`ref:${ref}`, `内链 [[${ref}]]`);
    }
  }
  return lost;
}

/**
 * Rewrite [[old]] and [[old|label]] links whose target is a key of `mapping` (lower-cased) to the
 * mapped slug, keeping the label. Fenced code blocks and inline code are left untouched.
 */
export function rewriteWikiLinks(
  markdown: string,
  mapping: Map<string, string>,
): { text: string; count: number } {
  let count = 0;
  const rewrite = (part: string) =>
    part.replace(WIKI_LINK, (match, ref: string, label?: string) => {
      const target = mapping.get(ref.trim().toLowerCase());
      if (!target) return match;
      count++;
      return label ? `[[${target}|${label}]]` : `[[${target}]]`;
    });
  const text = markdown
    .split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g)
    .map((seg, i) =>
      i % 2 === 1
        ? seg
        : seg
            .split(/(`[^`\n]+`)/g)
            .map((part, j) => (j % 2 === 1 ? part : rewrite(part)))
            .join(''),
    )
    .join('');
  return { text, count };
}

/**
 * Add `lines` at the end of the section under `heading` in _index.md (creating it at the end of
 * the file when missing). Nothing else in the file changes; lines already present are not repeated.
 */
export function addIndexLines(index: string, heading: string, lines: string[]): string {
  const eol = index.includes('\r\n') ? '\r\n' : '\n';
  const rows = index.split(/\r?\n/);
  const fresh = lines.filter((l) => !rows.includes(l));
  if (fresh.length === 0) return index;
  const at0 = rows.findIndex((r) => r.trim() === heading);
  if (at0 < 0) {
    const sep = index === '' ? '' : index.endsWith('\n') ? (index.trim() ? eol : '') : eol + eol;
    return `${index}${sep}${heading}${eol}${eol}${fresh.join(eol)}${eol}`;
  }
  let end = rows.length;
  for (let i = at0 + 1; i < rows.length; i++) {
    if (/^#{1,2}\s/.test(rows[i])) {
      end = i;
      break;
    }
  }
  let at = at0 + 1;
  for (let i = at0 + 1; i < end; i++) if (rows[i].trim()) at = i + 1;
  const insert = at === at0 + 1 ? ['', ...fresh] : [...fresh];
  if (at < rows.length && at === end) insert.push('');
  rows.splice(at, 0, ...insert);
  return rows.join(eol);
}

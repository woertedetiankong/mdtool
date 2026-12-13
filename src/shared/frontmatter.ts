/**
 * Frontmatter parsing shared by the server and the web client, so both agree on
 * what a document's metadata is.
 */
export interface DocFrontmatter {
  name?: string;
  description?: string;
  tags?: string[];
  updated?: string;
  source?: string;
  /** `shared` for a note received from someone else (written by the importer, never by the sender). */
  origin?: string;
  /** Signature the sender typed, or 未署名. */
  shared_from?: string;
  /** Day the note was saved into this wiki (YYYY-MM-DD). */
  shared_received?: string;
}

function unquote(value: string): string {
  const val = value.trim();
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
  ) {
    return val.slice(1, -1);
  }
  return val;
}

/** A double-quoted value written by the importer is JSON-escaped (\" and \\); read it back as such. */
function unquoteJson(raw: string, fallback: string): string {
  const val = raw.trim();
  if (val.length >= 2 && val.startsWith('"') && val.endsWith('"')) {
    try {
      const parsed = JSON.parse(val) as unknown;
      if (typeof parsed === 'string') return parsed;
    } catch {
      // not JSON: keep the plain unquoted text
    }
  }
  return fallback;
}

function cleanTag(raw: string): string {
  return raw.trim().replace(/^["'`]|["'`]$/g, '').trim();
}

/**
 * The frontmatter block at the very start of a note: `---`, its lines (possibly none), `---`.
 * An empty block (`---` directly followed by `---`) is a block too, so a later horizontal rule
 * can never be mistaken for its end. Group 1 is the text between the two lines, if any.
 */
export const FRONTMATTER_RE = /^---[ \t]*\r?\n(?:---|([\s\S]*?)\r?\n---)[ \t]*(?:\r?\n|$)/;

/**
 * Lightweight zero-dependency YAML frontmatter parser for wiki docs.
 * Supports `key: value`, inline arrays (`tags: [a, b]`), block lists
 * (`tags:` followed by `- a` lines) and folded/literal scalars (`description: >`).
 */
export function parseFrontmatter(content: string): {
  frontmatter: DocFrontmatter;
  body: string;
} {
  const match = content.match(FRONTMATTER_RE);
  if (!match) {
    return { frontmatter: {}, body: content };
  }

  const lines = (match[1] ?? '').split(/\r?\n/);
  const body = content.slice(match[0].length);
  const fm: DocFrontmatter = {};

  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    let raw = kv[2].trim();

    // Lines that belong to this key: indented continuation lines or `- item` entries
    const nested: string[] = [];
    while (i + 1 < lines.length && /^(\s+\S|\s*-\s|\s*-$|\s*$)/.test(lines[i + 1])) {
      if (/^[a-zA-Z0-9_-]+\s*:/.test(lines[i + 1])) break;
      nested.push(lines[i + 1]);
      i++;
    }

    if (key === 'tags') {
      if (raw) {
        fm.tags = raw
          .replace(/^\[/, '')
          .replace(/\]$/, '')
          .split(/[,，]/)
          .map(cleanTag)
          .filter(Boolean);
      } else {
        fm.tags = nested
          .map((line) => line.match(/^\s*-\s*(.*)$/)?.[1] ?? '')
          .map(cleanTag)
          .filter(Boolean);
      }
      continue;
    }

    if (/^[>|][+-]?$/.test(raw)) {
      const joiner = raw.startsWith('|') ? '\n' : ' ';
      raw = nested
        .map((line) => line.trim())
        .filter(Boolean)
        .join(joiner);
    }
    // A double-quoted value may carry JSON escapes (\" and \\), as the importer writes them
    const val = unquoteJson(raw, unquote(raw));

    if (key === 'name') fm.name = val;
    else if (key === 'description') fm.description = val;
    else if (key === 'updated') fm.updated = val;
    else if (key === 'source') fm.source = val;
    else if (key === 'origin') fm.origin = val;
    else if (key === 'shared_from') fm.shared_from = val;
    else if (key === 'shared_received') fm.shared_received = val;
  }

  return { frontmatter: fm, body };
}

/**
 * True when the body carries an unresolved CONFLICT marker written by the /wiki skill
 * (`> [!WARNING] CONFLICT ...` or an upper-case `CONFLICT:` / `CONFLICT (` label).
 * Ordinary prose such as "merge conflict: ..." must not count.
 */
export function detectConflictMarker(body: string): boolean {
  const withoutCode = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]+`/g, '');
  return /\[!WARNING\]\s*CONFLICT/i.test(withoutCode) || /\bCONFLICT\s*[:(（]/.test(withoutCode);
}

/** Local calendar date as YYYY-MM-DD (not UTC, so early-morning edits keep today's date). */
export function localDateString(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

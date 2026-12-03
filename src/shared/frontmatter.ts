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

function cleanTag(raw: string): string {
  return raw.trim().replace(/^["'`]|["'`]$/g, '').trim();
}

/**
 * Lightweight zero-dependency YAML frontmatter parser for wiki docs.
 * Supports `key: value`, inline arrays (`tags: [a, b]`), block lists
 * (`tags:` followed by `- a` lines) and folded/literal scalars (`description: >`).
 */
export function parseFrontmatter(content: string): {
  frontmatter: DocFrontmatter;
  body: string;
} {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) {
    return { frontmatter: {}, body: content };
  }

  const lines = match[1].split(/\r?\n/);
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
    const val = unquote(raw);

    if (key === 'name') fm.name = val;
    else if (key === 'description') fm.description = val;
    else if (key === 'updated') fm.updated = val;
    else if (key === 'source') fm.source = val;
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

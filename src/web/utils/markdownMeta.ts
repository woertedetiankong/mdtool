import type { DocFrontmatter } from '../types';

export function parseFrontmatterClient(markdown: string): {
  frontmatter: DocFrontmatter;
  body: string;
} {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) {
    return { frontmatter: {}, body: markdown };
  }

  const rawYaml = match[1];
  const body = markdown.slice(match[0].length);
  const fm: DocFrontmatter = {};

  for (const line of rawYaml.split(/\r?\n/)) {
    const kv = line.match(/^\s*([a-zA-Z0-9_-]+)\s*:\s*(.*)\s*$/);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    let val = kv[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key === 'name') fm.name = val;
    else if (key === 'description') fm.description = val;
    else if (key === 'updated') fm.updated = val;
    else if (key === 'source') fm.source = val;
    else if (key === 'tags') {
      const cleaned = val.replace(/^\[/, '').replace(/\]$/, '');
      fm.tags = cleaned
        .split(/[,，]/)
        .map((s) => s.trim().replace(/^["'`]|["'`]$/g, ''))
        .filter(Boolean);
    }
  }

  return { frontmatter: fm, body };
}

/**
 * Strip HTML comments (such as `<!-- mdtool-origin-mermaid:... -->`) outside fenced code blocks
 * and inline code spans, since ReactMarkdown escapes raw HTML by default instead of hiding comments.
 */
export function stripHtmlComments(markdown: string): string {
  const segments = markdown.split(/(```[\s\S]*?```)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg; // inside fenced code block
      const inlineParts = seg.split(/(`[^`\n]+`)/g);
      return inlineParts
        .map((part, i) => {
          if (i % 2 === 1) return part; // inside inline code
          return part
            .replace(/^[ \t]*<!--[\s\S]*?-->[ \t]*\r?\n?/gm, '')
            .replace(/<!--[\s\S]*?-->/g, '');
        })
        .join('');
    })
    .join('');
}

/**
 * Convert [[slug]] or [[slug|label]] outside fenced code blocks & inline code into standard markdown links
 * using the `wikilink:` scheme so ReactMarkdown renders them as clickable internal links.
 */
export function preprocessWikiLinks(markdown: string): string {
  // Split by fenced code blocks first so we never touch code
  const segments = markdown.split(/(```[\s\S]*?```)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg; // inside fenced code block
      // Split by inline code spans
      const inlineParts = seg.split(/(`[^`\n]+`)/g);
      return inlineParts
        .map((part, i) => {
          if (i % 2 === 1) return part; // inside inline code
          return part.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_m, slug: string, label?: string) => {
            const cleanSlug = slug.trim();
            const display = (label || cleanSlug).trim();
            return `[${display}](wikilink:${encodeURIComponent(cleanSlug)})`;
          });
        })
        .join('');
    })
    .join('');
}

export interface TocHeading {
  id: string;
  level: 2 | 3;
  text: string;
}

/**
 * Extract ordered H2/H3 headings outside fenced code blocks for the floating Table of Contents.
 */
export function extractTocHeadings(markdown: string): TocHeading[] {
  const { body } = parseFrontmatterClient(markdown);
  const withoutCode = body.replace(/```[\s\S]*?```/g, '');
  const headings: TocHeading[] = [];
  let idx = 0;

  for (const line of withoutCode.split(/\r?\n/)) {
    const match = line.match(/^(#{2,3})\s+(.+?)\s*#*$/);
    if (!match) continue;
    const level = match[1].length as 2 | 3;
    const cleanText = match[2]
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim();
    if (cleanText) {
      headings.push({
        id: `md-heading-${idx++}`,
        level,
        text: cleanText,
      });
    }
  }
  return headings;
}

/**
 * Locate and rewrite fenced code blocks (```lang ... ```) in raw markdown.
 *
 * The scanner follows CommonMark fence rules (backtick or tilde fences, a closing fence must use
 * the same character and be at least as long, nothing opens inside an open fence), so the N-th
 * `mermaid` block here is the N-th one the renderer shows — including documents that nest a
 * ```mermaid example inside a longer ````markdown fence.
 */
export interface FencedBlock {
  /** Lower-cased first word of the info string, e.g. "mermaid". */
  lang: string;
  /** Offset of the first character of the opening fence line. */
  start: number;
  /** Offset just past the closing fence line (without its trailing newline). */
  end: number;
  /** Offset where the body starts (the line after the opening fence). */
  bodyStart: number;
  /** Offset where the body ends (start of the closing fence line, or end of text). */
  bodyEnd: number;
  /** Body text with the block's indentation / blockquote prefix removed from each line. */
  body: string;
  /** Indentation / blockquote prefix shared by the block's lines. */
  prefix: string;
  /** False when the document ends before a closing fence. */
  closed: boolean;
}

const OPEN_FENCE = /^((?:[ \t]*>)*[ \t]*)(`{3,}|~{3,})[ \t]*([^\s`]*)([^\n]*)$/;

function stripPrefix(line: string, prefix: string): string {
  if (!prefix) return line;
  if (line.startsWith(prefix)) return line.slice(prefix.length);
  // Tolerate lines that carry less of the prefix (e.g. a blank line inside a quoted block)
  const loose = line.match(/^(?:[ \t]*>)*[ \t]*/)?.[0] ?? '';
  return line.slice(Math.min(loose.length, prefix.length));
}

export function findFencedBlocks(markdown: string): FencedBlock[] {
  const blocks: FencedBlock[] = [];
  let offset = 0;
  let open:
    | { fenceChar: string; fenceLen: number; lang: string; start: number; bodyStart: number; prefix: string }
    | null = null;
  let bodyLines: string[] = [];

  const lines = markdown.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const lineStart = offset;
    offset += rawLine.length + 1; // +1 for the "\n" consumed by split

    if (!open) {
      const m = line.match(OPEN_FENCE);
      if (!m) continue;
      // A backtick fence's info string may not contain backticks (that would be inline code)
      if (m[2][0] === '`' && m[4].includes('`')) continue;
      open = {
        fenceChar: m[2][0],
        fenceLen: m[2].length,
        lang: m[3].toLowerCase(),
        start: lineStart,
        bodyStart: Math.min(offset, markdown.length),
        prefix: m[1],
      };
      bodyLines = [];
      continue;
    }

    const inner = stripPrefix(line, open.prefix);
    const closing = inner.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/);
    if (closing && closing[1][0] === open.fenceChar && closing[1].length >= open.fenceLen) {
      blocks.push({
        lang: open.lang,
        start: open.start,
        end: lineStart + line.length,
        bodyStart: open.bodyStart,
        bodyEnd: lineStart,
        body: bodyLines.join('\n'),
        prefix: open.prefix,
        closed: true,
      });
      open = null;
      continue;
    }
    bodyLines.push(inner);
  }

  if (open) {
    blocks.push({
      lang: open.lang,
      start: open.start,
      end: markdown.length,
      bodyStart: open.bodyStart,
      bodyEnd: markdown.length,
      body: bodyLines.join('\n'),
      prefix: open.prefix,
      closed: false,
    });
  }
  return blocks;
}

const sameCode = (a: string, b: string) =>
  a.replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim();

/**
 * Find the `index`-th fenced block of a language. When `expectedCode` is given (the code the
 * user was actually looking at), it must match: otherwise we look for the one block that does,
 * and refuse to guess rather than edit the wrong diagram.
 */
export function locateFencedBlock(
  markdown: string,
  lang: string,
  index: number,
  expectedCode?: string,
): FencedBlock {
  const candidates = findFencedBlocks(markdown).filter((b) => b.lang === lang);
  const byIndex = candidates[index];
  if (byIndex && (expectedCode === undefined || sameCode(byIndex.body, expectedCode))) {
    return byIndex;
  }
  if (expectedCode !== undefined) {
    const matches = candidates.filter((b) => sameCode(b.body, expectedCode));
    if (matches.length === 1) return matches[0];
  }
  throw new Error(`未能在源文件中定位第 ${index + 1} 个 ${lang} 代码块，请改用「编辑」模式手动修改`);
}

function withPrefix(text: string, prefix: string): string {
  if (!prefix) return text;
  return text
    .split('\n')
    .map((line) => `${prefix}${line}`)
    .join('\n');
}

function replaceBlockBody(markdown: string, block: FencedBlock, newCode: string): string {
  const body = `${withPrefix(newCode.trim(), block.prefix)}\n`;
  if (block.closed) {
    return markdown.slice(0, block.bodyStart) + body + markdown.slice(block.bodyEnd);
  }
  // Unclosed fence at the end of the document: rewrite the body and close it properly
  const head = markdown.slice(0, block.bodyStart);
  const fence = head.slice(block.start).match(OPEN_FENCE)?.[2] ?? '```';
  return `${head}${head.endsWith('\n') ? '' : '\n'}${body}${block.prefix}${fence}\n`;
}

/** Replace the N-th fenced mermaid code block in a markdown document. */
export function replaceMermaidBlock(
  markdown: string,
  targetIndex: number,
  newCode: string,
  expectedCode?: string,
): string {
  return replaceBlockBody(
    markdown,
    locateFencedBlock(markdown, 'mermaid', targetIndex, expectedCode),
    newCode,
  );
}

/** Replace the N-th fenced svg code block in a markdown document. */
export function replaceSvgBlock(
  markdown: string,
  targetIndex: number,
  newCode: string,
  expectedCode?: string,
): string {
  return replaceBlockBody(
    markdown,
    locateFencedBlock(markdown, 'svg', targetIndex, expectedCode),
    newCode,
  );
}

export function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary);
}

export function fromBase64Utf8(b64: string): string {
  const binary = atob(b64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Replace or append after the N-th fenced mermaid code block in a markdown document.
 * When replacing, stores the original Mermaid source in an invisible HTML comment so users can
 * 1-click restore anytime.
 */
export function updateMermaidWithWhiteboard(
  markdown: string,
  targetIndex: number,
  imageMarkdown: string,
  replaceBlock: boolean,
  expectedCode?: string,
): string {
  const block = locateFencedBlock(markdown, 'mermaid', targetIndex, expectedCode);
  const image = `${block.prefix}${imageMarkdown}`;
  if (!replaceBlock) {
    const blankLine = block.prefix.trimEnd();
    return `${markdown.slice(0, block.end)}\n${blankLine}\n${image}${markdown.slice(block.end)}`;
  }
  const encoded = toBase64Utf8(block.body.trim());
  return (
    markdown.slice(0, block.start) +
    `${image}\n${block.prefix}<!-- mdtool-origin-mermaid:${encoded} -->` +
    markdown.slice(block.end)
  );
}

/** Map of whiteboard image src -> original Mermaid source stored next to it. */
export function extractOriginMermaidMap(markdown: string): Record<string, string> {
  const map: Record<string, string> = {};
  const regex =
    /!\[[^\]]*\]\(([^)]+\.excalidraw\.svg(?:\?[^)]*)?)\)\s*\r?\n[ \t>]*<!--\s*mdtool-origin-mermaid:([A-Za-z0-9+/=]+)\s*-->/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(markdown)) !== null) {
    try {
      map[m[1]] = fromBase64Utf8(m[2]);
    } catch {
      // ignore invalid base64
    }
  }
  return map;
}

/** Restore the original Mermaid code block from a whiteboard image + hidden origin comment. */
export function restoreMermaidFromWhiteboard(
  markdown: string,
  rawImageSrc: string,
  originalMermaid: string,
): string {
  const escapedSrc = rawImageSrc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Capture the indentation / blockquote prefix of the image line: inside a list or a quote the
  // restored block needs it on every line, or the fence breaks out and swallows what follows.
  const pattern = new RegExp(
    `(^[ \\t>]*)?!\\[[^\\]]*\\]\\(${escapedSrc}\\)\\s*\\r?\\n[ \\t>]*<!--\\s*mdtool-origin-mermaid:[A-Za-z0-9+/=]+\\s*-->`,
    'im',
  );
  // Use a function so "$" sequences in the diagram source are inserted literally
  return markdown.replace(pattern, (_match, prefix: string | undefined) => {
    const p = prefix ?? '';
    return `${p}\`\`\`mermaid\n${withPrefix(originalMermaid.trim(), p)}\n${p}\`\`\``;
  });
}

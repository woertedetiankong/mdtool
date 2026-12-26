import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { marked, type Token, type Tokens } from 'marked';
import { resolveWikiRelativePath } from '../api';
import { isExplainerPath } from '../../shared/explainer';
import { isVideoPath, posterPathFor } from '../../shared/media';
import { buildMermaidConfig, loadMermaid, resetMermaidInit } from '../components/MermaidBlock';
import { sanitizeSvgCode } from '../components/SvgBlock';
import { parseFrontmatterClient, stripHtmlComments } from './markdownMeta';

const MAX_IMAGE_WIDTH_PX = 560;

interface RenderedDiagram {
  svgBytes: Uint8Array;
  pngBytes: Uint8Array;
  width: number;
  height: number;
}

function parseSvgDimensions(svgStr: string): { width: number; height: number } {
  const viewBoxMatch = svgStr.match(/viewBox=["']\s*([\d.-]+)\s+([\d.-]+)\s+([\d.]+)\s+([\d.]+)\s*["']/i);
  if (viewBoxMatch) {
    const w = parseFloat(viewBoxMatch[3]);
    const h = parseFloat(viewBoxMatch[4]);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  const wMatch = svgStr.match(/\bwidth=["']([\d.]+)(?:px)?["']/i);
  const hMatch = svgStr.match(/\bheight=["']([\d.]+)(?:px)?["']/i);
  const w = wMatch ? parseFloat(wMatch[1]) : 640;
  const h = hMatch ? parseFloat(hMatch[1]) : 360;
  return { width: w > 0 ? w : 640, height: h > 0 ? h : 360 };
}

function ensureSvgXmlns(svgStr: string, width: number, height: number): string {
  let out = svgStr.trim();
  if (!out.includes('xmlns="http://www.w3.org/2000/svg"')) {
    out = out.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  // Ensure explicit pixel width & height for reliable Word & Canvas rendering
  if (!/\bwidth=/.test(out.slice(0, out.indexOf('>')))) {
    out = out.replace('<svg', `<svg width="${Math.round(width)}" height="${Math.round(height)}"`);
  }
  return out;
}

async function svgToPngBytes(
  svgStr: string,
  width: number,
  height: number,
  scale = 3,
): Promise<Uint8Array> {
  const cleanSvg = ensureSvgXmlns(svgStr, width, height);
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('SVG 转 PNG 失败'));
    image.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0, width, height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas 导出 PNG 失败'))), 'image/png');
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Inline computed CSS styles directly onto SVG elements and strip <style> blocks
 * so Word / WPS SVG renderers (which ignore complex CSS selectors & @keyframes) render all lines & fills intact.
 */
function inlineMermaidStylesForWord(rawSvg: string): string {
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '-99999px';
  host.style.visibility = 'hidden';
  host.innerHTML = rawSvg;
  document.body.appendChild(host);

  try {
    const svgEl = host.querySelector('svg');
    if (!svgEl) return rawSvg;

    const shapeProps = [
      'fill',
      'stroke',
      'stroke-width',
      'stroke-dasharray',
      'stroke-linecap',
      'stroke-linejoin',
      'opacity',
      'fill-opacity',
      'stroke-opacity',
    ];
    const textProps = [
      'fill',
      'font-family',
      'font-size',
      'font-weight',
      'text-anchor',
      'dominant-baseline',
    ];

    const nodes = svgEl.querySelectorAll('path, rect, polygon, polyline, line, circle, ellipse, text, tspan');
    nodes.forEach((node) => {
      const cs = window.getComputedStyle(node);
      const isText = node.tagName.toLowerCase() === 'text' || node.tagName.toLowerCase() === 'tspan';
      const props = isText ? textProps : shapeProps;

      for (const prop of props) {
        const val = cs.getPropertyValue(prop).trim();
        if (!val || val === 'auto' || val === 'normal') continue;
        if (prop === 'stroke-dasharray' && val === 'none') continue;
        if (prop === 'opacity' && val === '1') continue;
        if (prop === 'fill-opacity' && val === '1') continue;
        if (prop === 'stroke-opacity' && val === '1') continue;
        node.setAttribute(prop, val);
      }

      // Ensure flowchart edge paths always have explicit non-empty stroke and fill="none"
      if (node.tagName.toLowerCase() === 'path' && node.classList.contains('flowchart-link')) {
        if (!node.getAttribute('stroke') || node.getAttribute('stroke') === 'none') {
          node.setAttribute('stroke', '#64748b');
        }
        if (!node.getAttribute('stroke-width') || node.getAttribute('stroke-width') === '0px') {
          node.setAttribute('stroke-width', '1.8px');
        }
        node.setAttribute('fill', 'none');
      }
    });

    // Remove <style> blocks with @keyframes / complex selectors that confuse Word/WPS
    svgEl.querySelectorAll('style').forEach((s) => s.remove());

    return new XMLSerializer().serializeToString(svgEl);
  } finally {
    document.body.removeChild(host);
  }
}

async function renderMermaidForDocx(code: string): Promise<RenderedDiagram> {
  // Always render modern light theme + htmlLabels: false so Word gets clean vector SVG <text> (convertible to editable shapes!)
  const mermaid = await loadMermaid();
  mermaid.initialize(
    buildMermaidConfig('light', 'Microsoft YaHei, PingFang SC, Segoe UI, sans-serif'),
  );
  // The export always uses the light theme; make on-screen diagrams re-apply theirs afterwards
  resetMermaidInit();

  const renderId = `docx-mmd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const { svg } = await mermaid.render(renderId, code.trim());
  const polishedSvg = svg.replace(/<rect([^>]*class="basic label-container"[^>]*)>/gi, (m, attrs: string) => {
    if (/\brx=/.test(attrs)) return m;
    return `<rect${attrs} rx="8" ry="8">`;
  });
  const inlinedSvg = inlineMermaidStylesForWord(polishedSvg);
  return prepareSvgForDocx(inlinedSvg);
}

async function prepareSvgForDocx(rawSvg: string): Promise<RenderedDiagram> {
  const sanitized = sanitizeSvgCode(rawSvg);
  const { width, height } = parseSvgDimensions(sanitized);
  const cleanSvg = ensureSvgXmlns(sanitized, width, height);
  const svgBytes = new TextEncoder().encode(cleanSvg);
  const pngBytes = await svgToPngBytes(cleanSvg, width, height, 3);

  const ratio = width > MAX_IMAGE_WIDTH_PX ? MAX_IMAGE_WIDTH_PX / width : 1;
  return {
    svgBytes,
    pngBytes,
    width: Math.round(width * ratio),
    height: Math.round(height * ratio),
  };
}

async function fetchImageForDocx(
  rawSrc: string,
  docPath: string,
): Promise<{
  bytes: Uint8Array;
  type: 'png' | 'jpg' | 'gif' | 'bmp' | 'svg';
  fallbackPng?: Uint8Array;
  width: number;
  height: number;
} | null> {
  // An animated explainer is a page, not a picture: the caller writes its caption as text instead.
  if (isExplainerPath(rawSrc)) return null;
  let url = isVideoPath(rawSrc) ? posterPathFor(rawSrc) : rawSrc;
  if (!/^(https?:|data:|\/wiki-assets\/)/i.test(url)) {
    const rel = resolveWikiRelativePath(docPath, url);
    url = `/wiki-assets/${rel}`;
  }

  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    const buf = new Uint8Array(await res.arrayBuffer());

    const lowerUrl = url.toLowerCase();
    if (contentType.includes('svg') || lowerUrl.endsWith('.svg')) {
      const svgStr = new TextDecoder().decode(buf);
      const { width, height } = parseSvgDimensions(svgStr);
      const pngBytes = await svgToPngBytes(svgStr, width, height, 3);
      const ratio = width > MAX_IMAGE_WIDTH_PX ? MAX_IMAGE_WIDTH_PX / width : 1;

      // Excalidraw & masked SVGs use <mask> / embedded WOFF2 fonts which Word/WPS cannot render natively
      // (causes missing masked arrows & black boxes behind labels). Embed crisp 3x PNG for 100% fidelity!
      const hasUnsupportedWordSvgFeatures =
        lowerUrl.includes('.excalidraw.svg') ||
        svgStr.includes('svg-source:excalidraw') ||
        /<mask[\s>]/i.test(svgStr);

      if (hasUnsupportedWordSvgFeatures) {
        return {
          bytes: pngBytes,
          type: 'png',
          width: Math.round(width * ratio),
          height: Math.round(height * ratio),
        };
      }

      return {
        bytes: buf,
        type: 'svg',
        fallbackPng: pngBytes,
        width: Math.round(width * ratio),
        height: Math.round(height * ratio),
      };
    }

    const blob = new Blob([buf], { type: contentType || 'image/png' });
    const objUrl = URL.createObjectURL(blob);
    const dims = await new Promise<{ width: number; height: number }>((resolve) => {
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        resolve({ width: img.naturalWidth || 500, height: img.naturalHeight || 300 });
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve({ width: 500, height: 300 });
      };
      img.src = objUrl;
    });

    const ratio = dims.width > MAX_IMAGE_WIDTH_PX ? MAX_IMAGE_WIDTH_PX / dims.width : 1;
    let type: 'png' | 'jpg' | 'gif' | 'bmp' = 'png';
    if (contentType.includes('jpeg') || contentType.includes('jpg') || /\.jpe?g$/i.test(lowerUrl)) {
      type = 'jpg';
    } else if (contentType.includes('gif') || lowerUrl.endsWith('.gif')) {
      type = 'gif';
    } else if (contentType.includes('bmp') || lowerUrl.endsWith('.bmp')) {
      type = 'bmp';
    }

    return {
      bytes: buf,
      type,
      width: Math.round(dims.width * ratio),
      height: Math.round(dims.height * ratio),
    };
  } catch {
    return null;
  }
}

type InlineChild = TextRun | ExternalHyperlink | ImageRun;

async function buildInlineRuns(
  tokens: Token[] | undefined,
  docPath: string,
  style: { bold?: boolean; italics?: boolean; strike?: boolean } = {},
): Promise<InlineChild[]> {
  if (!tokens) return [];
  const runs: InlineChild[] = [];

  for (const token of tokens) {
    switch (token.type) {
      case 'text': {
        const t = token as Tokens.Text;
        if (t.tokens && t.tokens.length > 0) {
          runs.push(...(await buildInlineRuns(t.tokens, docPath, style)));
        } else {
          runs.push(
            new TextRun({
              text: t.text,
              bold: style.bold,
              italics: style.italics,
              strike: style.strike,
              font: 'Microsoft YaHei',
            }),
          );
        }
        break;
      }
      case 'strong': {
        const t = token as Tokens.Strong;
        runs.push(...(await buildInlineRuns(t.tokens, docPath, { ...style, bold: true })));
        break;
      }
      case 'em': {
        const t = token as Tokens.Em;
        runs.push(...(await buildInlineRuns(t.tokens, docPath, { ...style, italics: true })));
        break;
      }
      case 'del': {
        const t = token as Tokens.Del;
        runs.push(...(await buildInlineRuns(t.tokens, docPath, { ...style, strike: true })));
        break;
      }
      case 'codespan': {
        const t = token as Tokens.Codespan;
        runs.push(
          new TextRun({
            text: ` ${t.text} `,
            font: 'Consolas',
            size: 20,
            color: '0F172A',
            shading: { type: ShadingType.CLEAR, fill: 'F1F5F9', color: 'auto' },
            bold: style.bold,
          }),
        );
        break;
      }
      case 'link': {
        const t = token as Tokens.Link;
        const label = t.text || t.href;
        if (/^https?:/i.test(t.href)) {
          runs.push(
            new ExternalHyperlink({
              link: t.href,
              children: [
                new TextRun({
                  text: label,
                  color: '2563EB',
                  underline: {},
                  font: 'Microsoft YaHei',
                }),
              ],
            }),
          );
        } else {
          runs.push(
            new TextRun({
              text: label,
              color: '2563EB',
              font: 'Microsoft YaHei',
            }),
          );
        }
        break;
      }
      case 'image': {
        const t = token as Tokens.Image;
        const imgData = await fetchImageForDocx(t.href, docPath);
        if (imgData) {
          if (imgData.type === 'svg' && imgData.fallbackPng) {
            runs.push(
              new ImageRun({
                type: 'svg',
                data: imgData.bytes,
                fallback: { type: 'png', data: imgData.fallbackPng },
                transformation: { width: imgData.width, height: imgData.height },
              }),
            );
          } else if (imgData.type !== 'svg') {
            runs.push(
              new ImageRun({
                type: imgData.type,
                data: imgData.bytes,
                transformation: { width: imgData.width, height: imgData.height },
              }),
            );
          }
        } else {
          runs.push(
            new TextRun({
              text: `[${isExplainerPath(t.href) ? '动画' : isVideoPath(t.href) ? '短片' : '图片'}: ${t.text || t.href}]`,
              italics: true,
              color: '64748B',
            }),
          );
        }
        break;
      }
      case 'br': {
        runs.push(new TextRun({ break: 1 }));
        break;
      }
      default: {
        if ('raw' in token && typeof token.raw === 'string') {
          runs.push(new TextRun({ text: token.raw, font: 'Microsoft YaHei' }));
        }
        break;
      }
    }
  }
  return runs;
}

const HEADING_MAP: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
  4: HeadingLevel.HEADING_4,
  5: HeadingLevel.HEADING_5,
  6: HeadingLevel.HEADING_6,
};

const ALERT_COLORS: Record<string, { border: string; fill: string; label: string }> = {
  WARNING: { border: 'D97706', fill: 'FFFBEB', label: '⚠ 注意 / 认知演进' },
  TIP: { border: '059669', fill: 'ECFDF5', label: '💡 提示' },
  NOTE: { border: '2563EB', fill: 'EFF6FF', label: 'ℹ 说明' },
  IMPORTANT: { border: '2563EB', fill: 'EFF6FF', label: '📌 重点' },
  CAUTION: { border: 'DC2626', fill: 'FEF2F2', label: '🔥 警示' },
};

const LIST_BULLETS = ['•', '◦', '▪'];

/**
 * Render a (possibly nested) markdown list. Each item can hold several blocks: its own text,
 * further paragraphs, nested lists, code blocks... all of them are kept, indented by depth.
 */
async function buildListBlocks(
  list: Tokens.List,
  docPath: string,
  depth: number,
): Promise<Array<Paragraph | Table>> {
  const out: Array<Paragraph | Table> = [];
  const indentLeft = 360 + depth * 360;
  const start = Number(list.start) || 1;

  for (let i = 0; i < list.items.length; i++) {
    const item = list.items[i];
    const marker = item.task
      ? item.checked
        ? '☑ '
        : '☐ '
      : list.ordered
        ? `${start + i}. `
        : `${LIST_BULLETS[depth % LIST_BULLETS.length]} `;
    let markerPlaced = false;

    const pushTextParagraph = async (inline: Token[] | undefined) => {
      const runs = await buildInlineRuns(inline, docPath);
      out.push(
        new Paragraph({
          children: markerPlaced
            ? runs
            : [
                new TextRun({ text: marker, bold: list.ordered, font: 'Microsoft YaHei' }),
                ...runs,
              ],
          indent: markerPlaced ? { left: indentLeft } : { left: indentLeft, hanging: 180 },
          spacing: { after: 80, line: 320 },
        }),
      );
      markerPlaced = true;
    };

    for (const child of item.tokens ?? []) {
      if (child.type === 'space') continue;
      if (child.type === 'text' || child.type === 'paragraph') {
        const inline = (child as Tokens.Text | Tokens.Paragraph).tokens;
        await pushTextParagraph(inline && inline.length > 0 ? inline : [child]);
      } else if (child.type === 'list') {
        if (!markerPlaced) await pushTextParagraph([]);
        out.push(...(await buildListBlocks(child as Tokens.List, docPath, depth + 1)));
      } else {
        if (!markerPlaced) await pushTextParagraph([]);
        out.push(...(await buildBlocks([child], docPath)));
      }
    }
    if (!markerPlaced) await pushTextParagraph([]);
  }
  return out;
}

async function buildBlocks(tokens: Token[], docPath: string): Promise<Array<Paragraph | Table>> {
  const blocks: Array<Paragraph | Table> = [];

  for (const token of tokens) {
    switch (token.type) {
      case 'heading': {
        const t = token as Tokens.Heading;
        const runs = await buildInlineRuns(t.tokens, docPath, { bold: true });
        blocks.push(
          new Paragraph({
            heading: HEADING_MAP[t.depth] || HeadingLevel.HEADING_3,
            children: runs,
            spacing: { before: t.depth === 1 ? 120 : 240, after: 120 },
          }),
        );
        break;
      }

      case 'paragraph': {
        const t = token as Tokens.Paragraph;
        const runs = await buildInlineRuns(t.tokens, docPath);
        const isOnlyImage = t.tokens?.length === 1 && t.tokens[0].type === 'image';
        blocks.push(
          new Paragraph({
            children: runs,
            alignment: isOnlyImage ? AlignmentType.CENTER : AlignmentType.LEFT,
            spacing: { after: 140, line: 340 },
          }),
        );
        break;
      }

      case 'code': {
        const t = token as Tokens.Code;
        const lang = (t.lang || '').trim().toLowerCase();

        if (lang === 'mermaid' || (lang === 'svg' && /<svg[\s>]/i.test(t.text))) {
          try {
            const isMermaid = lang === 'mermaid';
            const diagram = isMermaid
              ? await renderMermaidForDocx(t.text)
              : await prepareSvgForDocx(t.text);

            const hasComplexSvg =
              isMermaid ||
              /<mask[\s>]/i.test(t.text) ||
              /<style[\s>]/i.test(t.text);

            blocks.push(
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 160, after: 80 },
                children: [
                  hasComplexSvg
                    ? new ImageRun({
                        type: 'png',
                        data: diagram.pngBytes,
                        transformation: {
                          width: diagram.width,
                          height: diagram.height,
                        },
                      })
                    : new ImageRun({
                        type: 'svg',
                        data: diagram.svgBytes,
                        fallback: {
                          type: 'png',
                          data: diagram.pngBytes,
                        },
                        transformation: {
                          width: diagram.width,
                          height: diagram.height,
                        },
                      }),
                ],
              }),
            );
            blocks.push(
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 180 },
                children: [
                  new TextRun({
                    text: hasComplexSvg
                      ? '（高清 3x 渲染图 · 如需修改布局或文字，可在 MDTool 本地工作台一键编辑）'
                      : '（纯矢量架构图 · Word 2019+/365 中右键「转换为形状」可直接编辑文字与方框）',
                    size: 17,
                    italics: true,
                    color: '64748B',
                    font: 'Microsoft YaHei',
                  }),
                ],
              }),
            );
            break;
          } catch {
            // Fall through to code block if diagram fails to render
          }
        }

        const codeLines = t.text.split(/\r?\n/);
        const codeChildren: TextRun[] = [];
        codeLines.forEach((line, idx) => {
          codeChildren.push(
            new TextRun({
              text: line || ' ',
              font: 'Consolas',
              size: 19,
              color: '1E293B',
              break: idx > 0 ? 1 : 0,
            }),
          );
        });

        blocks.push(
          new Paragraph({
            children: codeChildren,
            shading: { type: ShadingType.CLEAR, fill: 'F6F8FA', color: 'auto' },
            border: {
              top: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
              bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
              left: { style: BorderStyle.SINGLE, size: 12, color: '94A3B8' },
              right: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
            },
            indent: { left: 160, right: 160 },
            spacing: { before: 120, after: 160, line: 280 },
          }),
        );
        break;
      }

      case 'blockquote': {
        const t = token as Tokens.Blockquote;
        const rawText = t.text.trim();
        const alertMatch = rawText.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|DETAILS)\]\s*([^\n]*)([\s\S]*)$/i);

        if (alertMatch) {
          const typeKey = alertMatch[1].toUpperCase();
          const cfg = ALERT_COLORS[typeKey] || ALERT_COLORS.NOTE;
          const headerText = alertMatch[2]?.trim() || cfg.label;
          const bodyText = alertMatch[3]?.trim() || '';

          blocks.push(
            new Paragraph({
              children: [
                new TextRun({
                  text: headerText,
                  bold: true,
                  color: cfg.border,
                  font: 'Microsoft YaHei',
                }),
                ...(bodyText
                  ? [
                      new TextRun({
                        text: bodyText,
                        break: 1,
                        color: '334155',
                        font: 'Microsoft YaHei',
                      }),
                    ]
                  : []),
              ],
              shading: { type: ShadingType.CLEAR, fill: cfg.fill, color: 'auto' },
              border: {
                left: { style: BorderStyle.SINGLE, size: 18, color: cfg.border },
              },
              indent: { left: 200, right: 160 },
              spacing: { before: 140, after: 160, line: 320 },
            }),
          );
        } else {
          blocks.push(
            new Paragraph({
              children: [
                new TextRun({
                  text: rawText,
                  color: '475569',
                  font: 'Microsoft YaHei',
                }),
              ],
              shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
              border: {
                left: { style: BorderStyle.SINGLE, size: 16, color: 'CBD5E1' },
              },
              indent: { left: 200, right: 120 },
              spacing: { before: 100, after: 140, line: 320 },
            }),
          );
        }
        break;
      }

      case 'list': {
        blocks.push(...(await buildListBlocks(token as Tokens.List, docPath, 0)));
        break;
      }

      case 'table': {
        const t = token as Tokens.Table;
        const headerCells = await Promise.all(
          t.header.map(async (cell) => {
            const runs = await buildInlineRuns(cell.tokens, docPath, { bold: true });
            return new TableCell({
              shading: { type: ShadingType.CLEAR, fill: 'F1F5F9', color: 'auto' },
              children: [new Paragraph({ children: runs, spacing: { before: 60, after: 60 } })],
            });
          }),
        );

        const bodyRows = await Promise.all(
          t.rows.map(async (row) => {
            const cells = await Promise.all(
              row.map(async (cell) => {
                const runs = await buildInlineRuns(cell.tokens, docPath);
                return new TableCell({
                  children: [new Paragraph({ children: runs, spacing: { before: 60, after: 60 } })],
                });
              }),
            );
            return new TableRow({ children: cells });
          }),
        );

        blocks.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [new TableRow({ tableHeader: true, children: headerCells }), ...bodyRows],
          }),
        );
        blocks.push(new Paragraph({ text: '', spacing: { after: 120 } }));
        break;
      }

      case 'hr': {
        blocks.push(
          new Paragraph({
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1' } },
            spacing: { before: 120, after: 120 },
          }),
        );
        break;
      }

      default:
        break;
    }
  }

  return blocks;
}

export async function exportMarkdownToDocx(
  markdown: string,
  title: string,
  docPath: string,
): Promise<void> {
  const { frontmatter, body } = parseFrontmatterClient(markdown);
  // Strip hidden HTML comments (e.g. mdtool-origin-mermaid) and render [[slug]] cleanly as bold text
  const cleanBody = stripHtmlComments(body).replace(
    /\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g,
    (_m, slug: string, label?: string) => {
      return `**${(label || slug).trim()}**`;
    },
  );

  const tokens = marked.lexer(cleanBody);
  const children: Array<Paragraph | Table> = [];

  const metaParts: string[] = [];
  if (frontmatter.updated) metaParts.push(`更新日期：${frontmatter.updated}`);
  if (frontmatter.source) metaParts.push(`来源：${frontmatter.source}`);
  if (frontmatter.tags && frontmatter.tags.length > 0) {
    metaParts.push(`标签：${frontmatter.tags.join(' / ')}`);
  }

  if (frontmatter.description || metaParts.length > 0) {
    const metaRuns: TextRun[] = [];
    if (frontmatter.description) {
      metaRuns.push(
        new TextRun({
          text: frontmatter.description,
          color: '334155',
          size: 20,
          font: 'Microsoft YaHei',
        }),
      );
    }
    if (metaParts.length > 0) {
      metaRuns.push(
        new TextRun({
          text: metaParts.join('  |  '),
          break: frontmatter.description ? 1 : 0,
          color: '64748B',
          size: 18,
          font: 'Microsoft YaHei',
        }),
      );
    }
    children.push(
      new Paragraph({
        children: metaRuns,
        shading: { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' },
        border: {
          left: { style: BorderStyle.SINGLE, size: 12, color: '2563EB' },
        },
        indent: { left: 160, right: 120 },
        spacing: { after: 200, line: 300 },
      }),
    );
  }

  children.push(...(await buildBlocks(tokens, docPath)));

  const doc = new Document({
    creator: 'MDTool Local AI Wiki',
    title,
    styles: {
      default: {
        document: {
          run: {
            font: 'Microsoft YaHei',
            size: 22,
            color: '0F172A',
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 },
          },
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const safeName = title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || 'wiki-note';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.docx`;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Delay revoking blob URL so browser / webview download manager finishes reading the stream
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

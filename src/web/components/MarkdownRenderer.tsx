import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import {
  AlertTriangle,
  Calendar,
  Check,
  Copy,
  Download,
  Flame,
  Info,
  Lightbulb,
  Link2,
  Maximize2,
  MessageSquareWarning,
  Minimize2,
  PenTool,
  RotateCcw,
  Sparkles,
  Tag,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { resolveWikiRelativePath } from '../api';
import type { BacklinkItem } from '../types';
import {
  parseFrontmatterClient,
  preprocessWikiLinks,
  stripHtmlComments,
} from '../utils/markdownMeta';
import { MermaidBlock } from './MermaidBlock';
import { SvgBlock } from './SvgBlock';

interface MarkdownRendererProps {
  content: string;
  docPath: string;
  theme: 'light' | 'dark';
  slugMap?: Record<string, string>;
  backlinks?: BacklinkItem[];
  assetVersion?: number;
  onNavigateDoc?: (targetPath: string) => void;
  onClickTag?: (tag: string) => void;
  onEditMermaid?: (blockIndex: number, code: string) => void;
  onOpenMermaidWhiteboard?: (blockIndex: number, code: string) => void;
  onEditSvg?: (blockIndex: number, code: string) => void;
  onEditExcalidrawAsset?: (assetRelPath: string, assetUrl: string) => void;
  onRestoreMermaidFromWhiteboard?: (rawImageSrc: string, originalMermaid: string) => void;
}

const ALERT_CONFIG = {
  NOTE: { cls: 'alert-note', label: '说明 (NOTE)', icon: Info },
  TIP: { cls: 'alert-tip', label: '提示 (TIP)', icon: Lightbulb },
  IMPORTANT: { cls: 'alert-important', label: '重点 (IMPORTANT)', icon: MessageSquareWarning },
  WARNING: { cls: 'alert-warning', label: '注意 / 演进 (WARNING)', icon: AlertTriangle },
  CAUTION: { cls: 'alert-caution', label: '高危警示 (CAUTION)', icon: Flame },
} as const;

type AlertType = keyof typeof ALERT_CONFIG;

function extractNodeText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return '';
}

const CopyCodeButton: React.FC<{ text: string }> = ({ text }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="btn btn-sm code-copy-btn"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
      <span>{copied ? '已复制' : '复制'}</span>
    </button>
  );
};

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
  docPath,
  theme,
  slugMap = {},
  backlinks = [],
  assetVersion = 0,
  onNavigateDoc,
  onClickTag,
  onEditMermaid,
  onOpenMermaidWhiteboard,
  onEditSvg,
  onEditExcalidrawAsset,
  onRestoreMermaidFromWhiteboard,
}) => {
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState<number>(1);
  const [lightboxFit, setLightboxFit] = useState<boolean>(false);
  const [lightboxMaximized, setLightboxMaximized] = useState<boolean>(false);
  const [lightboxNaturalWidth, setLightboxNaturalWidth] = useState<number>(0);

  const openLightbox = (src: string) => {
    setLightboxSrc(src);
    setLightboxZoom(1);
    setLightboxFit(false);
    setLightboxMaximized(false);
    setLightboxNaturalWidth(0);
  };

  // Map excalidraw image raw src -> embedded original Mermaid source for 1-click restore
  const originMermaidMap = useMemo(() => {
    const map: Record<string, string> = {};
    const regex =
      /!\[[^\]]*\]\(([^)]+\.excalidraw\.svg(?:\?[^)]*)?)\)\s*\r?\n<!--\s*mdtool-origin-mermaid:([A-Za-z0-9+/=]+)\s*-->/gi;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(content)) !== null) {
      try {
        map[m[1]] = fromBase64Utf8(m[2]);
      } catch {
        // ignore invalid base64
      }
    }
    return map;
  }, [content]);

  const { frontmatter, processedBody } = useMemo(() => {
    const parsed = parseFrontmatterClient(content);
    return {
      frontmatter: parsed.frontmatter,
      processedBody: preprocessWikiLinks(stripHtmlComments(parsed.body)),
    };
  }, [content]);

  const hasFrontmatter = Boolean(
    frontmatter.description ||
      frontmatter.updated ||
      frontmatter.source ||
      (frontmatter.tags && frontmatter.tags.length > 0),
  );

  // Extract ordered mermaid & svg blocks from raw markdown so clicking edit targets the exact occurrence
  const mermaidBlocks = useMemo(() => {
    const blocks: string[] = [];
    const regex = /```mermaid[^\n]*\r?\n([\s\S]*?)```/gi;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(content)) !== null) {
      blocks.push(m[1].trim());
    }
    return blocks;
  }, [content]);

  const svgBlocks = useMemo(() => {
    const blocks: string[] = [];
    const regex = /```svg[^\n]*\r?\n([\s\S]*?)```/gi;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(content)) !== null) {
      blocks.push(m[1].trim());
    }
    return blocks;
  }, [content]);

  let mermaidRenderCursor = 0;
  let svgRenderCursor = 0;
  let headingRenderCursor = 0;

  const renderAnchor = ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { children?: React.ReactNode }) => {
    if (href && href.startsWith('wikilink:')) {
      const slug = decodeURIComponent(href.slice('wikilink:'.length));
      const targetPath = slugMap[slug.toLowerCase()];
      if (targetPath && onNavigateDoc) {
        return (
          <a
            href={`#${targetPath}`}
            className="wikilink-pill"
            title={`跳转到词条：${targetPath}`}
            onClick={(e) => {
              e.preventDefault();
              onNavigateDoc(targetPath);
            }}
          >
            <Link2 size={12} />
            <span>{children}</span>
          </a>
        );
      }
      return (
        <span
          className="wikilink-pill wikilink-broken"
          title={`未找到词条「${slug}」，可通过 /wiki 创建或 /wiki organize 整理`}
        >
          <Link2 size={12} />
          <span>{children}</span>
        </span>
      );
    }

    if (href && /\.md(#.*)?$/i.test(href) && !/^https?:/i.test(href) && onNavigateDoc) {
      const resolved = resolveWikiRelativePath(docPath, href);
      return (
        <a
          href={`#${resolved}`}
          onClick={(e) => {
            e.preventDefault();
            onNavigateDoc(resolved);
          }}
          {...props}
        >
          {children}
        </a>
      );
    }
    return (
      <a href={href} target="_blank" rel="noreferrer" {...props}>
        {children}
      </a>
    );
  };

  return (
    <>
      {hasFrontmatter && (
        <div className="frontmatter-card">
          {frontmatter.description && (
            <div className="fm-desc">{frontmatter.description}</div>
          )}
          <div className="fm-meta-row">
            {frontmatter.updated && (
              <span className="fm-chip">
                <Calendar size={12} />
                <span>{frontmatter.updated}</span>
              </span>
            )}
            {frontmatter.source && (
              <span className="fm-chip">
                <Sparkles size={12} />
                <span>{frontmatter.source}</span>
              </span>
            )}
            {frontmatter.tags?.map((tag) => (
              <button
                key={tag}
                type="button"
                className={`fm-tag ${onClickTag ? 'fm-tag-clickable' : ''}`}
                onClick={() => onClickTag?.(tag)}
                title={onClickTag ? `按标签 #${tag} 筛选笔记` : undefined}
              >
                <Tag size={11} />
                <span>{tag}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <article className="markdown-body">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[rehypeHighlight]}
          urlTransform={(url) => {
            if (url.startsWith('wikilink:')) return url;
            return url;
          }}
          components={{
            a: renderAnchor,
            h2({ children, ...props }) {
              const id = `md-heading-${headingRenderCursor++}`;
              return (
                <h2 id={id} {...props}>
                  {children}
                </h2>
              );
            },
            h3({ children, ...props }) {
              const id = `md-heading-${headingRenderCursor++}`;
              return (
                <h3 id={id} {...props}>
                  {children}
                </h3>
              );
            },
            p({ children, node, ...props }) {
              const firstChild = node?.children?.[0];
              if (
                node?.children?.length === 1 &&
                firstChild &&
                firstChild.type === 'element' &&
                firstChild.tagName === 'img' &&
                typeof firstChild.properties?.src === 'string' &&
                /\.excalidraw\.svg(\?.*)?$/i.test(firstChild.properties.src)
              ) {
                return <>{children}</>;
              }
              return <p {...props}>{children}</p>;
            },
            img({ src, alt, ...props }) {
              const rawSrc = src || '';
              let resolvedSrc = rawSrc;
              let assetRelPath = '';

              if (resolvedSrc && !/^(https?:|data:|\/wiki-assets\/)/i.test(resolvedSrc)) {
                assetRelPath = resolveWikiRelativePath(docPath, resolvedSrc);
                resolvedSrc = `/wiki-assets/${assetRelPath}`;
              } else if (resolvedSrc.startsWith('/wiki-assets/')) {
                assetRelPath = resolvedSrc.slice('/wiki-assets/'.length).split('?')[0];
              }

              const isExcalidraw = /\.excalidraw\.svg(\?.*)?$/i.test(rawSrc);
              if (isExcalidraw && assetRelPath) {
                const displayUrl = assetVersion
                  ? `${resolvedSrc}${resolvedSrc.includes('?') ? '&' : '?'}v=${assetVersion}`
                  : resolvedSrc;
                const originMermaid = originMermaidMap[rawSrc];

                return (
                  <div className="mermaid-card">
                    <div className="mermaid-toolbar">
                      <span className="mermaid-toolbar-title">
                        Excalidraw 白板图{alt && alt !== 'Excalidraw 白板图' ? ` · ${alt}` : ''}
                      </span>
                      <div className="mermaid-toolbar-actions">
                        {onEditExcalidrawAsset && (
                          <button
                            className="btn btn-sm btn-primary"
                            onClick={() => onEditExcalidrawAsset(assetRelPath, resolvedSrc)}
                            title="在 Excalidraw 白板中打开并继续拖拽编辑"
                          >
                            <PenTool size={12} />
                            <span>白板继续编辑</span>
                          </button>
                        )}
                        {originMermaid && onRestoreMermaidFromWhiteboard && (
                          <button
                            className="btn btn-sm"
                            onClick={() =>
                              onRestoreMermaidFromWhiteboard(rawSrc, originMermaid)
                            }
                            title="一键还原为转换前的原始 Mermaid 流程图"
                          >
                            <RotateCcw size={12} />
                            <span>还原 Mermaid</span>
                          </button>
                        )}
                        <button
                          className="btn btn-sm btn-ghost"
                          onClick={() => openLightbox(displayUrl)}
                          title="高清放大预览（支持自由缩放与滚动）"
                        >
                          <Maximize2 size={13} />
                        </button>
                        <a
                          className="btn btn-sm btn-ghost"
                          href={displayUrl}
                          download={assetRelPath.split('/').pop() || 'whiteboard.excalidraw.svg'}
                          title="下载 .excalidraw.svg 源文件"
                        >
                          <Download size={13} />
                        </a>
                      </div>
                    </div>
                    <div
                      className="mermaid-canvas svg-native-canvas"
                      onClick={() => openLightbox(displayUrl)}
                      title="点击打开高清缩放预览"
                    >
                      <img
                        src={displayUrl}
                        alt={alt || 'Excalidraw 白板图'}
                        style={{
                          margin: 0,
                          border: 'none',
                          width: 'auto',
                          maxWidth: '100%',
                          maxHeight: 760,
                        }}
                      />
                    </div>
                  </div>
                );
              }

              return (
                <img
                  src={resolvedSrc}
                  alt={alt || ''}
                  onClick={() => openLightbox(resolvedSrc)}
                  {...props}
                />
              );
            },
            blockquote({ children }) {
              const childArray = React.Children.toArray(children).filter(
                (c) => !(typeof c === 'string' && c.trim() === ''),
              );
              const firstEl = childArray[0];

              if (
                React.isValidElement<{ children?: React.ReactNode }>(firstEl) &&
                (firstEl.type === 'p' || typeof firstEl.type === 'function')
              ) {
                const pChildren = React.Children.toArray(firstEl.props.children);
                const firstLeaf = pChildren[0];

                if (typeof firstLeaf === 'string') {
                  const newlineIdx = firstLeaf.indexOf('\n');
                  const firstLine = newlineIdx >= 0 ? firstLeaf.slice(0, newlineIdx) : firstLeaf;
                  const restOfLeaf = newlineIdx >= 0 ? firstLeaf.slice(newlineIdx + 1) : '';
                  const match = firstLine.trim().match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);

                  if (match) {
                    const type = match[1].toUpperCase() as AlertType;
                    const customTitle = match[2]?.trim();
                    const cfg = ALERT_CONFIG[type];
                    const Icon = cfg.icon;

                    const remainingPChildren = [
                      ...(restOfLeaf ? [restOfLeaf] : []),
                      ...pChildren.slice(1),
                    ];
                    const restBlocks = childArray.slice(1);
                    const hasRemainingInFirstP = remainingPChildren.some(
                      (n) => !(typeof n === 'string' && n.trim() === ''),
                    );

                    return (
                      <div className={`md-alert ${cfg.cls}`}>
                        <div className="md-alert-title">
                          <Icon size={15} />
                          <span>{customTitle || cfg.label}</span>
                        </div>
                        {(hasRemainingInFirstP || restBlocks.length > 0) && (
                          <div className="md-alert-body">
                            {hasRemainingInFirstP && <p>{remainingPChildren}</p>}
                            {restBlocks}
                          </div>
                        )}
                      </div>
                    );
                  }
                }
              }

              return <blockquote>{children}</blockquote>;
            },
            pre({ children }) {
              const child = React.Children.toArray(children)[0];
              if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)) {
                const cls = child.props.className || '';
                const rawCode = extractNodeText(child.props.children).replace(/\n$/, '');

                if (cls.includes('language-mermaid')) {
                  const idx = mermaidRenderCursor++;
                  const matchedCode = mermaidBlocks[idx] ?? rawCode;
                  return (
                    <MermaidBlock
                      code={matchedCode}
                      theme={theme}
                      onEdit={onEditMermaid ? () => onEditMermaid(idx, matchedCode) : undefined}
                      onOpenWhiteboard={
                        onOpenMermaidWhiteboard
                          ? () => onOpenMermaidWhiteboard(idx, matchedCode)
                          : undefined
                      }
                    />
                  );
                }

                if (cls.includes('language-svg') && /<svg[\s>]/i.test(rawCode)) {
                  const idx = svgRenderCursor++;
                  const matchedCode = svgBlocks[idx] ?? rawCode;
                  return (
                    <SvgBlock
                      code={matchedCode}
                      onEdit={onEditSvg ? () => onEditSvg(idx, matchedCode) : undefined}
                    />
                  );
                }

                return (
                  <div className="code-block-wrap">
                    <CopyCodeButton text={rawCode} />
                    <pre>{children}</pre>
                  </div>
                );
              }
              return <pre>{children}</pre>;
            },
          }}
        >
          {processedBody}
        </ReactMarkdown>
      </article>

      {backlinks.length > 0 && onNavigateDoc && (
        <section className="backlinks-card">
          <div className="backlinks-title">
            <Link2 size={14} />
            <span>引用了本篇的笔记（反向链接 · {backlinks.length}）</span>
          </div>
          <div className="backlinks-list">
            {backlinks.map((item) => (
              <button
                key={item.path}
                type="button"
                className="wikilink-pill"
                onClick={() => onNavigateDoc(item.path)}
                title={item.path}
              >
                <Link2 size={12} />
                <span>{item.title}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {lightboxSrc && (
        <div className="modal-backdrop" onClick={() => setLightboxSrc(null)}>
          <div
            className={`modal-box mermaid-zoom-modal ${lightboxMaximized ? 'is-maximized' : ''}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <span>
                图片高清预览（{lightboxFit ? '适应窗口' : `${Math.round(lightboxZoom * 100)}% 原大`} · 右下角可拖拽调大小）
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setLightboxFit(false);
                    setLightboxZoom((z) => Math.max(0.4, +(z - 0.25).toFixed(2)));
                  }}
                  title="缩小"
                >
                  <ZoomOut size={14} />
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setLightboxFit(false);
                    setLightboxZoom(1);
                  }}
                  title="100% 原始清晰度"
                >
                  100%
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setLightboxFit(false);
                    setLightboxZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)));
                  }}
                  title="放大"
                >
                  <ZoomIn size={14} />
                </button>
                <button
                  className={`btn btn-sm ${lightboxFit ? 'btn-primary' : ''}`}
                  onClick={() => setLightboxFit((v) => !v)}
                  title="适应窗口完整预览"
                >
                  适应窗口
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => setLightboxMaximized((v) => !v)}
                  title={lightboxMaximized ? '退出全屏' : '铺满窗口'}
                >
                  {lightboxMaximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => setLightboxSrc(null)}
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <div
              className="mermaid-zoom-stage"
              style={{
                display: 'flex',
                justifyContent: lightboxFit ? 'center' : 'flex-start',
                alignItems: lightboxFit ? 'center' : 'flex-start',
                background: '#ffffff',
              }}
              onWheel={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  setLightboxFit(false);
                  setLightboxZoom((z) =>
                    e.deltaY < 0
                      ? Math.min(3, +(z + 0.15).toFixed(2))
                      : Math.max(0.4, +(z - 0.15).toFixed(2)),
                  );
                }
              }}
            >
              <img
                src={lightboxSrc}
                alt="预览"
                onLoad={(e) => {
                  setLightboxNaturalWidth(e.currentTarget.naturalWidth || 0);
                }}
                style={
                  lightboxFit
                    ? {
                        maxWidth: '100%',
                        maxHeight: '100%',
                        objectFit: 'contain',
                        display: 'block',
                      }
                    : {
                        width:
                          lightboxNaturalWidth > 0
                            ? `${Math.round(lightboxNaturalWidth * lightboxZoom)}px`
                            : `${Math.round(lightboxZoom * 100)}%`,
                        height: 'auto',
                        maxWidth: 'none',
                        maxHeight: 'none',
                        display: 'block',
                        margin: '0 auto',
                      }
                }
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};

function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary);
}

function fromBase64Utf8(b64: string): string {
  const binary = atob(b64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Replace the N-th fenced mermaid code block in a markdown document.
 */
export function replaceMermaidBlock(markdown: string, targetIndex: number, newCode: string): string {
  let current = 0;
  return markdown.replace(/(```mermaid[^\n]*\r?\n)([\s\S]*?)(```)/gi, (full, open, _body, close) => {
    const idx = current++;
    if (idx !== targetIndex) return full;
    return `${open}${newCode.trim()}\n${close}`;
  });
}

/**
 * Replace or append after the N-th fenced mermaid code block in a markdown document.
 * When replacing, stores the original Mermaid source in an invisible HTML comment so users can 1-click restore anytime.
 */
export function updateMermaidWithWhiteboard(
  markdown: string,
  targetIndex: number,
  imageMarkdown: string,
  replaceBlock: boolean,
): string {
  let current = 0;
  return markdown.replace(/(```mermaid[^\n]*\r?\n([\s\S]*?)```)/gi, (full, _whole, body: string) => {
    const idx = current++;
    if (idx !== targetIndex) return full;
    if (!replaceBlock) {
      return `${full}\n\n${imageMarkdown}`;
    }
    const encoded = toBase64Utf8(body.trim());
    return `${imageMarkdown}\n<!-- mdtool-origin-mermaid:${encoded} -->`;
  });
}

/**
 * Restore the original Mermaid code block from a whiteboard image + hidden origin comment.
 */
export function restoreMermaidFromWhiteboard(
  markdown: string,
  rawImageSrc: string,
  originalMermaid: string,
): string {
  const escapedSrc = rawImageSrc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `!\\[[^\\]]*\\]\\(${escapedSrc}\\)\\s*\\r?\\n<!--\\s*mdtool-origin-mermaid:[A-Za-z0-9+/=]+\\s*-->`,
    'i',
  );
  return markdown.replace(pattern, `\`\`\`mermaid\n${originalMermaid.trim()}\n\`\`\``);
}

/**
 * Replace the N-th fenced svg code block in a markdown document.
 */
export function replaceSvgBlock(markdown: string, targetIndex: number, newCode: string): string {
  let current = 0;
  return markdown.replace(/(```svg[^\n]*\r?\n)([\s\S]*?)(```)/gi, (full, open, _body, close) => {
    const idx = current++;
    if (idx !== targetIndex) return full;
    return `${open}${newCode.trim()}\n${close}`;
  });
}

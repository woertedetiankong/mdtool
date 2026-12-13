import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components, type ExtraProps } from 'react-markdown';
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
import { extractOriginMermaidMap } from '../utils/fencedBlocks';
import {
  parseFrontmatterClient,
  preprocessWikiLinks,
  stripHtmlComments,
  type TocHeading,
} from '../utils/markdownMeta';
import { MermaidBlock } from './MermaidBlock';
import { SvgBlock } from './SvgBlock';
import { ExplainerFrame } from './ExplainerFrame';
import { explainerScene, isExplainerPath } from '../../shared/explainer';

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
  /** Reports the rendered H2/H3 headings (with the ids they carry in the DOM) for a table of contents. */
  onHeadings?: (headings: TocHeading[]) => void;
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
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        } catch {
          // Clipboard unavailable (e.g. permission denied): leave the button unchanged
        }
      }}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
      <span>{copied ? '已复制' : '复制'}</span>
    </button>
  );
};

/* ------------------------------------------------------------------------------------------
 * Tree annotation
 *
 * Diagram blocks and headings are numbered by walking the parsed tree once, in document order.
 * (Counting inside the component render functions instead would depend on how many times React
 * happens to call them, e.g. twice per render in StrictMode.)
 * ---------------------------------------------------------------------------------------- */

interface HastNodeLike {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNodeLike[];
}

function hastText(node: HastNodeLike): string {
  if (node.type === 'text') return node.value ?? '';
  return (node.children ?? []).map(hastText).join('');
}

function codeLanguage(pre: HastNodeLike): string {
  const code = (pre.children ?? []).find((c) => c.type === 'element' && c.tagName === 'code');
  const classes = code?.properties?.className;
  const list = Array.isArray(classes)
    ? classes.map(String)
    : typeof classes === 'string'
      ? [classes]
      : [];
  const lang = list.find((c) => c.startsWith('language-'));
  return lang ? lang.slice('language-'.length).toLowerCase() : '';
}

function annotateTree(tree: HastNodeLike, headings: TocHeading[]): void {
  const counters: Record<string, number> = { mermaid: 0, svg: 0 };
  const visit = (node: HastNodeLike) => {
    if (node.type === 'element') {
      if (node.tagName === 'h2' || node.tagName === 'h3') {
        const id = `md-heading-${headings.length}`;
        node.properties = { ...node.properties, id };
        const text = hastText(node).trim();
        headings.push({ id, level: node.tagName === 'h2' ? 2 : 3, text: text || id });
      } else if (node.tagName === 'pre') {
        const lang = codeLanguage(node);
        if (lang === 'mermaid' || lang === 'svg') {
          node.properties = { ...node.properties, dataBlockIndex: counters[lang]++ };
        }
        return; // nothing to number inside a code block
      }
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
}

/* ------------------------------------------------------------------------------------------
 * Element renderers
 *
 * These are module-level components (stable identity) that read per-document data from context.
 * Defining them inline per render would make React treat them as new component types each time
 * and remount every diagram on every keystroke / state change.
 * ---------------------------------------------------------------------------------------- */

interface MdContextValue {
  docPath: string;
  theme: 'light' | 'dark';
  slugMap: Record<string, string>;
  assetVersion: number;
  originMermaidMap: Record<string, string>;
  openLightbox: (src: string) => void;
  onNavigateDoc?: MarkdownRendererProps['onNavigateDoc'];
  onEditMermaid?: MarkdownRendererProps['onEditMermaid'];
  onOpenMermaidWhiteboard?: MarkdownRendererProps['onOpenMermaidWhiteboard'];
  onEditSvg?: MarkdownRendererProps['onEditSvg'];
  onEditExcalidrawAsset?: MarkdownRendererProps['onEditExcalidrawAsset'];
  onRestoreMermaidFromWhiteboard?: MarkdownRendererProps['onRestoreMermaidFromWhiteboard'];
}

const MdContext = createContext<MdContextValue | null>(null);

function useMd(): MdContextValue {
  const value = useContext(MdContext);
  if (!value) throw new Error('Markdown element rendered outside MarkdownRenderer');
  return value;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function MdAnchor({
  href,
  children,
  node: _node,
  ...props
}: React.JSX.IntrinsicElements['a'] & ExtraProps) {
  const { docPath, slugMap, onNavigateDoc } = useMd();

  if (href && href.startsWith('wikilink:')) {
    const slug = safeDecode(href.slice('wikilink:'.length));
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
    const resolved = resolveWikiRelativePath(docPath, safeDecode(href));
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

  if (href && href.startsWith('#')) {
    // In-page anchor: stay in this tab
    return (
      <a href={href} {...props}>
        {children}
      </a>
    );
  }

  return (
    <a href={href} target="_blank" rel="noreferrer" {...props}>
      {children}
    </a>
  );
}

function MdH2({ children, node: _node, ...props }: React.JSX.IntrinsicElements['h2'] & ExtraProps) {
  return <h2 {...props}>{children}</h2>;
}

function MdH3({ children, node: _node, ...props }: React.JSX.IntrinsicElements['h3'] & ExtraProps) {
  return <h3 {...props}>{children}</h3>;
}

function MdParagraph({ children, node, ...props }: React.JSX.IntrinsicElements['p'] & ExtraProps) {
  const firstChild = node?.children?.[0];
  if (
    node?.children?.length === 1 &&
    firstChild &&
    firstChild.type === 'element' &&
    firstChild.tagName === 'img' &&
    typeof firstChild.properties?.src === 'string' &&
    (/\.excalidraw\.svg(\?.*)?$/i.test(firstChild.properties.src) ||
      isExplainerPath(firstChild.properties.src))
  ) {
    return <>{children}</>;
  }
  return <p {...props}>{children}</p>;
}

function MdImage({
  src,
  alt,
  node: _node,
  ...props
}: React.JSX.IntrinsicElements['img'] & ExtraProps) {
  const {
    docPath,
    theme,
    assetVersion,
    originMermaidMap,
    openLightbox,
    onEditExcalidrawAsset,
    onRestoreMermaidFromWhiteboard,
  } = useMd();

  const rawSrc = typeof src === 'string' ? src : '';

  // An animated explainer written under assets/: played in a sandboxed frame, one scene per embed.
  if (rawSrc && isExplainerPath(rawSrc) && !/^(https?:|data:)/i.test(rawSrc)) {
    const filePart = rawSrc.split(/[?#]/)[0];
    const relPath = filePart.startsWith('/wiki-assets/')
      ? safeDecode(filePart.slice('/wiki-assets/'.length))
      : resolveWikiRelativePath(docPath, safeDecode(filePart));
    const url = `/wiki-assets/${relPath.split('/').map(encodeURIComponent).join('/')}`;
    return (
      <ExplainerFrame
        src={assetVersion ? `${url}?v=${assetVersion}` : url}
        scene={explainerScene(rawSrc)}
        title={alt || '动画图解'}
        theme={theme}
      />
    );
  }

  let resolvedSrc = rawSrc;
  let assetRelPath = '';

  if (resolvedSrc && !/^(https?:|data:|\/wiki-assets\/)/i.test(resolvedSrc)) {
    assetRelPath = resolveWikiRelativePath(docPath, safeDecode(resolvedSrc));
    resolvedSrc = `/wiki-assets/${assetRelPath.split('/').map(encodeURIComponent).join('/')}`;
  } else if (resolvedSrc.startsWith('/wiki-assets/')) {
    assetRelPath = safeDecode(resolvedSrc.slice('/wiki-assets/'.length).split('?')[0]);
  }

  const isExcalidraw = /\.excalidraw\.svg(\?.*)?$/i.test(rawSrc);
  if (isExcalidraw && assetRelPath) {
    const displayUrl = assetVersion
      ? `${resolvedSrc}${resolvedSrc.includes('?') ? '&' : '?'}v=${assetVersion}`
      : resolvedSrc;
    // The parser percent-encodes non-ASCII paths; the map is keyed by the text as written
    const originKey = rawSrc in originMermaidMap ? rawSrc : safeDecode(rawSrc);
    const originMermaid = originMermaidMap[originKey];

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
                  onRestoreMermaidFromWhiteboard(originKey, originMermaid)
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
    <img src={resolvedSrc} alt={alt || ''} onClick={() => openLightbox(resolvedSrc)} {...props} />
  );
}

function MdBlockquote({ children }: React.JSX.IntrinsicElements['blockquote'] & ExtraProps) {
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
}

function MdPre({ children, node }: React.JSX.IntrinsicElements['pre'] & ExtraProps) {
  const { theme, onEditMermaid, onOpenMermaidWhiteboard, onEditSvg } = useMd();
  const child = React.Children.toArray(children)[0];
  if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)) {
    const cls = child.props.className || '';
    const rawCode = extractNodeText(child.props.children).replace(/\n$/, '');
    const blockIndex = Number(node?.properties?.dataBlockIndex);
    const hasIndex = Number.isInteger(blockIndex) && blockIndex >= 0;

    if (cls.includes('language-mermaid')) {
      return (
        <MermaidBlock
          code={rawCode}
          theme={theme}
          onEdit={onEditMermaid && hasIndex ? () => onEditMermaid(blockIndex, rawCode) : undefined}
          onOpenWhiteboard={
            onOpenMermaidWhiteboard && hasIndex
              ? () => onOpenMermaidWhiteboard(blockIndex, rawCode)
              : undefined
          }
        />
      );
    }

    if (cls.includes('language-svg') && /<svg[\s>]/i.test(rawCode)) {
      return (
        <SvgBlock
          code={rawCode}
          onEdit={onEditSvg && hasIndex ? () => onEditSvg(blockIndex, rawCode) : undefined}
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
}

const MD_COMPONENTS: Components = {
  a: MdAnchor,
  h2: MdH2,
  h3: MdH3,
  p: MdParagraph,
  img: MdImage,
  blockquote: MdBlockquote,
  pre: MdPre,
};

const REMARK_PLUGINS = [remarkGfm];

/** Keep `wikilink:` and inline `data:image/...` sources, sanitize everything else (javascript: etc.). */
function mdUrlTransform(url: string, key: string): string {
  if (url.startsWith('wikilink:')) return url;
  if (key === 'src' && /^data:image\/(png|jpe?g|gif|webp|bmp);/i.test(url)) return url;
  return defaultUrlTransform(url);
}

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
  onHeadings,
}) => {
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState<number>(1);
  const [lightboxFit, setLightboxFit] = useState<boolean>(false);
  const [lightboxMaximized, setLightboxMaximized] = useState<boolean>(false);
  const [lightboxNaturalWidth, setLightboxNaturalWidth] = useState<number>(0);

  const openLightbox = useCallback((src: string) => {
    setLightboxSrc(src);
    setLightboxZoom(1);
    setLightboxFit(false);
    setLightboxMaximized(false);
    setLightboxNaturalWidth(0);
  }, []);

  // Map excalidraw image raw src -> embedded original Mermaid source for 1-click restore
  const originMermaidMap = useMemo(() => extractOriginMermaidMap(content), [content]);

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

  // Headings found by the last parse; reported to the parent after render
  const headingsRef = useRef<TocHeading[]>([]);
  const rehypePlugins = useMemo(() => {
    const rehypeAnnotate = () => (tree: unknown) => {
      const headings: TocHeading[] = [];
      annotateTree(tree as HastNodeLike, headings);
      headingsRef.current = headings;
    };
    return [rehypeAnnotate, rehypeHighlight];
  }, []);

  useEffect(() => {
    onHeadings?.(headingsRef.current);
  }, [processedBody, onHeadings]);

  const mdContext = useMemo<MdContextValue>(
    () => ({
      docPath,
      theme,
      slugMap,
      assetVersion,
      originMermaidMap,
      openLightbox,
      onNavigateDoc,
      onEditMermaid,
      onOpenMermaidWhiteboard,
      onEditSvg,
      onEditExcalidrawAsset,
      onRestoreMermaidFromWhiteboard,
    }),
    [
      docPath,
      theme,
      slugMap,
      assetVersion,
      originMermaidMap,
      openLightbox,
      onNavigateDoc,
      onEditMermaid,
      onOpenMermaidWhiteboard,
      onEditSvg,
      onEditExcalidrawAsset,
      onRestoreMermaidFromWhiteboard,
    ],
  );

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
        <MdContext.Provider value={mdContext}>
          <ReactMarkdown
            remarkPlugins={REMARK_PLUGINS}
            rehypePlugins={rehypePlugins}
            urlTransform={mdUrlTransform}
            components={MD_COMPONENTS}
          >
            {processedBody}
          </ReactMarkdown>
        </MdContext.Provider>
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

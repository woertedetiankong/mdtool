import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Maximize2,
  Minimize2,
  PenTool,
  Pencil,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { svgImageSrc } from './SvgBlock';

interface MermaidBlockProps {
  code: string;
  theme: 'light' | 'dark';
  onEdit?: () => void;
  onOpenWhiteboard?: () => void;
  compact?: boolean;
  /** Show the rendered diagram as an image: used for notes written by someone else. */
  isolated?: boolean;
}

type MermaidApi = (typeof import('mermaid'))['default'];

let mermaidPromise: Promise<MermaidApi> | null = null;
let lastInitTheme: string | null = null;

/** Load mermaid on first use so it stays out of the initial bundle. */
export function loadMermaid(): Promise<MermaidApi> {
  mermaidPromise ??= import('mermaid').then((m) => m.default);
  mermaidPromise.catch(() => {
    mermaidPromise = null; // allow a retry after a failed chunk load
  });
  return mermaidPromise;
}

/** Force the next on-screen render to re-apply its theme (call after initializing mermaid elsewhere). */
export function resetMermaidInit(): void {
  lastInitTheme = null;
}

/** The interface's own sans stack: Latin from the system UI face, Chinese from PingFang / YaHei. */
const DIAGRAM_FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif";

/**
 * The colours of a diagram, taken from the paper theme: ink lines on paper, one green accent,
 * amber for notes. No blue, no shadows — a figure in a printed book, not a dashboard widget.
 */
function diagramPalette(theme: 'light' | 'dark') {
  return theme === 'dark'
    ? {
        paper: '#19211d',
        ink: '#e4ebe6',
        inkSoft: '#b4c2ba',
        muted: '#8c9c93',
        line: '#7f9087',
        nodeFill: '#1f2924',
        nodeBorder: '#93a39a',
        groupFill: '#151c18',
        groupBorder: '#3d4c44',
        accent: '#6fcda8',
        accentFill: '#1d3229',
        noteFill: '#33291b',
        noteBorder: '#7a6340',
        noteText: '#e8c998',
      }
    : {
        paper: '#ffffff',
        ink: '#17211c',
        inkSoft: '#3c4842',
        muted: '#56625b',
        line: '#5f6d65',
        nodeFill: '#ffffff',
        nodeBorder: '#2f3b35',
        groupFill: '#f3f6f4',
        groupBorder: '#c9d3cd',
        accent: '#1d6b52',
        accentFill: '#e7f1ec',
        noteFill: '#fbf1e4',
        noteBorder: '#dcc19a',
        noteText: '#5c3a12',
      };
}

/**
 * Shared mermaid settings. `securityLevel: 'strict'` keeps diagram source (which may come from
 * notes distilled out of web pages) from attaching click handlers or raw HTML.
 */
export function buildMermaidConfig(theme: 'light' | 'dark', fontFamily: string = DIAGRAM_FONT) {
  return {
    startOnLoad: false,
    securityLevel: 'strict' as const,
    theme: 'base' as const,
    look: 'classic' as const,
    htmlLabels: false,
    themeVariables: { ...getModernMermaidThemeVars(theme), fontFamily },
    themeCSS: diagramCss(theme),
    flowchart: {
      htmlLabels: false,
      // Right-angled connectors with eased corners read as drawn, where splines read as tangled
      curve: 'rounded' as const,
      nodeSpacing: 40,
      rankSpacing: 44,
      padding: 14,
      diagramPadding: 12,
    },
    sequence: {
      mirrorActors: false,
      width: 132,
      height: 44,
      actorMargin: 48,
      messageMargin: 32,
      boxMargin: 8,
      noteMargin: 10,
      actorFontWeight: 500,
      useMaxWidth: true,
    },
    fontFamily,
    // Sequence diagrams take their actor, message and note sizes from here
    fontSize: 13,
  };
}

export function getModernMermaidThemeVars(theme: 'light' | 'dark') {
  const c = diagramPalette(theme);
  return {
    darkMode: theme === 'dark',
    background: c.paper,
    fontSize: '14px',
    fontFamily: DIAGRAM_FONT,
    textColor: c.ink,
    lineColor: c.line,

    primaryColor: c.nodeFill,
    primaryTextColor: c.ink,
    primaryBorderColor: c.nodeBorder,
    secondaryColor: c.accentFill,
    secondaryTextColor: c.ink,
    secondaryBorderColor: c.accent,
    tertiaryColor: c.groupFill,
    tertiaryTextColor: c.inkSoft,
    tertiaryBorderColor: c.groupBorder,

    mainBkg: c.nodeFill,
    nodeBorder: c.nodeBorder,
    nodeTextColor: c.ink,
    clusterBkg: c.groupFill,
    clusterBorder: c.groupBorder,
    titleColor: c.muted,
    edgeLabelBackground: c.paper,

    // Sequence diagrams
    actorBkg: c.nodeFill,
    actorBorder: c.nodeBorder,
    actorTextColor: c.ink,
    actorLineColor: c.groupBorder,
    signalColor: c.line,
    signalTextColor: c.ink,
    labelBoxBkgColor: c.accentFill,
    labelBoxBorderColor: c.accent,
    labelTextColor: c.accent,
    loopTextColor: c.inkSoft,
    activationBkgColor: c.accentFill,
    activationBorderColor: c.accent,
    sequenceNumberColor: c.paper,

    // Notes (sequence, state, class): the one warm tone
    noteBkgColor: c.noteFill,
    noteBorderColor: c.noteBorder,
    noteTextColor: c.noteText,

    // State and class diagrams
    labelColor: c.ink,
    altBackground: c.groupFill,
    classText: c.ink,

    // Pie slices: the accent, then quieter tones of the same family
    pie1: c.accent,
    pie2: theme === 'dark' ? '#4a8f76' : '#5f9c86',
    pie3: theme === 'dark' ? '#2f5d4d' : '#a7c9bb',
    pie4: theme === 'dark' ? '#b98f55' : '#cfa56a',
    pie5: theme === 'dark' ? '#5c7f9c' : '#7fa3c0',
    pie6: c.muted,
    pie7: c.groupBorder,
    pieStrokeColor: c.paper,
    pieOuterStrokeColor: c.groupBorder,
    pieTitleTextColor: c.ink,
    pieSectionTextColor: theme === 'dark' ? '#0f1a15' : '#ffffff',
    pieLegendTextColor: c.inkSoft,
  };
}

/** Fine control that theme variables do not reach. Mermaid scopes this to the diagram's own id. */
function diagramCss(theme: 'light' | 'dark'): string {
  const c = diagramPalette(theme);
  return `
    .node rect, .node polygon, .node path, .node circle, .node ellipse { stroke-width: 1.1px; }
    .node .label, .node text, .nodeLabel { font-weight: 500; }
    /* A decision is the one place a flowchart asks something: it carries the accent */
    .node polygon.label-container { fill: ${c.accentFill}; stroke: ${c.accent}; }
    .flowchart-link, .edgePath .path, .transition, .relation { stroke-width: 1.1px; }
    .edgeLabel, .edgeLabel text, .edgeLabel .label, .edgeLabel .label text { fill: ${c.muted}; color: ${c.muted}; font-size: 12px; }
    /* A label sits on a patch of paper so the line never runs through its text */
    .edgeLabel rect, .edgeLabel .label rect, .labelBkg { fill: ${c.paper}; opacity: 1; }
    .cluster rect { stroke-width: 1px; stroke-dasharray: 3 3; rx: 8px; ry: 8px; }
    .cluster-label text, .cluster text, .cluster-label .nodeLabel { fill: ${c.muted}; font-size: 12px; font-weight: 600; }
    .actor { stroke-width: 1.1px; }
    text.actor > tspan { font-weight: 500; }
    .actor-line { stroke-width: 1px; stroke-dasharray: 2 4; }
    .messageLine0, .messageLine1 { stroke-width: 1.1px; }
    .note { stroke-width: 1px; }
    .labelBox { stroke-width: 1px; }
    .loopLine { stroke: ${c.groupBorder}; stroke-width: 1px; }
    .stateGroup rect, .statediagram-state rect.basic { stroke-width: 1.1px; }
    g.classGroup rect, .classGroup line, .divider { stroke-width: 1.1px; }
  `;
}

export function ensureMermaidInit(mermaid: MermaidApi, theme: 'light' | 'dark'): void {
  if (lastInitTheme === theme) return;
  mermaid.initialize(buildMermaidConfig(theme));
  lastInitTheme = theme;
}

function parseSvgViewBoxWidth(svgStr: string): number {
  const vb = svgStr.match(/viewBox=["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+[\d.]+\s*["']/i);
  if (vb) {
    const w = parseFloat(vb[1]);
    if (Number.isFinite(w) && w > 0) return w;
  }
  const wAttr = svgStr.match(/\bwidth=["']([\d.]+)(?:px)?["']/i);
  if (wAttr) {
    const w = parseFloat(wAttr[1]);
    if (Number.isFinite(w) && w > 0) return w;
  }
  return 0;
}

/** What the frame calls the diagram, from the first word of its source. */
function diagramKind(code: string): string {
  const head = code.replace(/^\s*(%%\{[\s\S]*?\}%%\s*|%%[^\n]*\n\s*|---[\s\S]*?---\s*)*/, '').match(/^[A-Za-z-]+/)?.[0] ?? '';
  const kinds: Array<[RegExp, string]> = [
    [/^(flowchart|graph)/i, '流程图'],
    [/^sequenceDiagram/i, '时序图'],
    [/^stateDiagram/i, '状态图'],
    [/^classDiagram/i, '类图'],
    [/^erDiagram/i, '实体关系图'],
    [/^gantt/i, '甘特图'],
    [/^pie/i, '饼图'],
    [/^mindmap/i, '思维导图'],
    [/^timeline/i, '时间线'],
    [/^gitGraph/i, 'Git 分支图'],
    [/^journey/i, '旅程图'],
  ];
  return kinds.find(([re]) => re.test(head))?.[1] ?? '图表';
}

function polishMermaidSvg(svgStr: string): string {
  return svgStr.replace(/<rect([^>]*class="basic label-container"[^>]*)>/gi, (m, attrs: string) => {
    if (/\brx=/.test(attrs)) return m;
    return `<rect${attrs} rx="6" ry="6">`;
  });
}

export const MermaidBlock: React.FC<MermaidBlockProps> = ({
  code,
  theme,
  onEdit,
  onOpenWhiteboard,
  compact = false,
  isolated = false,
}) => {
  const reactId = useId().replace(/[:]/g, '');
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [zoomMaximized, setZoomMaximized] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const render = async () => {
      try {
        const mermaid = await loadMermaid();
        if (cancelled) return;
        ensureMermaidInit(mermaid, theme);
        const renderId = `mmd-${reactId}-${Date.now().toString(36)}`;
        const result = await mermaid.render(renderId, code.trim());
        if (!cancelled) {
          setSvg(polishMermaidSvg(result.svg));
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError((err as Error).message || 'Mermaid 语法渲染失败');
        }
      }
    };

    void render();
    return () => {
      cancelled = true;
    };
  }, [code, theme, reactId]);

  useEffect(() => {
    if (!zoomOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomOpen(false);
      if (e.key === '+' || e.key === '=') setZoomScale((s) => Math.min(3, +(s + 0.2).toFixed(2)));
      if (e.key === '-') setZoomScale((s) => Math.max(0.4, +(s - 0.2).toFixed(2)));
      if (e.key === '0') setZoomScale(1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomOpen]);

  const naturalWidth = useMemo(() => parseSvgViewBoxWidth(svg), [svg]);
  const isWideDiagram = naturalWidth > 960;
  const imageSrc = useMemo(() => (isolated && svg ? svgImageSrc(svg) : ''), [isolated, svg]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable: nothing to do
    }
  };

  const handleDownloadSvg = () => {
    if (!svg) return;
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `diagram-${Date.now().toString(36)}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return (
    <>
      <div className="mermaid-card">
        {!compact && (
          <div className="mermaid-toolbar">
            <span className="mermaid-toolbar-title">{diagramKind(code)}</span>
            <div className="mermaid-toolbar-actions">
              {onOpenWhiteboard && (
                <button
                  className="btn btn-sm"
                  onClick={onOpenWhiteboard}
                  title="一键转为 Excalidraw 手绘白板，自由拖拽布局与加批注"
                >
                  <PenTool size={12} />
                  <span>白板编辑</span>
                </button>
              )}
              {onEdit && (
                <button className="btn btn-sm" onClick={onEdit} title="分屏修改 Mermaid 源码">
                  <Pencil size={12} />
                  <span>改源码</span>
                </button>
              )}
              <button
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  setZoomScale(1);
                  setZoomOpen(true);
                }}
                disabled={!svg}
                title="全屏放大查看"
              >
                <Maximize2 size={13} />
              </button>
              <button
                className="btn btn-sm btn-ghost"
                onClick={handleDownloadSvg}
                disabled={!svg}
                title="下载纯矢量 SVG"
              >
                <Download size={13} />
              </button>
              <button
                className="btn btn-sm btn-ghost"
                onClick={handleCopy}
                title={copied ? '已复制 Mermaid 源码' : '复制 Mermaid 源码'}
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
          </div>
        )}

        {error ? (
          <div className="mermaid-error">
            <div>Mermaid 渲染出错：{error}</div>
            <pre style={{ marginTop: 8, background: 'transparent', border: 'none', padding: 0 }}>
              {code}
            </pre>
          </div>
        ) : (
          <div
            className={`mermaid-canvas mermaid-styled ${isWideDiagram ? 'mermaid-wide' : ''}`}
            onClick={() => {
              if (!compact && svg) {
                setZoomScale(1);
                setZoomOpen(true);
              }
            }}
            title={!compact ? '点击放大查看' : undefined}
          >
            <div
              className="mermaid-svg-inner"
              // Drawn at its natural size (so labels keep their real type size), shrunk only when
              // the column is narrower. Without a width the browser falls back to 300px for an SVG.
              style={
                isWideDiagram
                  ? { width: `${Math.min(Math.round(naturalWidth * 0.72), 1480)}px` }
                  : naturalWidth > 0
                    ? { width: `${Math.round(naturalWidth)}px` }
                    : undefined
              }
              {...(isolated ? {} : { dangerouslySetInnerHTML: { __html: svg } })}
            >
              {isolated && imageSrc ? (
                <img
                  src={imageSrc}
                  alt="Mermaid 图"
                  style={{
                    width: naturalWidth > 0 ? `${naturalWidth}px` : '100%',
                    maxWidth: '100%',
                    height: 'auto',
                    display: 'block',
                  }}
                />
              ) : null}
            </div>
          </div>
        )}
      </div>

      {zoomOpen && (
        <div className="modal-backdrop" onClick={() => setZoomOpen(false)}>
          <div
            className={`modal-box mermaid-zoom-modal ${zoomMaximized ? 'is-maximized' : ''}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <span>Mermaid 图表高清预览（{Math.round(zoomScale * 100)}% · 右下角可拖拽调大小）</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  className="btn btn-sm"
                  onClick={() => setZoomScale((s) => Math.max(0.4, +(s - 0.2).toFixed(2)))}
                  title="缩小 (-)"
                >
                  <ZoomOut size={14} />
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => setZoomScale(1)}
                  title="重置缩放 (0)"
                >
                  <RotateCcw size={13} />
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => setZoomScale((s) => Math.min(3, +(s + 0.2).toFixed(2)))}
                  title="放大 (+)"
                >
                  <ZoomIn size={14} />
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => setZoomMaximized((v) => !v)}
                  title={zoomMaximized ? '退出全屏' : '铺满窗口'}
                >
                  {zoomMaximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => setZoomOpen(false)}>
                  <X size={16} />
                </button>
              </div>
            </div>
            <div
              className="mermaid-zoom-stage"
              onWheel={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  setZoomScale((s) =>
                    e.deltaY < 0
                      ? Math.min(3, +(s + 0.15).toFixed(2))
                      : Math.max(0.4, +(s - 0.15).toFixed(2)),
                  );
                }
              }}
            >
              <div
                style={{
                  width:
                    naturalWidth > 0
                      ? `${Math.round(naturalWidth * zoomScale)}px`
                      : `${Math.round(zoomScale * 100)}%`,
                  margin: '0 auto',
                }}
                {...(isolated ? {} : { dangerouslySetInnerHTML: { __html: svg } })}
              >
                {isolated && imageSrc ? (
                  <img src={imageSrc} alt="Mermaid 图" style={{ width: '100%', height: 'auto', display: 'block' }} />
                ) : null}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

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

/**
 * Shared mermaid settings. `securityLevel: 'strict'` keeps diagram source (which may come from
 * notes distilled out of web pages) from attaching click handlers or raw HTML.
 */
export function buildMermaidConfig(theme: 'light' | 'dark', fontFamily: string) {
  return {
    startOnLoad: false,
    securityLevel: 'strict' as const,
    theme: 'base' as const,
    look: 'classic' as const,
    htmlLabels: false,
    themeVariables: getModernMermaidThemeVars(theme),
    flowchart: {
      htmlLabels: false,
      curve: 'basis' as const,
      nodeSpacing: 46,
      rankSpacing: 52,
      padding: 16,
    },
    fontFamily,
  };
}

export function getModernMermaidThemeVars(theme: 'light' | 'dark') {
  if (theme === 'dark') {
    return {
      darkMode: true,
      background: '#161b22',
      primaryColor: '#1e293b',
      primaryTextColor: '#f1f5f9',
      primaryBorderColor: '#3b82f6',
      secondaryColor: '#172554',
      secondaryTextColor: '#e2e8f0',
      secondaryBorderColor: '#60a5fa',
      tertiaryColor: '#1e2430',
      tertiaryTextColor: '#cbd5e1',
      tertiaryBorderColor: '#475569',
      lineColor: '#64748b',
      textColor: '#e2e8f0',
      mainBkg: '#1e293b',
      nodeBorder: '#3b82f6',
      clusterBkg: '#11161f',
      clusterBorder: '#334155',
      edgeLabelBackground: '#161b22',
      fontSize: '14px',
      fontFamily: 'PingFang SC, Microsoft YaHei, Segoe UI, sans-serif',
    };
  }

  return {
    darkMode: false,
    background: '#ffffff',
    primaryColor: '#f0f7ff',
    primaryTextColor: '#0f172a',
    primaryBorderColor: '#3b82f6',
    secondaryColor: '#f8fafc',
    secondaryTextColor: '#1e293b',
    secondaryBorderColor: '#94a3b8',
    tertiaryColor: '#ecfdf5',
    tertiaryTextColor: '#065f46',
    tertiaryBorderColor: '#10b981',
    lineColor: '#64748b',
    textColor: '#1e293b',
    mainBkg: '#f8fafc',
    nodeBorder: '#3b82f6',
    clusterBkg: '#f8fafc',
    clusterBorder: '#cbd5e1',
    edgeLabelBackground: '#ffffff',
    fontSize: '14px',
    fontFamily: 'PingFang SC, Microsoft YaHei, Segoe UI, sans-serif',
  };
}

export function ensureMermaidInit(mermaid: MermaidApi, theme: 'light' | 'dark'): void {
  if (lastInitTheme === theme) return;
  mermaid.initialize(
    buildMermaidConfig(theme, 'PingFang SC, Microsoft YaHei, Segoe UI, sans-serif'),
  );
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

function polishMermaidSvg(svgStr: string): string {
  return svgStr.replace(/<rect([^>]*class="basic label-container"[^>]*)>/gi, (m, attrs: string) => {
    if (/\brx=/.test(attrs)) return m;
    return `<rect${attrs} rx="8" ry="8">`;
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
            <span className="mermaid-toolbar-title">Mermaid 流程图</span>
            <div className="mermaid-toolbar-actions">
              {onOpenWhiteboard && (
                <button
                  className="btn btn-sm btn-primary"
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
              style={
                isWideDiagram
                  ? { width: `${Math.min(Math.round(naturalWidth * 0.72), 1480)}px` }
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

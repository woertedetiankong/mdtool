import React, { useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import { Check, Copy, Download, Maximize2, Minimize2, Pencil, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';

interface SvgBlockProps {
  code: string;
  onEdit?: () => void;
  compact?: boolean;
  /** Show the drawing as an image (see svgImageSrc): used for notes written by someone else. */
  isolated?: boolean;
}

/**
 * Reduce an SVG snippet to plain vector content before it is injected into the page.
 *
 * SVG code blocks come from notes that an AI may have distilled out of arbitrary web pages, so
 * this must be a real HTML sanitizer (DOMPurify's SVG profile), not pattern matching: scripts,
 * event handlers, <foreignObject>/<iframe> and javascript: links are all removed.
 */
export function sanitizeSvgCode(raw: string): string {
  return DOMPurify.sanitize(raw, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['foreignObject', 'script', 'iframe'],
  }).trim();
}

/**
 * Turn (already sanitized) SVG markup into an image URL. Drawn as an <img>, a picture cannot
 * restyle or cover the rest of the page (its <style> and position rules stay inside it), has no
 * clickable links and loads nothing from the network. Empty when there is no <svg> element.
 */
export function svgImageSrc(markup: string): string {
  const doc = new DOMParser().parseFromString(markup, 'text/html');
  const svg = doc.body.querySelector('svg');
  if (!svg) return '';
  // XMLSerializer writes well-formed XML and the SVG namespace an <img> needs
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
}

function parseSvgWidth(svgStr: string): number {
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
  return 820;
}

export const SvgBlock: React.FC<SvgBlockProps> = ({ code, onEdit, compact = false, isolated = false }) => {
  const [copied, setCopied] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [zoomMaximized, setZoomMaximized] = useState(false);

  const safeSvg = useMemo(() => sanitizeSvgCode(code), [code]);
  const isValidSvg = useMemo(() => /<svg[\s>]/i.test(safeSvg) && /<\/svg>/i.test(safeSvg), [safeSvg]);
  const naturalWidth = useMemo(() => parseSvgWidth(safeSvg), [safeSvg]);
  const imageSrc = useMemo(() => (isolated ? svgImageSrc(safeSvg) : ''), [isolated, safeSvg]);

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

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable: nothing to do
    }
  };

  const handleDownload = () => {
    const blob = new Blob([safeSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `architecture-${Date.now().toString(36)}.svg`;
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
            <span className="mermaid-toolbar-title">架构图</span>
            <div className="mermaid-toolbar-actions">
              {onEdit && (
                <button className="btn btn-sm" onClick={onEdit} title="在线修改 SVG 源码并实时预览">
                  <Pencil size={12} />
                  <span>编辑 SVG</span>
                </button>
              )}
              <button
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  setZoomScale(1);
                  setZoomOpen(true);
                }}
                disabled={!isValidSvg}
                title="全屏放大查看"
              >
                <Maximize2 size={13} />
              </button>
              <button
                className="btn btn-sm btn-ghost"
                onClick={handleDownload}
                disabled={!isValidSvg}
                title="下载原生 SVG 文件"
              >
                <Download size={13} />
              </button>
              <button
                className="btn btn-sm btn-ghost"
                onClick={handleCopy}
                title={copied ? '已复制 SVG 源码' : '复制 SVG 源码'}
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
          </div>
        )}

        {!isValidSvg ? (
          <div className="mermaid-error">SVG 代码不完整（缺少 &lt;svg&gt;...&lt;/svg&gt; 标签）</div>
        ) : (
          <div
            className="mermaid-canvas svg-native-canvas"
            onClick={() => {
              if (!compact) {
                setZoomScale(1);
                setZoomOpen(true);
              }
            }}
            title={!compact ? '点击放大查看' : undefined}
          >
            {isolated ? (
              <div className="svg-native-inner" style={{ maxWidth: `${naturalWidth}px` }}>
                <img src={imageSrc} alt="SVG 图" style={{ width: '100%', height: 'auto', display: 'block' }} />
              </div>
            ) : (
              <div
                className="svg-native-inner"
                // Never drawn larger than it was designed, so its type keeps its real size
                style={{ maxWidth: `${naturalWidth}px` }}
                dangerouslySetInnerHTML={{ __html: safeSvg }}
              />
            )}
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
              <span>SVG 矢量架构图高清预览（{Math.round(zoomScale * 100)}% · 右下角可拖拽调大小）</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  className="btn btn-sm"
                  onClick={() => setZoomScale((s) => Math.max(0.4, +(s - 0.2).toFixed(2)))}
                >
                  <ZoomOut size={14} />
                </button>
                <button className="btn btn-sm" onClick={() => setZoomScale(1)}>
                  <RotateCcw size={13} />
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => setZoomScale((s) => Math.min(3, +(s + 0.2).toFixed(2)))}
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
              {isolated ? (
                <img
                  className="svg-native-zoom"
                  src={imageSrc}
                  alt="SVG 图"
                  style={{ width: `${Math.round(naturalWidth * zoomScale)}px`, margin: '0 auto', display: 'block' }}
                />
              ) : (
                <div
                  className="svg-native-zoom"
                  style={{
                    width: `${Math.round(naturalWidth * zoomScale)}px`,
                    margin: '0 auto',
                  }}
                  dangerouslySetInnerHTML={{ __html: safeSvg }}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};

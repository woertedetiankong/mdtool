import React, { useEffect, useRef, useState } from 'react';
import {
  Excalidraw,
  convertToExcalidrawElements,
  exportToSvg,
  loadFromBlob,
} from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { parseMermaidToExcalidraw } from '@excalidraw/mermaid-to-excalidraw';
import { Save, X } from 'lucide-react';

export interface ExcalidrawModalProps {
  mode: 'mermaid' | 'edit-svg' | 'new';
  theme: 'light' | 'dark';
  initialMermaidCode?: string;
  existingAssetUrl?: string;
  saving: boolean;
  onSaveSvg: (svgText: string, options: { replaceMermaid: boolean }) => Promise<void> | void;
  onClose: () => void;
}

type ExcalidrawApiLike = {
  getSceneElements: () => readonly any[];
  getAppState: () => Record<string, any>;
  getFiles: () => Record<string, any>;
  updateScene: (scene: Record<string, any>) => void;
  addFiles: (files: any[]) => void;
  scrollToContent: (target?: any, opts?: { fitToContent?: boolean; animate?: boolean }) => void;
};

const ExcalidrawModal: React.FC<ExcalidrawModalProps> = ({
  mode,
  theme,
  initialMermaidCode,
  existingAssetUrl,
  saving,
  onSaveSvg,
  onClose,
}) => {
  const apiRef = useRef<ExcalidrawApiLike | null>(null);
  const [apiReady, setApiReady] = useState(false);
  const [loading, setLoading] = useState(mode !== 'new');
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [replaceMermaid, setReplaceMermaid] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!apiReady || !apiRef.current) return;
    let cancelled = false;

    const loadInitial = async () => {
      const api = apiRef.current;
      if (!api) return;

      if (mode === 'new') {
        setLoading(false);
        return;
      }

      setLoading(true);
      setStatusNote(null);

      try {
        if (mode === 'mermaid' && initialMermaidCode) {
          const parsed = await parseMermaidToExcalidraw(initialMermaidCode.trim(), {
            themeVariables: {
              fontSize: '18px',
            },
          });
          if (cancelled) return;

          const convertedElements = convertToExcalidrawElements(parsed.elements, {
            regenerateIds: false,
          });

          if (parsed.files) {
            const fileList = Object.values(parsed.files);
            if (fileList.length > 0) {
              api.addFiles(fileList);
            }
          }

          api.updateScene({ elements: convertedElements });
          requestAnimationFrame(() => {
            api.scrollToContent(convertedElements, { fitToContent: true });
          });
          setStatusNote('已从 Mermaid 自动转为可拖拽白板元素，拖动节点、改字或加批注后点保存');
        } else if (mode === 'edit-svg' && existingAssetUrl) {
          const cacheBust = existingAssetUrl.includes('?') ? '&' : '?';
          const res = await fetch(`${existingAssetUrl}${cacheBust}t=${Date.now()}`);
          if (!res.ok) throw new Error(`读取白板图失败 (HTTP ${res.status})`);
          const blob = await res.blob();
          const scene = await loadFromBlob(blob, null, null);
          if (cancelled) return;

          if (scene.files) {
            const fileList = Object.values(scene.files);
            if (fileList.length > 0) {
              api.addFiles(fileList);
            }
          }
          api.updateScene({
            elements: scene.elements || [],
            appState: scene.appState ? { ...scene.appState, theme } : undefined,
          });
          requestAnimationFrame(() => {
            api.scrollToContent(scene.elements, { fitToContent: true });
          });
          setStatusNote('已还原原始白板图层，修改后保存将直接覆盖原 .excalidraw.svg 并自动提交 Git');
        }
      } catch (err) {
        if (!cancelled) {
          setStatusNote(`初始化提示：${(err as Error).message}（你仍可直接在空白画布上绘制）`);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadInitial();
    return () => {
      cancelled = true;
    };
  }, [apiReady, mode, initialMermaidCode, existingAssetUrl, theme]);

  const handleSave = async () => {
    const api = apiRef.current;
    if (!api) return;

    const elements = api.getSceneElements().filter((el: any) => !el.isDeleted);
    if (elements.length === 0) {
      setStatusNote('画布还是空的，请先画几个元素再保存');
      return;
    }

    setExporting(true);
    try {
      const appState = api.getAppState();
      const files = api.getFiles();
      const svgEl = await exportToSvg({
        elements: elements as any,
        appState: {
          ...appState,
          exportBackground: true,
          exportWithDarkMode: false,
          exportEmbedScene: true,
          viewBackgroundColor: '#ffffff',
        },
        files: files as any,
        exportPadding: 24,
      });

      const serializer = new XMLSerializer();
      const svgText = serializer.serializeToString(svgEl);
      await onSaveSvg(svgText, { replaceMermaid });
    } catch (err) {
      setStatusNote(`导出白板 SVG 失败：${(err as Error).message}`);
    } finally {
      setExporting(false);
    }
  };

  // A stray click outside the canvas must never throw a drawing away: the backdrop does not
  // close this modal, and the close button asks first when there is something on the canvas.
  const requestClose = () => {
    const hasDrawing = Boolean(
      apiRef.current?.getSceneElements().some((el: any) => !el.isDeleted),
    );
    if (!hasDrawing || window.confirm('关闭白板？尚未保存的修改将会丢失。')) {
      onClose();
    }
  };

  const titleText =
    mode === 'mermaid'
      ? 'Excalidraw 白板微调（Mermaid 已自动转为可拖拽矢量元素）'
      : mode === 'edit-svg'
        ? 'Excalidraw 白板二次编辑（.excalidraw.svg）'
        : '新建 Excalidraw 手绘白板图';

  return (
    <div className="modal-backdrop excalidraw-backdrop">
      <div className="modal-box excalidraw-modal">
        <div className="modal-header">
          <span>{titleText}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {mode === 'mermaid' && (
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12.5,
                  fontWeight: 400,
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={replaceMermaid}
                  onChange={(e) => setReplaceMermaid(e.target.checked)}
                />
                <span>替换原 Mermaid 块（可随时一键还原）</span>
              </label>
            )}
            <button
              className="btn btn-primary btn-sm"
              disabled={saving || exporting || loading}
              onClick={handleSave}
            >
              <Save size={14} />
              <span>{saving || exporting ? '正在保存...' : '保存到笔记 (.excalidraw.svg)'}</span>
            </button>
            <button className="btn btn-ghost btn-sm" onClick={requestClose} title="关闭">
              <X size={16} />
            </button>
          </div>
        </div>

        {statusNote && <div className="excalidraw-status-bar">{statusNote}</div>}

        <div className="excalidraw-stage">
          {loading && (
            <div className="excalidraw-loading-overlay">正在加载白板画布...</div>
          )}
          <Excalidraw
            excalidrawAPI={(api) => {
              apiRef.current = api as unknown as ExcalidrawApiLike;
              setApiReady(true);
            }}
            theme={theme}
            langCode="zh-CN"
            UIOptions={{
              canvasActions: {
                loadScene: false,
                saveToActiveFile: false,
              },
            }}
          />
        </div>
      </div>
    </div>
  );
};

export default ExcalidrawModal;

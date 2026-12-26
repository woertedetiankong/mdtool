import React, { useDeferredValue, useEffect, useRef, useState } from 'react';
import { ImagePlus, Save, X } from 'lucide-react';
import { api, relativePathToAsset } from '../api';
import { mediaProblem, pastedMedia } from './CardComposer';
import { MarkdownRenderer } from './MarkdownRenderer';

interface MarkdownEditorProps {
  docPath: string;
  initialContent: string;
  theme: 'light' | 'dark';
  slugMap?: Record<string, string>;
  saving: boolean;
  onSave: (content: string, commitMessage?: string) => void;
  onCancel: () => void;
  onNotify: (msg: string) => void;
  /** Called whenever the "has unsaved changes" state flips (and with false on unmount). */
  onDirtyChange?: (dirty: boolean) => void;
}

export const MarkdownEditor: React.FC<MarkdownEditorProps> = ({
  docPath,
  initialContent,
  theme,
  slugMap,
  saving,
  onSave,
  onCancel,
  onNotify,
  onDirtyChange,
}) => {
  const [content, setContent] = useState(initialContent);
  const [commitMessage, setCommitMessage] = useState('');
  const [uploading, setUploading] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  // The preview may lag a keystroke behind so typing stays responsive in long notes
  const previewContent = useDeferredValue(content);

  // Compare against the content this editing session started from
  const baseContentRef = useRef(initialContent);
  const dirty = content !== baseContentRef.current;

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    return () => onDirtyChange?.(false);
  }, [onDirtyChange]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!saving) onSave(content, commitMessage || undefined);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [content, commitMessage, onSave, saving]);

  const insertAtCursor = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      setContent((prev) => `${prev}\n${snippet}\n`);
      return;
    }
    // Read the selection now and splice into the latest content: this runs after an async
    // upload, and the user may have kept typing in the meantime.
    const start = el.selectionStart;
    const end = el.selectionEnd;
    setContent((prev) => {
      const from = Math.min(start, prev.length);
      const to = Math.min(Math.max(end, from), prev.length);
      return prev.slice(0, from) + snippet + prev.slice(to);
    });
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const uploadFile = async (file: File) => {
    const problem = mediaProblem(file);
    if (problem) {
      onNotify(problem);
      return;
    }
    setUploading(true);
    try {
      const slug = docPath.replace(/^topics\//, '').replace(/\.md$/i, '').replace(/\//g, '-');
      const res = await api.uploadFile(slug, file.name, file);
      const rel = relativePathToAsset(docPath, res.assetRelPath);
      insertAtCursor(`\n![${file.name.replace(/\.[^.]+$/, '') || '截图'}](${rel})\n`);
      onNotify(`已归档到 ${res.assetRelPath}`);
    } catch (err) {
      onNotify(`没有传上：${(err as Error).message}`);
    } finally {
      setUploading(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const file = pastedMedia(e.target, e.clipboardData);
    if (!file) return;
    e.preventDefault();
    void uploadFile(file);
  };

  return (
    <div className="editor-layout">
      <div className="editor-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span>编辑模式 · 截图可以直接粘贴，会归档到 assets/</span>
          <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
            <ImagePlus size={13} />
            <span>{uploading ? '正在上传…' : '插入图片或视频'}</span>
            <input
              type="file"
              accept="image/*,video/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void uploadFile(file);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            className="input"
            style={{ width: 240, padding: '5px 9px', fontSize: 12.5 }}
            placeholder="可选：Git 提交备注..."
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
          />
          <button className="btn btn-sm" onClick={onCancel}>
            <X size={13} />
            <span>退出</span>
          </button>
          <button
            className="btn btn-primary btn-sm"
            disabled={saving}
            onClick={() => onSave(content, commitMessage || undefined)}
          >
            <Save size={13} />
            <span>{saving ? '保存中...' : '保存 (Ctrl+S)'}</span>
          </button>
        </div>
      </div>

      <div className="editor-panes">
        <textarea
          ref={textareaRef}
          className="editor-textarea"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onPaste={handlePaste}
          spellCheck={false}
        />
        <div className="editor-preview">
          <MarkdownRenderer
            content={previewContent}
            docPath={docPath}
            theme={theme}
            slugMap={slugMap}
          />
        </div>
      </div>
    </div>
  );
};

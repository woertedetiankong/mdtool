import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, Save, X } from 'lucide-react';
import { api, relativePathToAsset } from '../api';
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
}) => {
  const [content, setContent] = useState(initialContent);
  const [commitMessage, setCommitMessage] = useState('');
  const [uploading, setUploading] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        onSave(content, commitMessage || undefined);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [content, commitMessage, onSave]);

  const insertAtCursor = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      setContent((prev) => `${prev}\n${snippet}\n`);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = content.slice(0, start) + snippet + content.slice(end);
    setContent(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const uploadFile = async (file: File) => {
    setUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.readAsDataURL(file);
      });
      const slug = docPath.replace(/^topics\//, '').replace(/\.md$/i, '').replace(/\//g, '-');
      const res = await api.uploadAsset(slug, file.name || 'screenshot.png', dataUrl);
      const rel = relativePathToAsset(docPath, res.assetRelPath);
      insertAtCursor(`\n![${file.name.replace(/\.[^.]+$/, '') || '截图'}](${rel})\n`);
      onNotify(`图片已归档到 ${res.assetRelPath}`);
    } catch (err) {
      onNotify(`上传图片失败：${(err as Error).message}`);
    } finally {
      setUploading(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void uploadFile(file);
          return;
        }
      }
    }
  };

  return (
    <div className="editor-layout">
      <div className="editor-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span>编辑模式 · 支持直接 Ctrl+V 粘贴截图自动归档到 assets/</span>
          <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
            <ImagePlus size={13} />
            <span>{uploading ? '上传中...' : '插入图片'}</span>
            <input
              type="file"
              accept="image/*"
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
          <MarkdownRenderer content={content} docPath={docPath} theme={theme} slugMap={slugMap} />
        </div>
      </div>
    </div>
  );
};

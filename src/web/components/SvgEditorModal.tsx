import React, { useCallback, useEffect, useState } from 'react';
import { Save, X } from 'lucide-react';
import { confirmDiscard } from '../utils/confirm';
import { SvgBlock } from './SvgBlock';

interface SvgEditorModalProps {
  initialCode: string;
  saving: boolean;
  onSave: (newCode: string) => void;
  onClose: () => void;
}

export const SvgEditorModal: React.FC<SvgEditorModalProps> = ({
  initialCode,
  saving,
  onSave,
  onClose,
}) => {
  const [code, setCode] = useState(initialCode);
  const [debounced, setDebounced] = useState(initialCode);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(code), 180);
    return () => clearTimeout(t);
  }, [code]);

  // Closing by Esc / backdrop / cancel asks first when the code was changed
  const requestClose = useCallback(() => {
    if (confirmDiscard(code !== initialCode, 'SVG源码有未保存的修改，确定要放弃吗？')) onClose();
  }, [code, initialCode, onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!saving && code.trim()) onSave(code);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [code, requestClose, onSave, saving]);

  return (
    <div className="modal-backdrop" onClick={requestClose}>
      <div className="modal-box modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>在线编辑 SVG 矢量架构图（左侧改源码，右侧实时预览）</span>
          <button className="btn btn-ghost btn-sm" onClick={requestClose}>
            <X size={16} />
          </button>
        </div>

        <div className="editor-panes" style={{ flex: 1 }}>
          <textarea
            className="editor-textarea"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            spellCheck={false}
            placeholder="<svg viewBox='0 0 800 400' xmlns='http://www.w3.org/2000/svg'>...</svg>"
          />
          <div className="editor-preview">
            <SvgBlock code={debounced} compact />
          </div>
        </div>

        <div className="modal-footer">
          <span style={{ marginRight: 'auto', fontSize: 12, color: 'var(--text-muted)' }}>
            提示：保存后将自动更新原 Markdown 文件并生成一条 Git 提交记录
          </span>
          <button className="btn" onClick={requestClose}>
            取消
          </button>
          <button
            className="btn btn-primary"
            disabled={saving || !code.trim()}
            onClick={() => onSave(code)}
          >
            <Save size={14} />
            <span>{saving ? '保存中...' : '保存 SVG (Ctrl+S)'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

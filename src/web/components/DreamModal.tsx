import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  GitMerge,
  Loader2,
  MoonStar,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  DreamProposal,
  DreamProviderType,
  DreamStatus,
  TreeNode,
  WikiStats,
} from '../types';

interface DreamModalProps {
  status: DreamStatus;
  onStatusUpdated: (next: DreamStatus) => void;
  onApplied: (payload: {
    appliedMerges: number;
    appliedUpdates: number;
    updatedIndex: boolean;
    repointedLinks: number;
    repointedFiles: number;
    commitHash?: string;
    dreamStatus: DreamStatus;
    tree: TreeNode[];
    stats: WikiStats;
    slugMap: Record<string, string>;
  }) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

const PROVIDER_PRESETS: Array<{
  provider: DreamProviderType;
  label: string;
  baseUrl: string;
  model: string;
  urlPlaceholder: string;
  modelPlaceholder: string;
}> = [
  {
    provider: 'openai',
    label: 'OpenAI 兼容接口',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-6-luna',
    urlPlaceholder: 'https://api.openai.com/v1（也支持 DeepSeek / 各类中转站）',
    modelPlaceholder: 'gpt-6-luna / deepseek-chat',
  },
  {
    provider: 'anthropic',
    label: 'Claude 兼容接口',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-haiku-5-5',
    urlPlaceholder: 'https://api.anthropic.com（或 Claude 兼容中转站地址）',
    modelPlaceholder: 'claude-haiku-5-5',
  },
];

/** Lists what a suggestion would drop from the current note(s), so the user checks before applying. */
const LostContentNote: React.FC<{ items?: string[] }> = ({ items }) => {
  if (!items?.length) return null;
  const shown = items.slice(0, 6);
  return (
    <div style={{ fontSize: 12, color: 'var(--warning)', marginTop: 4, lineHeight: 1.5 }}>
      <div>新内容里找不到原文的以下部分，已默认不勾选：</div>
      <ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>
        {shown.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
        {items.length > shown.length && <li>…等共 {items.length} 处</li>}
      </ul>
    </div>
  );
};

export const DreamModal: React.FC<DreamModalProps> = ({
  status,
  onStatusUpdated,
  onApplied,
  onNotify,
  onClose,
}) => {
  const [provider, setProvider] = useState<DreamProviderType>(status.apiConfig.provider || 'openai');
  const [baseUrl, setBaseUrl] = useState(status.apiConfig.baseUrl);
  const [model, setModel] = useState(status.apiConfig.model);
  const [apiKey, setApiKey] = useState('');
  const [showConfig, setShowConfig] = useState(!status.apiConfig.hasApiKey);

  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<DreamProposal | null>(null);

  const [selectedMerges, setSelectedMerges] = useState<Record<number, boolean>>({});
  const [selectedUpdates, setSelectedUpdates] = useState<Record<number, boolean>>({});
  const [applyIndex, setApplyIndex] = useState(true);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const handleCopyOrganize = async () => {
    try {
      await navigator.clipboard.writeText('/wiki organize');
    } catch {
      onNotify('复制失败，请手动输入 /wiki organize');
      return;
    }
    setCopiedCmd(true);
    onNotify('已复制 /wiki organize，直接粘到 Antigravity / Claude Code / Codex 即可免费整理');
    setTimeout(() => setCopiedCmd(false), 1800);
  };

  // An analysis costs time and tokens: a stray click on the backdrop must not discard it
  const handleBackdropClick = () => {
    if (running || applying || proposal) return;
    onClose();
  };

  const someMergeUnchecked = Boolean(proposal?.merges.some((_m, i) => !selectedMerges[i]));

  const handleSaveConfigOnly = async () => {
    setError(null);
    try {
      const updated = await api.saveDreamConfig({
        provider,
        baseUrl,
        model,
        apiKey: apiKey.trim() || undefined,
      });
      onStatusUpdated(updated);
      setApiKey('');
      onNotify('已保存做梦整理模型配置（仅存在本机 ~/.mdtool/config.json）');
      if (updated.apiConfig.hasApiKey) setShowConfig(false);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleRunPreview = async () => {
    setRunning(true);
    setError(null);
    setProposal(null);
    try {
      const res = await api.previewDream({
        provider,
        baseUrl,
        model,
        apiKey: apiKey.trim() || undefined,
      });
      const freshStatus = await api.getDreamStatus();
      onStatusUpdated(freshStatus);
      setApiKey('');

      setProposal(res);
      const mSel: Record<number, boolean> = {};
      // A suggestion that drops code, images, CONFLICT/history lines or links starts unchecked
      res.merges.forEach((m, i) => {
        mSel[i] = !m.lostContent?.length;
      });
      const uSel: Record<number, boolean> = {};
      res.updates.forEach((u, i) => {
        uSel[i] = !u.lostContent?.length;
      });
      setSelectedMerges(mSel);
      setSelectedUpdates(uSel);
      setApplyIndex(Boolean(res.newIndexContent));
      setShowConfig(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const handleApply = async () => {
    if (!proposal) return;
    setApplying(true);
    setError(null);
    try {
      const merges = proposal.merges.filter((_m, i) => selectedMerges[i]);
      const updates = proposal.updates.filter((_u, i) => selectedUpdates[i]);
      const res = await api.applyDream({
        merges,
        updates,
        newIndexContent: applyIndex ? proposal.newIndexContent : undefined,
        summary: proposal.summary,
      });
      onApplied(res);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setApplying(false);
    }
  };

  const totalActionable =
    (proposal?.merges.filter((_m, i) => selectedMerges[i]).length || 0) +
    (proposal?.updates.filter((_u, i) => selectedUpdates[i]).length || 0) +
    (proposal?.newIndexContent && applyIndex ? 1 : 0);

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div
        className="modal-box"
        style={{ maxWidth: 680 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <MoonStar size={17} style={{ color: 'var(--accent)' }} />
            <span>一键深度整理（做梦机制 · Dream）</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowConfig((v) => !v)}
              title="配置小模型 API"
            >
              <Settings2 size={14} />
              <span>模型配置</span>
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Status summary banner */}
          <div className="dream-banner">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ fontSize: 13 }}>
                当前共 <strong>{status.totalDocs}</strong> 篇笔记 · 距上次整理有{' '}
                <strong>{status.commitsSinceDream}</strong> 次变动
                {status.lastDreamAt && (
                  <span style={{ color: 'var(--text-muted)', marginLeft: 8, fontSize: 12 }}>
                    （上次：{new Date(status.lastDreamAt).toLocaleString('zh-CN')}）
                  </span>
                )}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleCopyOrganize}
                title="不配 API Key 也能整理：复制后粘给 Antigravity / Claude Code / Codex"
              >
                {copiedCmd ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedCmd ? '已复制 /wiki organize' : '零 Key 复制 /wiki organize'}</span>
              </button>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>
              自动扫描全库：合并重复碎片、补齐 YAML Frontmatter 与 <code>[[slug]]</code> 内链、标出跨文档{' '}
              <code>CONFLICT</code>、重建 <code>_index.md</code>。先预览提案再应用，且自动提交 Git 随时可回滚。
            </div>
          </div>

          {/* API Config Panel */}
          {showConfig && (
            <div className="dream-config-card">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                {PROVIDER_PRESETS.map((p) => (
                  <button
                    key={p.provider}
                    type="button"
                    className={`btn btn-sm ${provider === p.provider ? 'btn-primary' : ''}`}
                    onClick={() => {
                      setProvider(p.provider);
                      setBaseUrl(p.baseUrl);
                      setModel(p.model);
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 190px', gap: 10 }}>
                <div>
                  <label className="dream-label">
                    {provider === 'anthropic' ? 'Claude 兼容 Base URL' : 'OpenAI 兼容 Base URL'}
                  </label>
                  <input
                    className="input"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={
                      PROVIDER_PRESETS.find((p) => p.provider === provider)?.urlPlaceholder
                    }
                    style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
                  />
                </div>
                <div>
                  <label className="dream-label">模型名称</label>
                  <input
                    className="input"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={
                      PROVIDER_PRESETS.find((p) => p.provider === provider)?.modelPlaceholder
                    }
                    style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
                  />
                </div>
              </div>

              <div style={{ marginTop: 10 }}>
                <label className="dream-label">
                  API Key（仅存本机 <code>~/.mdtool/config.json</code>，绝不上传或写入知识库
                  {status.apiConfig.hasApiKey ? ` · 已保存 ${status.apiConfig.maskedApiKey}` : ''}）
                </label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="input"
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={
                      status.apiConfig.hasApiKey
                        ? '留空则继续使用已保存的 Key，输入新 Key 将覆盖'
                        : provider === 'anthropic'
                          ? 'sk-ant-...'
                          : 'sk-...'
                    }
                    style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
                  />
                  <button type="button" className="btn btn-sm" onClick={handleSaveConfigOnly}>
                    保存配置
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Error Banner */}
          {error && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--danger-soft)',
                color: 'var(--danger)',
                fontSize: 12.5,
                lineHeight: 1.5,
              }}
            >
              {error}
            </div>
          )}

          {/* Proposal Preview */}
          {proposal && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="dream-summary-box">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 13.5 }}>
                  <CheckCircle2 size={15} style={{ color: 'var(--success)' }} />
                  <span>
                    整理分析完成（扫描 {proposal.docsScanned}
                    {proposal.docsTotal && proposal.docsTotal > proposal.docsScanned
                      ? ` / ${proposal.docsTotal}`
                      : ''}{' '}
                    篇 · 模型 {proposal.modelUsed}）
                  </span>
                </div>
                <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                  {proposal.summary}
                </p>
              </div>

              {proposal.warnings && proposal.warnings.length > 0 && (
                <div className="md-alert alert-note" style={{ margin: 0 }}>
                  <div className="md-alert-title">
                    <AlertTriangle size={14} />
                    <span>本次整理的范围说明</span>
                  </div>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                    {proposal.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {proposal.conflictsFound.length > 0 && (
                <div className="md-alert alert-warning" style={{ margin: 0 }}>
                  <div className="md-alert-title">
                    <AlertTriangle size={14} />
                    <span>发现 {proposal.conflictsFound.length} 处跨文档潜在冲突</span>
                  </div>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                    {proposal.conflictsFound.map((c, i) => (
                      <li key={i}>
                        <strong>{c.paths.join(' vs ')}</strong>：{c.description}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {proposal.merges.length > 0 && (
                <div>
                  <div className="dream-section-title">
                    <GitMerge size={14} />
                    <span>重复词条合并建议（{proposal.merges.length}）</span>
                  </div>
                  {proposal.merges.map((m, i) => (
                    <label key={i} className="dream-item-row">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedMerges[i])}
                        onChange={(e) =>
                          setSelectedMerges((prev) => ({ ...prev, [i]: e.target.checked }))
                        }
                      />
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>
                          将 <code>{m.mergePaths.join(', ')}</code> 合并入 <code>{m.keepPath}</code>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                          {m.reason}
                        </div>
                        <LostContentNote items={m.lostContent} />
                      </div>
                    </label>
                  ))}
                </div>
              )}

              {proposal.updates.length > 0 && (
                <div>
                  <div className="dream-section-title">
                    <Sparkles size={14} />
                    <span>单篇结构 / 内链 / 冲突优化（{proposal.updates.length}）</span>
                  </div>
                  {proposal.updates.map((u, i) => (
                    <label key={i} className="dream-item-row">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedUpdates[i])}
                        onChange={(e) =>
                          setSelectedUpdates((prev) => ({ ...prev, [i]: e.target.checked }))
                        }
                      />
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>
                          <code>{u.path}</code>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                          {u.reason}
                        </div>
                        <LostContentNote items={u.lostContent} />
                      </div>
                    </label>
                  ))}
                </div>
              )}

              {proposal.newIndexContent && (
                <label className="dream-item-row">
                  <input
                    type="checkbox"
                    checked={applyIndex}
                    onChange={(e) => setApplyIndex(e.target.checked)}
                  />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      同步重建根目录 <code>_index.md</code> 分类导航地图
                    </div>
                    {someMergeUnchecked && applyIndex && (
                      <div style={{ fontSize: 12, color: 'var(--warning)', marginTop: 2 }}>
                        新索引是按「全部合并建议都应用」生成的；你取消了部分合并，建议同时取消本项，以免索引出现死链或漏掉词条。
                      </div>
                    )}
                  </div>
                </label>
              )}

              {proposal.merges.length === 0 &&
                proposal.updates.length === 0 &&
                !proposal.newIndexContent && (
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: '6px 2px' }}>
                    ✨ 当前知识库已经很整洁，暂无必须改动的文档。
                  </div>
                )}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            关闭
          </button>

          {!proposal ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={running}
              onClick={handleRunPreview}
            >
              {running ? <Loader2 size={14} className="spin" /> : <MoonStar size={14} />}
              <span>{running ? '正在做梦分析中（约 10~30 秒）...' : '开始做梦分析（仅预览）'}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn"
                disabled={running || applying}
                onClick={handleRunPreview}
              >
                重新分析
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={applying}
                onClick={handleApply}
              >
                {applying ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                <span>
                  {applying
                    ? '正在应用并提交 Git...'
                    : totalActionable > 0
                      ? `应用所选 ${totalActionable} 项整理并提交 Git`
                      : '标记已完成本次整理'}
                </span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

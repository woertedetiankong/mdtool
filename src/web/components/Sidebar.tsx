import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderCog,
  FolderOpen,
  GalleryVerticalEnd,
  Inbox,
  LineChart,
  MoonStar,
  PanelLeftClose,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { DreamStatus, TreeNode, WikiStats } from '../types';

/** Shown in the tooltips of the buttons that hide and show the sidebar. */
export const SIDEBAR_SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘\\' : 'Ctrl+\\';

interface SidebarProps {
  tree: TreeNode[];
  /** The same tree without its cards, which live on the wall. */
  longTree: TreeNode[];
  longCount: number;
  stats: WikiStats | null;
  dreamStatus: DreamStatus | null;
  activePath: string;
  /** What the main area shows; a note is highlighted only while one is read as a page. */
  view: 'cards' | 'doc' | 'atlas';
  cardCount: number;
  phenomenaCount: number;
  onOpenCards: () => void;
  onOpenAtlas: () => void;
  onNewCard: () => void;
  onSelect: (path: string) => void;
  onOpenSearch: () => void;
  onNewDoc: () => void;
  /** A `.mdpack` file the user picked to preview and maybe save. */
  onImportPack: (file: File) => void;
  onRefresh: () => void;
  onOpenDirSettings: () => void;
  onOpenDream: () => void;
  /** The sidebar is hidden (the top bar shows a button that brings it back). */
  collapsed: boolean;
  onToggleCollapse: () => void;
}

function collectConflictNodes(nodes: TreeNode[]): TreeNode[] {
  const out: TreeNode[] = [];
  for (const n of nodes) {
    if (n.type === 'file' && n.hasConflict) out.push(n);
    if (n.children) out.push(...collectConflictNodes(n.children));
  }
  return out;
}

export const Sidebar: React.FC<SidebarProps> = ({
  tree,
  longTree,
  longCount,
  stats,
  dreamStatus,
  activePath,
  view,
  cardCount,
  phenomenaCount,
  onOpenCards,
  onOpenAtlas,
  onNewCard,
  onSelect,
  onOpenSearch,
  onNewDoc,
  onImportPack,
  onRefresh,
  onOpenDirSettings,
  onOpenDream,
  collapsed: hidden,
  onToggleCollapse,
}) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const packInputRef = useRef<HTMLInputElement>(null);
  const [onlyConflicts, setOnlyConflicts] = useState(false);
  // Long notes stay out of the way until asked for; the choice is remembered
  const [notesOpen, setNotesOpen] = useState(() => localStorage.getItem('mdtool-long-notes') === 'open');
  const toggleNotes = () => {
    localStorage.setItem('mdtool-long-notes', notesOpen ? 'closed' : 'open');
    setNotesOpen(!notesOpen);
  };

  const conflictNodes = useMemo(() => collectConflictNodes(tree), [tree]);

  const toggleFolder = (path: string) => {
    setCollapsed((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const renderNode = (node: TreeNode, depth = 0) => {
    const paddingLeft = 8 + depth * 14;

    if (node.type === 'folder') {
      const isCollapsed = Boolean(collapsed[node.path]);
      return (
        <div key={node.path}>
          <div
            className="tree-item"
            style={{ paddingLeft }}
            onClick={() => toggleFolder(node.path)}
          >
            {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            {isCollapsed ? <Folder size={15} /> : <FolderOpen size={15} />}
            <span className="tree-item-label">{node.title}</span>
          </div>
          {!isCollapsed &&
            node.children?.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    const isActive = view === 'doc' && node.path === activePath;
    return (
      <div
        key={node.path}
        className={`tree-item ${isActive ? 'active' : ''}`}
        style={{ paddingLeft: paddingLeft + 6 }}
        onClick={() => onSelect(node.path)}
        title={node.hasConflict ? `${node.path}（包含待裁决 CONFLICT）` : node.path}
      >
        {node.card ? (
          <GalleryVerticalEnd size={14} style={{ flexShrink: 0 }} />
        ) : (
          <FileText size={14} style={{ flexShrink: 0 }} />
        )}
        <span className="tree-item-label">{node.title}</span>
        {node.hasConflict && (
          <span className="conflict-badge" title="包含待裁决的 CONFLICT 冲突">
            <AlertTriangle size={12} />
          </span>
        )}
      </div>
    );
  };

  return (
    <aside className={`sidebar ${hidden ? 'is-collapsed' : ''}`} aria-hidden={hidden}>
      <div className="sidebar-header">
        <div className="brand">
          <span className="brand-badge">
            <BookOpen size={15} />
          </span>
          <span>MDTool Wiki</span>
        </div>
        <div className="sidebar-header-actions">
          <button
            className="btn btn-ghost btn-sm"
            onClick={onRefresh}
            title="刷新本地文件列表"
            aria-label="刷新本地文件列表"
          >
            <RefreshCw size={14} />
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={onToggleCollapse}
            title={`收起侧栏（${SIDEBAR_SHORTCUT}）`}
            aria-label="收起侧栏"
          >
            <PanelLeftClose size={15} />
          </button>
        </div>
      </div>

      <button className="sidebar-search-btn" onClick={onOpenSearch}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Search size={14} />
          <span>搜索卡片和笔记…</span>
        </span>
        <span className="kbd">Ctrl K</span>
      </button>

      <div className="sidebar-actions">
        <button
          className="btn btn-sm"
          style={{ flex: 1 }}
          onClick={onNewCard}
          title="写一张新卡片（也可以把视频或图片直接拖进窗口）"
        >
          <Plus size={14} />
          <span>新卡片</span>
        </button>
        <button
          className="btn btn-sm"
          onClick={() => packInputRef.current?.click()}
          title="打开别人发给你的 .mdpack 分享文件：先预览，再决定是否保存（也可以把文件直接拖进窗口）"
        >
          <Inbox size={14} />
          <span>导入分享</span>
        </button>
        <input
          ref={packInputRef}
          type="file"
          accept=".mdpack"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onImportPack(file);
            e.target.value = '';
          }}
        />
        {conflictNodes.length > 0 && (
          <button
            className={`btn btn-sm ${onlyConflicts ? 'btn-warning-active' : ''}`}
            onClick={() => setOnlyConflicts((v) => !v)}
            title="只看包含待裁决 CONFLICT 冲突的笔记"
          >
            <AlertTriangle size={13} style={{ color: 'var(--warning)' }} />
            <span>{conflictNodes.length}</span>
          </button>
        )}
      </div>

      <button
        type="button"
        className={`sidebar-atlas-btn ${view === 'cards' ? 'active' : ''}`}
        onClick={onOpenCards}
      >
        <GalleryVerticalEnd size={15} />
        <span>卡片墙</span>
        <span className="count">{cardCount}</span>
      </button>
      <button
        type="button"
        className={`sidebar-atlas-btn ${view === 'atlas' ? 'active' : ''}`}
        onClick={onOpenAtlas}
        title="按症状浏览训练现象"
      >
        <LineChart size={15} />
        <span>训练现象</span>
        <span className="count">{phenomenaCount}</span>
      </button>

      <div className="sidebar-notes-head">
        <button type="button" onClick={toggleNotes} aria-expanded={notesOpen || onlyConflicts} disabled={onlyConflicts}>
          {notesOpen || onlyConflicts ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span>{onlyConflicts ? '有待裁决冲突的' : '长笔记'}</span>
          <span className="count">{onlyConflicts ? conflictNodes.length : longCount}</span>
        </button>
        {!onlyConflicts && (
          <button type="button" className="is-icon" onClick={onNewDoc} title="写一篇长笔记" aria-label="写一篇长笔记">
            <Plus size={14} />
          </button>
        )}
      </div>
      <div className="sidebar-tree">
        {onlyConflicts
          ? conflictNodes.map((node) => renderNode(node, 0))
          : notesOpen && longTree.map((node) => renderNode(node, 0))}
      </div>

      <div className="sidebar-dream-wrap">
        <button
          type="button"
          className={`sidebar-dream-btn ${dreamStatus?.shouldRemind ? 'dream-remind' : ''}`}
          onClick={onOpenDream}
          title="打开「做梦整理」：合并重复词条、补全内链与跨文档冲突检查"
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <MoonStar size={14} />
            <span>做梦整理</span>
          </span>
          <span className="dream-pill">
            {dreamStatus?.shouldRemind && dreamStatus.remindReason
              ? dreamStatus.remindReason
              : dreamStatus && dreamStatus.commitsSinceDream > 0
                ? `+${dreamStatus.commitsSinceDream} 次变动`
                : '已整理'}
          </span>
        </button>
      </div>

      {stats && (
        <div className="sidebar-footer">
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>{stats.totalCards} 张卡片</span>
            <span>{longCount} 篇长笔记</span>
          </div>
          <button
            type="button"
            className="sidebar-path-btn"
            onClick={onOpenDirSettings}
            title={`当前位置：${stats.wikiDir}\n点击自定义知识库存放位置`}
          >
            <FolderCog size={13} style={{ flexShrink: 0, color: 'var(--accent)' }} />
            <span className="sidebar-path">{stats.wikiDir}</span>
          </button>
        </div>
      )}
    </aside>
  );
};

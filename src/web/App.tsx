import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  FileDown,
  History,
  Moon,
  MoreHorizontal,
  PanelLeftOpen,
  PenTool,
  Pencil,
  Share2,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { localDateString } from '../shared/frontmatter';
import { api, isApiError, relativePathToAsset } from './api';
import { Atlas, PHENOMENA_DIR, collectPhenomena } from './components/Atlas';
import { DreamModal } from './components/DreamModal';
import { GitHistoryDrawer } from './components/GitHistoryDrawer';
import { ImportPackDialog } from './components/ImportPackDialog';
import { MarkdownEditor } from './components/MarkdownEditor';
import { MarkdownRenderer } from './components/MarkdownRenderer';
import { MermaidEditorModal } from './components/MermaidEditorModal';
import { SearchModal } from './components/SearchModal';
import { ShareDialog } from './components/ShareDialog';
import { SIDEBAR_SHORTCUT, Sidebar } from './components/Sidebar';
import { SvgEditorModal } from './components/SvgEditorModal';
import { WikiDirModal } from './components/WikiDirModal';
import type { DreamStatus, TreeNode, WikiDocument, WikiStats } from './types';
import { PACK_EXTENSION, type PackSummary } from '../shared/notePack';
import { confirmDiscard } from './utils/confirm';
import {
  replaceMermaidBlock,
  replaceSvgBlock,
  restoreMermaidFromWhiteboard,
  updateMermaidWithWhiteboard,
} from './utils/fencedBlocks';
import { parseFrontmatterClient, type TocHeading } from './utils/markdownMeta';

const ExcalidrawModal = lazy(() => import('./components/ExcalidrawModal'));

type WhiteboardSession =
  | { mode: 'mermaid'; blockIndex: number; code: string }
  | { mode: 'edit-svg'; assetRelPath: string; assetUrl: string }
  | { mode: 'new' };

/** Thrown when the user declines to overwrite a note that changed on disk while they edited it. */
class SaveCancelled extends Error {}

/** File-name stem for a new note: keeps letters/digits of any script, so Chinese titles survive. */
function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || `note-${Date.now().toString(36)}`;
}

function findFirstDoc(nodes: TreeNode[]): string | null {
  for (const n of nodes) {
    if (n.type === 'file') return n.path;
    if (n.children) {
      const found = findFirstDoc(n.children);
      if (found) return found;
    }
  }
  return null;
}

export const App: React.FC = () => {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    return (localStorage.getItem('mdtool-theme') as 'light' | 'dark') || 'light';
  });
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [slugMap, setSlugMap] = useState<Record<string, string>>({});
  const [stats, setStats] = useState<WikiStats | null>(null);
  const [dreamStatus, setDreamStatus] = useState<DreamStatus | null>(null);
  const [activePath, setActivePath] = useState<string>('');
  // 'atlas' = the gallery of training-phenomenon entries; 'doc' = one note
  const [view, setView] = useState<'doc' | 'atlas'>('doc');
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<WikiDocument | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);

  const [isEditing, setIsEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInitialTag, setSearchInitialTag] = useState<string | undefined>(undefined);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [dirSettingsOpen, setDirSettingsOpen] = useState(false);
  const [dreamOpen, setDreamOpen] = useState(false);
  const [newDocOpen, setNewDocOpen] = useState(false);
  const [newDocPath, setNewDocPath] = useState('topics/');
  const [newDocTitle, setNewDocTitle] = useState('');

  const [mermaidEdit, setMermaidEdit] = useState<{ index: number; code: string } | null>(null);
  const [svgEdit, setSvgEdit] = useState<{ index: number; code: string } | null>(null);
  const [whiteboard, setWhiteboard] = useState<WhiteboardSession | null>(null);
  const [assetVersion, setAssetVersion] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  // Hiding the sidebar leaves the whole window to the note; the choice is remembered
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem('mdtool-sidebar') === 'collapsed',
  );
  const toggleSidebar = useCallback(() => setSidebarCollapsed((was) => !was), []);
  useEffect(() => {
    localStorage.setItem('mdtool-sidebar', sidebarCollapsed ? 'collapsed' : 'open');
  }, [sidebarCollapsed]);
  // A received note pack being previewed (held outside the wiki until the user decides)
  const [incomingPack, setIncomingPack] = useState<PackSummary | null>(null);
  const [packDragOver, setPackDragOver] = useState(false);

  // True while the editor holds changes that have not been saved
  const [editorDirty, setEditorDirty] = useState(false);
  // Headings of the note on screen, reported by the renderer (ids match the DOM)
  const [tocHeadings, setTocHeadings] = useState<TocHeading[]>([]);

  const activePathRef = useRef(activePath);
  const isEditingRef = useRef(isEditing);
  const lastSelfWriteRef = useRef(0);
  const loadSeqRef = useRef(0);
  // Version of the note at the moment editing started: saving checks the file is still that one
  const editBaseVersionRef = useRef<string | undefined>(undefined);
  const hasUnsavedEdits = isEditing && editorDirty;
  const unsavedRef = useRef(false);
  unsavedRef.current = hasUnsavedEdits || whiteboard !== null;

  useEffect(() => {
    activePathRef.current = activePath;
  }, [activePath]);

  useEffect(() => {
    isEditingRef.current = isEditing;
  }, [isEditing]);

  // Closing or reloading the tab would silently drop unsaved work: let the browser ask first
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!unsavedRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2800);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('mdtool-theme', theme);
  }, [theme]);

  const loadDreamStatus = useCallback(async () => {
    try {
      const ds = await api.getDreamStatus();
      setDreamStatus(ds);
    } catch {
      // ignore optional dream status error
    }
  }, []);

  const loadTree = useCallback(async (keepPath?: string) => {
    const res = await api.getTree();
    setTree(res.tree);
    setStats(res.stats);
    setSlugMap(res.slugMap || {});
    setActivePath((prev) => {
      const target = keepPath || prev;
      if (target) return target;
      return findFirstDoc(res.tree) || '_index.md';
    });
    void loadDreamStatus();
  }, [loadDreamStatus]);

  const loadDoc = useCallback(async (filePath: string) => {
    if (!filePath) return;
    // Only the most recent request may update the view: a slow response for a note the user
    // already navigated away from must not replace the one they are looking at.
    const seq = ++loadSeqRef.current;
    setLoadingDoc(true);
    try {
      const loaded = await api.getDocument(filePath);
      if (seq !== loadSeqRef.current) return;
      setDoc(loaded);
      setActivePath(loaded.path);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      notify(`加载文档失败：${(err as Error).message}`);
    } finally {
      if (seq === loadSeqRef.current) setLoadingDoc(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadTree();
  }, [loadTree]);

  useEffect(() => {
    if (activePath) {
      void loadDoc(activePath);
    }
  }, [activePath, loadDoc]);

  /** Navigate to another note, asking first if that would discard unsaved edits. */
  const openDoc = useCallback((targetPath: string) => {
    if (!targetPath) return;
    if (isEditingRef.current) {
      if (targetPath === activePathRef.current) return;
      if (!confirmDiscard(unsavedRef.current)) return;
      setIsEditing(false);
    }
    setView('doc');
    setActivePath(targetPath);
  }, []);

  const phenomenaCount = useMemo(() => collectPhenomena(tree).length, [tree]);

  const openAtlas = () => {
    if (isEditing) {
      if (!confirmDiscard(hasUnsavedEdits)) return;
      setIsEditing(false);
      if (doc) void loadDoc(doc.path);
    }
    setView('atlas');
  };

  const openNewDoc = (folder: string) => {
    if (!confirmDiscard(hasUnsavedEdits)) return;
    setNewDocPath(folder);
    setNewDocOpen(true);
  };

  // The "more" menu closes on a click elsewhere or on Escape
  useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  const startEditing = () => {
    if (!doc) return;
    editBaseVersionRef.current = doc.version;
    setEditorDirty(false);
    setIsEditing(true);
  };

  const stopEditing = () => {
    if (!confirmDiscard(hasUnsavedEdits)) return;
    setIsEditing(false);
    // The file may have changed on disk while the editor was open (auto-refresh is paused then)
    if (doc) void loadDoc(doc.path);
  };

  /**
   * Apply a small edit (one diagram, one appended section) to the current note and save it.
   * The edit is computed from the content the server has: if the file changed since it was
   * loaded, it is re-read and the edit re-applied, so the other change is never overwritten.
   */
  const saveDocTransform = async (transform: (content: string) => string, message: string) => {
    if (!doc) throw new Error('没有打开的文档');
    let base: WikiDocument = doc;
    for (let attempt = 0; ; attempt++) {
      const next = transform(base.content);
      try {
        return await api.saveDocument(base.path, next, message, { baseVersion: base.version });
      } catch (err) {
        if (!isApiError(err, 'version_conflict') || attempt >= 2) throw err;
        base = await api.getDocument(base.path);
      }
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchInitialTag(undefined);
        setSearchOpen(true);
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === '\\') {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleSidebar]);

  // Real-time SSE auto-refresh when /wiki writes or updates files on disk
  useEffect(() => {
    const es = new EventSource('/api/events');
    es.addEventListener('wiki-changed', () => {
      const currentPath = activePathRef.current;
      void loadTree(currentPath);
      const editing = isEditingRef.current;
      if (currentPath && !editing) {
        void loadDoc(currentPath);
      }
      setAssetVersion((v) => v + 1);
      if (!editing && Date.now() - lastSelfWriteRef.current > 1800) {
        notify('检测到本地笔记更新，已自动刷新');
      }
    });
    return () => {
      es.close();
    };
  }, [loadTree, loadDoc, notify]);

  const handleSaveDoc = async (newContent: string, commitMessage?: string) => {
    if (!doc) return;
    setSaving(true);
    lastSelfWriteRef.current = Date.now();
    try {
      let res;
      try {
        res = await api.saveDocument(doc.path, newContent, commitMessage, {
          baseVersion: editBaseVersionRef.current,
        });
      } catch (err) {
        if (!isApiError(err, 'version_conflict')) throw err;
        const overwrite = window.confirm(
          '这篇笔记在你编辑期间被其他程序修改过（例如 AI 通过 /wiki 更新了它）。\n\n' +
            '「确定」：用你现在的内容覆盖（对方的版本仍保留在 Git 更新记录里）。\n' +
            '「取消」：先不保存，继续留在编辑器里。',
        );
        if (!overwrite) throw new SaveCancelled();
        res = await api.saveDocument(doc.path, newContent, commitMessage);
      }
      setDoc(res.doc);
      setIsEditing(false);
      await loadTree(res.doc.path);
      notify(res.hash ? `已保存并自动提交 Git (${res.hash})` : '已保存');
    } catch (err) {
      if (err instanceof SaveCancelled) notify('已取消保存，你的修改仍在编辑器中');
      else notify(`保存失败：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMermaid = async (newCode: string) => {
    if (!doc || !mermaidEdit) return;
    const target = mermaidEdit;
    setSaving(true);
    lastSelfWriteRef.current = Date.now();
    try {
      const res = await saveDocTransform(
        (content) => replaceMermaidBlock(content, target.index, newCode, target.code),
        `wiki: 在线更新 ${doc.title} 中的 Mermaid 图表`,
      );
      setDoc(res.doc);
      setMermaidEdit(null);
      notify(res.hash ? `图表已更新并提交 Git (${res.hash})` : '图表已更新');
    } catch (err) {
      notify(`保存图表失败：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSvg = async (newCode: string) => {
    if (!doc || !svgEdit) return;
    const target = svgEdit;
    setSaving(true);
    lastSelfWriteRef.current = Date.now();
    try {
      const res = await saveDocTransform(
        (content) => replaceSvgBlock(content, target.index, newCode, target.code),
        `wiki: 在线更新 ${doc.title} 中的 SVG 架构图`,
      );
      setDoc(res.doc);
      setSvgEdit(null);
      notify(res.hash ? `SVG 图已更新并提交 Git (${res.hash})` : 'SVG 图已更新');
    } catch (err) {
      notify(`保存 SVG 失败：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveWhiteboard = async (
    svgText: string,
    options: { replaceMermaid: boolean },
  ) => {
    if (!doc || !whiteboard) return;
    const session = whiteboard;
    setSaving(true);
    lastSelfWriteRef.current = Date.now();
    try {
      const topicSlug =
        doc.slug ||
        doc.path.replace(/^topics\//, '').replace(/\.md$/i, '').replace(/\//g, '-') ||
        'misc';

      if (whiteboard.mode === 'edit-svg') {
        await api.saveExcalidrawSvg({
          topicSlug,
          svgText,
          overwritePath: whiteboard.assetRelPath,
        });
        setAssetVersion((v) => v + 1);
        setWhiteboard(null);
        await loadTree(doc.path);
        notify(`白板图已更新并提交 Git (${whiteboard.assetRelPath})`);
      } else {
        const saved = await api.saveExcalidrawSvg({
          topicSlug,
          svgText,
          filename: whiteboard.mode === 'mermaid' ? 'diagram.excalidraw.svg' : 'whiteboard.excalidraw.svg',
        });
        const relPath = relativePathToAsset(doc.path, saved.assetRelPath);
        const imgMarkdown = `![Excalidraw 白板图](${relPath})`;

        const res = await saveDocTransform(
          (content) =>
            session.mode === 'mermaid'
              ? updateMermaidWithWhiteboard(
                  content,
                  session.blockIndex,
                  imgMarkdown,
                  options.replaceMermaid,
                  session.code,
                )
              : `${content.trimEnd()}\n\n## 手绘白板图\n\n${imgMarkdown}\n`,
          whiteboard.mode === 'mermaid'
            ? `wiki: 将 ${doc.title} 的 Mermaid 图转为 Excalidraw 白板图`
            : `wiki: 在 ${doc.title} 中新增 Excalidraw 白板图`,
        );
        setDoc(res.doc);
        setAssetVersion((v) => v + 1);
        setWhiteboard(null);
        await loadTree(res.doc.path);
        notify(res.hash ? `白板图已保存并提交 Git (${res.hash})` : '白板图已保存');
      }
    } catch (err) {
      notify(`保存白板图失败：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreMermaid = async (rawImageSrc: string, originalMermaid: string) => {
    if (!doc) return;
    if (!window.confirm('确定将这张白板图一键还原为原始 Mermaid 流程图吗？（Git 历史仍保留白板版本，随时可切回）')) {
      return;
    }
    setSaving(true);
    lastSelfWriteRef.current = Date.now();
    try {
      const res = await saveDocTransform((content) => {
        const next = restoreMermaidFromWhiteboard(content, rawImageSrc, originalMermaid);
        if (next === content) throw new Error('未能在源文件中定位这张白板图，请改用「编辑」模式手动修改');
        return next;
      }, `wiki: 将 ${doc.title} 中的白板图还原为 Mermaid 流程图`);
      setDoc(res.doc);
      notify(res.hash ? `已还原为 Mermaid 流程图并提交 Git (${res.hash})` : '已还原为 Mermaid 流程图');
    } catch (err) {
      notify(`还原失败：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!doc) return;
    const cleanBody = parseFrontmatterClient(doc.content).body.trim();
    try {
      await navigator.clipboard.writeText(cleanBody);
      notify('已复制干净 Markdown 正文（不含 Frontmatter）');
    } catch {
      notify('复制失败：浏览器没有授予剪贴板权限');
    }
  };

  const handleExportDocx = async () => {
    if (!doc) return;
    setExporting(true);
    try {
      // Loaded on demand: the Word exporter (docx + marked) is large and rarely used
      const { exportMarkdownToDocx } = await import('./utils/exportDocx');
      await exportMarkdownToDocx(doc.content, doc.title, doc.path);
      notify(`已导出 ${doc.title}.docx（含矢量图与本地图片）`);
    } catch (err) {
      notify(`导出 Word 失败：${(err as Error).message}`);
    } finally {
      setExporting(false);
    }
  };

  const handleCreateDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newDocTitle.trim();
    let target = newDocPath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!target || target.endsWith('/')) {
      // Only a folder (or nothing) was given: name the file after the title
      target = `${target || 'topics/'}${slugifyTitle(title)}.md`;
    }
    if (!/\.md$/i.test(target)) target += '.md';

    const today = localDateString();
    const stem = target.split('/').pop()?.replace(/\.md$/i, '') || 'note';
    const isPhenomenonEntry = target.startsWith(PHENOMENA_DIR);
    // Same five sections, tags and "not yet known" wording as the /wiki 现象 skill mode
    const phenomenonTemplate = `---
name: ${stem}
description: ${title || '用不知道名字的人会说的话，描述看到的症状'}
tags: [phenomenon, open]
updated: ${today}
source: 手动创建
---

# ${title || '未命名训练现象'}

## 现象

这次运行：日期、任务或环境、模型或机器人、算法、日志和配置的位置。

看到了什么。把曲线图或截图粘贴到这里。

## 对比

尚未修复

## 名字

未验证

## 成因

未验证

## 改法

尚未修复
`;
    const template = isPhenomenonEntry ? phenomenonTemplate : `---
name: ${stem}
description: 一句话说明本篇覆盖什么技术问题与何时查阅
tags: [note]
updated: ${today}
source: 手动创建
---

# ${title || '未命名技术笔记'}

## 一句话结论 (TL;DR)

写下最核心的结论或解决思路...

## 细节与代码

\`\`\`ts
// 关键代码片段
\`\`\`
`;

    setSaving(true);
    lastSelfWriteRef.current = Date.now();
    try {
      // createOnly: never replace a note that already exists at this path
      const res = await api.saveDocument(target, template, `wiki: 新建笔记 ${title || target}`, {
        createOnly: true,
      });
      setNewDocOpen(false);
      setNewDocTitle('');
      setNewDocPath('topics/');
      setView('doc');
      await loadTree(res.doc.path);
      setDoc(res.doc);
      editBaseVersionRef.current = res.doc.version;
      setEditorDirty(false);
      setIsEditing(true);
      notify(`已创建 ${res.doc.path}`);
    } catch (err) {
      if (isApiError(err, 'already_exists')) {
        notify(`已存在同名笔记 ${target}，请换一个标题或路径（原笔记未被改动）`);
      } else {
        notify(`创建失败：${(err as Error).message}`);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleImportPack = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith(PACK_EXTENSION)) {
        notify(`只能导入 ${PACK_EXTENSION} 分享文件`);
        return;
      }
      try {
        setIncomingPack(await api.importPack(file));
      } catch (err) {
        notify(`无法打开这个分享文件：${(err as Error).message}`);
      }
    },
    [notify],
  );

  // Dropping a .mdpack anywhere outside the editor opens its preview. Image drops, and anything
  // dropped on the editor, are left to the browser exactly as before.
  useEffect(() => {
    const inEditor = (target: EventTarget | null) =>
      target instanceof Element && target.closest('.editor-layout') !== null;
    const carriesNonImageFile = (e: DragEvent) =>
      Array.from(e.dataTransfer?.items ?? []).some((it) => it.kind === 'file' && !it.type.startsWith('image/'));
    const onDragOver = (e: DragEvent) => {
      if (inEditor(e.target) || !carriesNonImageFile(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setPackDragOver(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setPackDragOver(false);
    };
    const onDrop = (e: DragEvent) => {
      setPackDragOver(false);
      if (inEditor(e.target)) return;
      const files = Array.from(e.dataTransfer?.files ?? []);
      const pack = files.find((f) => f.name.toLowerCase().endsWith(PACK_EXTENSION));
      if (pack) {
        e.preventDefault();
        void handleImportPack(pack);
      } else if (files.some((f) => !f.type.startsWith('image/'))) {
        e.preventDefault();
        notify(`只能导入 ${PACK_EXTENSION} 分享文件`);
      }
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleImportPack, notify]);

  const handleDeleteDoc = async () => {
    if (!doc || doc.path === '_index.md') return;
    if (!window.confirm(`确定删除 ${doc.path} 吗？（Git 历史中仍保留记录）`)) return;
    try {
      await api.deleteDocument(doc.path);
      notify(`已删除 ${doc.path}`);
      setDoc(null);
      await loadTree('_index.md');
    } catch (err) {
      notify(`删除失败：${(err as Error).message}`);
    }
  };

  return (
    <div className="app-shell">
      <Sidebar
        tree={tree}
        stats={stats}
        dreamStatus={dreamStatus}
        activePath={activePath}
        phenomenaCount={phenomenaCount}
        atlasActive={view === 'atlas'}
        onOpenAtlas={openAtlas}
        onSelect={openDoc}
        onOpenSearch={() => {
          setSearchInitialTag(undefined);
          setSearchOpen(true);
        }}
        onNewDoc={() => openNewDoc('topics/')}
        onImportPack={(file) => void handleImportPack(file)}
        collapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebar}
        onRefresh={() => {
          void loadTree(activePath);
          // While editing, keep the editor's base version: saving will detect outside changes
          if (activePath && !isEditing) void loadDoc(activePath);
          notify('已刷新本地知识库');
        }}
        onOpenDirSettings={() => {
          if (confirmDiscard(hasUnsavedEdits)) setDirSettingsOpen(true);
        }}
        onOpenDream={() => {
          void loadDreamStatus();
          setDreamOpen(true);
        }}
      />

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            {sidebarCollapsed && (
              <button
                className="btn btn-ghost btn-sm sidebar-reopen"
                onClick={toggleSidebar}
                title={`展开侧栏（${SIDEBAR_SHORTCUT}）`}
                aria-label="展开侧栏"
              >
                <PanelLeftOpen size={15} />
              </button>
            )}
            <span className="breadcrumb">
              {view === 'atlas' ? '训练现象' : doc?.path || activePath || '未选择文档'}
            </span>
          </div>

          <div className="topbar-actions">
            {view === 'doc' && doc && !isEditing && (
              <>
                <button className="btn" onClick={() => setHistoryOpen(true)}>
                  <History size={14} />
                  <span>更新记录</span>
                </button>
                <div className="menu-wrap" ref={moreRef}>
                  <button
                    className="btn"
                    aria-haspopup="menu"
                    aria-expanded={moreOpen}
                    onClick={() => setMoreOpen((v) => !v)}
                    title="画白板、复制正文、导出 Word、删除"
                  >
                    <MoreHorizontal size={14} />
                    <span>{exporting ? '正在导出…' : '更多'}</span>
                  </button>
                  {moreOpen && (
                    <div className="menu-pop" role="menu">
                      <button
                        role="menuitem"
                        className="menu-item"
                        onClick={() => {
                          setMoreOpen(false);
                          setWhiteboard({ mode: 'new' });
                        }}
                        title="打开 Excalidraw 手绘白板新建一张架构图并插入当前笔记"
                      >
                        <PenTool size={14} />
                        <span>画白板</span>
                      </button>
                      <button
                        role="menuitem"
                        className="menu-item"
                        onClick={() => {
                          setMoreOpen(false);
                          void handleCopyMarkdown();
                        }}
                        title="复制不含 Frontmatter 的干净 Markdown 正文，方便粘贴到飞书/钉钉/Wiki"
                      >
                        <Copy size={14} />
                        <span>复制 Markdown 正文</span>
                      </button>
                      {doc.path.startsWith('topics/') && (
                        <button
                          role="menuitem"
                          className="menu-item"
                          onClick={() => {
                            setMoreOpen(false);
                            setShareOpen(true);
                          }}
                          title="把这篇笔记连同它的图片和动画做成一个 .mdpack 文件，发给同样在用 MDTool 的人"
                        >
                          <Share2 size={14} />
                          <span>分享这篇笔记</span>
                        </button>
                      )}
                      <button
                        role="menuitem"
                        className="menu-item"
                        disabled={exporting}
                        onClick={() => {
                          setMoreOpen(false);
                          void handleExportDocx();
                        }}
                        title="导出排版整洁的 .docx，自动嵌入矢量 SVG/PNG 图表与本地截图"
                      >
                        <FileDown size={14} />
                        <span>导出 Word</span>
                      </button>
                      {doc.path !== '_index.md' && (
                        <>
                          <div className="menu-sep" />
                          <button
                            role="menuitem"
                            className="menu-item is-danger"
                            onClick={() => {
                              setMoreOpen(false);
                              void handleDeleteDoc();
                            }}
                          >
                            <Trash2 size={14} />
                            <span>删除这篇笔记</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
                <button className="btn btn-primary" onClick={startEditing}>
                  <Pencil size={14} />
                  <span>编辑</span>
                </button>
              </>
            )}

            <button
              className="btn btn-ghost"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              title="切换浅色/深色主题"
            >
              {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
            </button>
          </div>
        </header>

        {incomingPack && !isEditing ? (
          // Nothing renders behind the preview of a received pack: a note's inline SVG may carry
          // <style> or fixed positioning that would otherwise restyle the save / don't-save buttons.
          <div className="content-scroll" style={{ color: 'var(--text-muted)' }}>
            正在预览收到的分享…
          </div>
        ) : view === 'atlas' ? (
          <Atlas
            tree={tree}
            theme={theme}
            slugMap={slugMap}
            assetVersion={assetVersion}
            onOpenDoc={openDoc}
            onNewPhenomenon={() => openNewDoc(PHENOMENA_DIR)}
          />
        ) : loadingDoc && !doc ? (
          <div className="content-scroll" style={{ color: 'var(--text-muted)' }}>
            正在加载笔记...
          </div>
        ) : doc && isEditing ? (
          <MarkdownEditor
            key={doc.path}
            docPath={doc.path}
            initialContent={doc.content}
            theme={theme}
            slugMap={slugMap}
            saving={saving}
            onSave={handleSaveDoc}
            onCancel={stopEditing}
            onNotify={notify}
            onDirtyChange={setEditorDirty}
          />
        ) : doc ? (
          <main className="content-scroll">
            <div className="article-with-toc">
              <div className="article-container">
                <MarkdownRenderer
                  content={doc.content}
                  docPath={doc.path}
                  theme={theme}
                  slugMap={slugMap}
                  backlinks={doc.backlinks}
                  assetVersion={assetVersion}
                  onNavigateDoc={openDoc}
                  onHeadings={setTocHeadings}
                  onClickTag={(tag) => {
                    setSearchInitialTag(tag);
                    setSearchOpen(true);
                  }}
                  onEditMermaid={(index, code) => setMermaidEdit({ index, code })}
                  onOpenMermaidWhiteboard={(blockIndex, code) =>
                    setWhiteboard({ mode: 'mermaid', blockIndex, code })
                  }
                  onEditSvg={(index, code) => setSvgEdit({ index, code })}
                  onEditExcalidrawAsset={(assetRelPath, assetUrl) =>
                    setWhiteboard({ mode: 'edit-svg', assetRelPath, assetUrl })
                  }
                  onRestoreMermaidFromWhiteboard={(rawSrc, originMermaid) =>
                    void handleRestoreMermaid(rawSrc, originMermaid)
                  }
                />
              </div>

              <aside className="toc-sidebar" aria-label="笔记信息与目录">
                {(doc.frontmatter.updated || doc.frontmatter.source) && (
                  <div className="margin-block">
                    <div className="toc-header">这篇笔记</div>
                    {doc.frontmatter.updated && <span>更新于 {doc.frontmatter.updated}</span>}
                    {doc.frontmatter.source && <span>来自 {doc.frontmatter.source}</span>}
                  </div>
                )}
                {doc.frontmatter.tags && doc.frontmatter.tags.length > 0 && (
                  <div className="margin-block">
                    <div className="toc-header">标签</div>
                    {doc.frontmatter.tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className="margin-link"
                        title={`按标签 #${tag} 筛选笔记`}
                        onClick={() => {
                          setSearchInitialTag(tag);
                          setSearchOpen(true);
                        }}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                )}
                {tocHeadings.length > 0 && (
                  <div className="margin-block">
                    <div className="toc-header">本页目录</div>
                    <nav className="toc-list" aria-label="本页目录">
                      {tocHeadings.map((h) => (
                        <a
                          key={h.id}
                          href={`#${h.id}`}
                          className={`toc-link ${h.level === 3 ? 'toc-sub' : ''}`}
                          onClick={(e) => {
                            e.preventDefault();
                            document
                              .getElementById(h.id)
                              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
                        >
                          {h.text}
                        </a>
                      ))}
                    </nav>
                  </div>
                )}
                {doc.backlinks.length > 0 && (
                  <div className="margin-block">
                    <div className="toc-header">引用了本篇</div>
                    {doc.backlinks.map((item) => (
                      <button
                        key={item.path}
                        type="button"
                        className="margin-link"
                        title={item.path}
                        onClick={() => openDoc(item.path)}
                      >
                        {item.title}
                      </button>
                    ))}
                  </div>
                )}
              </aside>
            </div>
          </main>
        ) : (
          <div className="content-scroll" style={{ color: 'var(--text-muted)' }}>
            请从左侧选择一篇笔记，或在 AI 对话里输入 <code>/wiki</code> 沉淀第一篇笔记。
          </div>
        )}
      </div>

      {searchOpen && (
        <SearchModal
          initialTag={searchInitialTag}
          onSelect={openDoc}
          onClose={() => {
            setSearchOpen(false);
            setSearchInitialTag(undefined);
          }}
        />
      )}

      {historyOpen && doc && (
        <GitHistoryDrawer
          docPath={doc.path}
          onRestored={() => {
            void loadTree(doc.path);
            void loadDoc(doc.path);
          }}
          onClose={() => setHistoryOpen(false)}
          onNotify={notify}
        />
      )}

      {mermaidEdit && (
        <MermaidEditorModal
          initialCode={mermaidEdit.code}
          theme={theme}
          saving={saving}
          onSave={handleSaveMermaid}
          onClose={() => setMermaidEdit(null)}
        />
      )}

      {svgEdit && (
        <SvgEditorModal
          initialCode={svgEdit.code}
          saving={saving}
          onSave={handleSaveSvg}
          onClose={() => setSvgEdit(null)}
        />
      )}

      {whiteboard && (
        <Suspense
          fallback={
            <div className="modal-backdrop">
              <div className="modal-box" style={{ maxWidth: 360, padding: 28, textAlign: 'center' }}>
                正在按需加载 Excalidraw 白板组件...
              </div>
            </div>
          }
        >
          <ExcalidrawModal
            mode={whiteboard.mode}
            theme={theme}
            initialMermaidCode={whiteboard.mode === 'mermaid' ? whiteboard.code : undefined}
            existingAssetUrl={whiteboard.mode === 'edit-svg' ? whiteboard.assetUrl : undefined}
            saving={saving}
            onSaveSvg={handleSaveWhiteboard}
            onClose={() => setWhiteboard(null)}
          />
        </Suspense>
      )}

      {newDocOpen && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!newDocTitle.trim()) setNewDocOpen(false);
          }}
        >
          <form
            className="modal-box"
            style={{ maxWidth: 460 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateDoc}
          >
            <div className="modal-header">
              <span>
                {newDocPath.startsWith(PHENOMENA_DIR) ? '记一条训练现象' : '新建本地技术笔记'}
              </span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNewDocOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12.5, marginBottom: 6, color: 'var(--text-secondary)' }}>
                  {newDocPath.startsWith(PHENOMENA_DIR) ? '看到的症状（用作标题）' : '笔记标题'}
                </label>
                <input
                  className="input"
                  autoFocus
                  placeholder={
                    newDocPath.startsWith(PHENOMENA_DIR)
                      ? '例如：奖励上涨，评估不涨'
                      : '例如：Redis 分布式锁续期踩坑'
                  }
                  value={newDocTitle}
                  onChange={(e) => setNewDocTitle(e.target.value)}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12.5, marginBottom: 6, color: 'var(--text-secondary)' }}>
                  相对路径（可选，留空自动按标题生成）
                </label>
                <input
                  className="input"
                  placeholder="topics/backend/redis-lock.md"
                  value={newDocPath}
                  onChange={(e) => setNewDocPath(e.target.value)}
                />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setNewDocOpen(false)}>
                取消
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? '创建中...' : '创建并编辑'}
              </button>
            </div>
          </form>
        </div>
      )}

      {dirSettingsOpen && stats && (
        <WikiDirModal
          currentDir={stats.wikiDir}
          onChanged={(res) => {
            lastSelfWriteRef.current = Date.now();
            setTree(res.tree);
            setStats(res.stats);
            setSlugMap(res.slugMap || {});
            const nextDoc = findFirstDoc(res.tree) || '_index.md';
            setIsEditing(false);
            setDoc(null);
            setActivePath(nextDoc);
            void loadDoc(nextDoc);
            const skillCount = res.syncedSkills.length;
            notify(
              `已切换到 ${res.wikiDir}${skillCount > 0 ? `（并同步了 ${skillCount} 处 /wiki Skill）` : ''}`,
            );
          }}
          onClose={() => setDirSettingsOpen(false)}
        />
      )}

      {dreamOpen && dreamStatus && (
        <DreamModal
          status={dreamStatus}
          onStatusUpdated={(next) => setDreamStatus(next)}
          onApplied={(res) => {
            lastSelfWriteRef.current = Date.now();
            setTree(res.tree);
            setStats(res.stats);
            setSlugMap(res.slugMap || {});
            setDreamStatus(res.dreamStatus);
            if (activePath && !isEditing) {
              void loadDoc(activePath);
            }
            const linkNote =
              res.repointedLinks > 0
                ? `，${res.repointedFiles} 篇笔记里的 ${res.repointedLinks} 处内链已改指向合并后的词条`
                : '';
            notify(
              res.commitHash
                ? `做梦整理完成并已提交 Git (${res.commitHash})${linkNote}`
                : `做梦整理已完成${linkNote}`,
            );
          }}
          onNotify={notify}
          onClose={() => setDreamOpen(false)}
        />
      )}

      {shareOpen && doc && (
        <ShareDialog docPath={doc.path} onClose={() => setShareOpen(false)} onNotify={notify} />
      )}

      {incomingPack && (
        <ImportPackDialog
          summary={incomingPack}
          theme={theme}
          slugMap={slugMap}
          onNotify={notify}
          onDiscarded={() => {
            setIncomingPack(null);
            notify('没有保存，暂存的分享副本已删除');
          }}
          onSaved={(res) => {
            lastSelfWriteRef.current = Date.now();
            setIncomingPack(null);
            setTree(res.tree);
            setStats(res.stats);
            setSlugMap(res.slugMap || {});
            const first = res.notes[0]?.savePath;
            if (first) openDoc(first);
            notify(
              res.hash
                ? `已保存 ${res.notes.length} 篇收到的笔记并提交 Git (${res.hash})`
                : `已保存 ${res.notes.length} 篇收到的笔记`,
            );
          }}
        />
      )}

      {packDragOver && (
        <div className="pack-drop-overlay" aria-hidden="true">
          <span>松开即可预览这个分享文件（{PACK_EXTENSION}），确认前不会写入知识库</span>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};

import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  FileDown,
  GalleryVerticalEnd,
  History,
  Moon,
  MoreHorizontal,
  PanelLeftOpen,
  PenTool,
  Pencil,
  Plus,
  Share2,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { splitPrompt } from '../shared/card';
import { localDateString } from '../shared/frontmatter';
import { api, isApiError, relativePathToAsset } from './api';
import { Atlas, PHENOMENA_DIR, collectPhenomena, isPhenomenon } from './components/Atlas';
import { CardComposer, mediaProblem } from './components/CardComposer';
import { CopyPrompt, withTransition } from './components/CardPieces';
import { CardReader } from './components/CardReader';
import { CardWall } from './components/CardWall';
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
import {
  buildWall,
  cardFromHash,
  cardHash,
  collectCards,
  countTags,
  splitSlugs,
  titlesOf,
  withoutCards,
  type CardNode,
} from './utils/cards';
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

/** Notes in the tree that are read as pages: not cards, not phenomena, not the index. */
function listLongNotes(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap((n) =>
    n.type === 'folder' ? listLongNotes(n.children ?? []) : n.card || isPhenomenon(n) || n.path === '_index.md' ? [] : [n],
  );
}

const elementOf = (cardPath: string) => document.querySelector<HTMLElement>(`[data-card="${CSS.escape(cardPath)}"]`);

export const App: React.FC = () => {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    return (localStorage.getItem('mdtool-theme') as 'light' | 'dark') || 'light';
  });
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [slugMap, setSlugMap] = useState<Record<string, string>>({});
  const [stats, setStats] = useState<WikiStats | null>(null);
  const [dreamStatus, setDreamStatus] = useState<DreamStatus | null>(null);
  const [activePath, setActivePath] = useState<string>('');
  // 'cards' = the wall, where the app opens; 'atlas' = the gallery of training-phenomenon entries;
  // 'doc' = one note read as a page
  const [view, setView] = useState<'cards' | 'doc' | 'atlas'>('cards');
  const viewRef = useRef(view);
  viewRef.current = view;
  // The address says which card is open (#/card/…), so a reload or the Back button knows too
  const [hash, setHash] = useState(() => window.location.hash);
  const [cardTag, setCardTag] = useState<string | null>(null);
  const [composer, setComposer] = useState<{ card?: CardNode; file?: File } | null>(null);
  const [composerDirty, setComposerDirty] = useState(false);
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
  // Hiding the sidebar leaves the whole window to the cards; the choice is remembered, and a
  // window with no room for both starts without it
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem('mdtool-sidebar') === 'collapsed' || window.innerWidth < 720,
  );
  const toggleSidebar = useCallback(() => {
    localStorage.setItem('mdtool-sidebar', sidebarCollapsed ? 'open' : 'collapsed');
    setSidebarCollapsed(!sidebarCollapsed);
  }, [sidebarCollapsed]);
  // A received note pack being previewed (held outside the wiki until the user decides)
  const [incomingPack, setIncomingPack] = useState<PackSummary | null>(null);
  // What is being dragged over the window: a shared pack, or a video or picture for a card
  const [dragOver, setDragOver] = useState<'pack' | 'media' | null>(null);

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
  unsavedRef.current = hasUnsavedEdits || whiteboard !== null || composerDirty;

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
    if (keepPath) setActivePath(keepPath);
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

  const cards = useMemo(() => collectCards(tree), [tree]);
  const titles = useMemo(() => titlesOf(tree), [tree]);
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const wall = useMemo(() => buildWall(cards), [cards]);
  // A set stays whole: it is shown when any of its cards carries the tag
  const shownWall = useMemo(
    () => (cardTag ? wall.filter((item) => item.cards.some((c) => c.tags?.includes(cardTag))) : wall),
    [wall, cardTag],
  );
  const tagCounts = useMemo(() => countTags(cards), [cards]);
  const longTree = useMemo(() => withoutCards(tree), [tree]);
  const longNotes = useMemo(() => listLongNotes(tree), [tree]);
  const toSplit = useMemo(() => {
    const done = splitSlugs(cards);
    // The guide older versions put into every new wiki is not the reader's own note
    return longNotes.filter((note) => !done.has(note.slug ?? '') && note.path !== 'topics/getting-started.md');
  }, [cards, longNotes]);
  const openCard = useMemo(() => cardFromHash(hash, cards), [hash, cards]);
  const openCardRef = useRef(openCard);
  openCardRef.current = openCard;
  // What the arrow keys go through: the wall as filtered, or all of it for a card found elsewhere
  const reach = useMemo(() => {
    const order = shownWall.flatMap((item) => item.cards);
    return openCard && !order.some((c) => c.path === openCard.path) ? wall.flatMap((item) => item.cards) : order;
  }, [shownWall, wall, openCard]);

  useEffect(() => {
    if (cardTag && !tagCounts.some(([tag]) => tag === cardTag)) setCardTag(null);
  }, [cardTag, tagCounts]);

  useEffect(() => {
    const follow = () => setHash(window.location.hash);
    window.addEventListener('popstate', follow);
    return () => window.removeEventListener('popstate', follow);
  }, []);

  useEffect(() => {
    document.title = openCard ? `${openCard.title} · MDTool` : 'MDTool · 本地 AI 技术知识库';
  }, [openCard]);

  /** Open a card: it grows from where it stands on the wall into the room it is read in. */
  const showCard = useCallback((cardPath: string) => {
    if (openCardRef.current) {
      window.history.replaceState(window.history.state, '', cardHash(cardPath));
      setHash(window.location.hash);
      return;
    }
    const el = viewRef.current === 'cards' ? elementOf(cardPath) : null;
    el?.setAttribute('data-morph', '');
    withTransition(() => {
      el?.removeAttribute('data-morph');
      window.history.pushState({ card: true }, '', cardHash(cardPath));
      setHash(window.location.hash);
    });
  }, []);

  const closeCard = useCallback(() => {
    const was = openCardRef.current;
    let el: HTMLElement | null = null;
    withTransition(
      () => setHash(''),
      () => {
        el = was ? elementOf(was.path) : null;
        el?.scrollIntoView({ block: 'nearest' });
        el?.setAttribute('data-morph', '');
      },
      () => {
        el?.removeAttribute('data-morph');
        (el?.matches('a') ? el : el?.querySelector<HTMLElement>('a'))?.focus({ preventScroll: true });
        // Opened from here: step back, so the Back button does not bring it up again
        if ((window.history.state as { card?: boolean } | null)?.card) window.history.back();
        else window.history.replaceState(null, '', window.location.pathname);
      },
    );
  }, []);

  /** Leave whatever is being edited, asking first when that would lose something. */
  const leaveEditor = useCallback((): boolean => {
    if (!isEditingRef.current) return true;
    if (!confirmDiscard(unsavedRef.current)) return false;
    setIsEditing(false);
    return true;
  }, []);

  /** Go to a note: a card opens in its room (unless its Markdown is asked for), the rest as a page. */
  const openDoc = useCallback(
    (targetPath: string, options: { asPage?: boolean } = {}) => {
      if (!targetPath) return;
      if (isEditingRef.current && targetPath === activePathRef.current) return;
      if (!leaveEditor()) return;
      if (!options.asPage && cardsRef.current.some((c) => c.path === targetPath)) {
        showCard(targetPath);
        return;
      }
      if (openCardRef.current) {
        window.history.pushState(null, '', window.location.pathname);
        setHash('');
      }
      setView('doc');
      setActivePath(targetPath);
    },
    [leaveEditor, showCard],
  );

  const phenomenaCount = useMemo(() => collectPhenomena(tree).length, [tree]);

  const goTo = (next: 'cards' | 'atlas') => {
    if (!leaveEditor()) return;
    setView(next);
  };

  /** Write a card: a new one, one that starts from a dropped file, or a change to one that exists. */
  const compose = useCallback(
    (start: { card?: CardNode; file?: File } = {}) => {
      const problem = start.file && mediaProblem(start.file);
      if (problem) {
        notify(problem);
        return;
      }
      if (!leaveEditor()) return;
      withTransition(() => setComposer(start));
    },
    [leaveEditor, notify],
  );

  const closeComposer = useCallback(() => {
    if (!confirmDiscard(unsavedRef.current)) return;
    withTransition(() => setComposer(null));
  }, []);

  const handleCardSaved = async (saved: WikiDocument, commit?: string) => {
    lastSelfWriteRef.current = Date.now();
    await loadTree();
    if (viewRef.current === 'doc') void loadDoc(activePathRef.current);
    else setView('cards');
    setComposerDirty(false);
    withTransition(() => {
      setComposer(null);
      const opened = Boolean(openCardRef.current);
      window.history[opened ? 'replaceState' : 'pushState'](opened ? window.history.state : { card: true }, '', cardHash(saved.path));
      setHash(window.location.hash);
    });
    notify(commit ? `已存成卡片，并提交 Git (${commit})` : '已存成卡片');
  };

  const handleDeleteCard = async (card: CardNode) => {
    if (!window.confirm(`确定删除「${card.title}」吗？（Git 历史中仍保留记录，短片和图片文件会留在 assets/ 里）`)) return;
    lastSelfWriteRef.current = Date.now();
    try {
      await api.deleteDocument(card.path);
      closeCard();
      await loadTree();
      notify('已删除这张卡片');
    } catch (err) {
      notify(`删除失败：${(err as Error).message}`);
    }
  };

  const handleAddExamples = async () => {
    lastSelfWriteRef.current = Date.now();
    try {
      const res = await api.addStarterCards();
      withTransition(() => {
        setTree(res.tree);
        setStats(res.stats);
        setSlugMap(res.slugMap);
      });
      notify(res.added.length > 0 ? `已放入 ${res.added.length} 张示例卡片` : '示例卡片都已经在知识库里了');
    } catch (err) {
      notify(`没有放进去：${(err as Error).message}`);
    }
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
      if (currentPath && !editing && viewRef.current === 'doc') {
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

  // A .mdpack dropped anywhere outside the editor opens its preview; a video or picture starts a
  // card with it (or gives the open card the picture it lacks). Drops on the editor, and on a
  // dialog, stay with them.
  const roomOpen = Boolean(openCard) || composer !== null;
  const composeFrom = useCallback(
    (file: File) => {
      const card = openCardRef.current;
      compose(card && !card.card.media ? { card, file } : { file });
    },
    [compose],
  );
  useEffect(() => {
    const isElsewhere = (target: EventTarget | null) =>
      target instanceof Element && target.closest('.editor-layout, .modal-backdrop, .drawer-backdrop, .excalidraw-backdrop') !== null;
    const isMedia = (type: string) => /^(video|image)\//.test(type);
    const onDragOver = (e: DragEvent) => {
      const items = Array.from(e.dataTransfer?.items ?? []).filter((it) => it.kind === 'file');
      if (isElsewhere(e.target) || items.length === 0) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setDragOver(items.some((it) => isMedia(it.type)) ? 'media' : 'pack');
    };
    const onDragLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragOver(null);
    };
    const onDrop = (e: DragEvent) => {
      setDragOver(null);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (isElsewhere(e.target) || files.length === 0) return;
      e.preventDefault();
      const pack = files.find((f) => f.name.toLowerCase().endsWith(PACK_EXTENSION));
      const media = files.find((f) => isMedia(f.type));
      if (pack) void handleImportPack(pack);
      else if (media) composeFrom(media);
      else notify(`能放进来的是视频、图片，或 ${PACK_EXTENSION} 分享文件`);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [composeFrom, handleImportPack, notify]);

  // A screenshot pasted on the wall starts a card
  useEffect(() => {
    if (view !== 'cards' || roomOpen) return;
    const onPaste = (e: ClipboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]')) return;
      const file = Array.from(e.clipboardData?.files ?? []).find((f) => /^(video|image)\//.test(f.type));
      if (file) compose({ file });
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [view, roomOpen, compose]);

  const handleDeleteDoc = async () => {
    if (!doc || doc.path === '_index.md') return;
    if (!window.confirm(`确定删除 ${doc.path} 吗？（Git 历史中仍保留记录）`)) return;
    try {
      await api.deleteDocument(doc.path);
      notify(`已删除 ${doc.path}`);
      setDoc(null);
      setActivePath('');
      setView('cards');
      await loadTree();
    } catch (err) {
      notify(`删除失败：${(err as Error).message}`);
    }
  };

  // The note that history and sharing are about: the open card, or the page being read
  const subject = openCard?.path ?? doc?.path;
  const shareCard = cards.find((c) => c.path === subject);

  return (
    <div className="app-shell">
      <div className="app-behind" inert={roomOpen}>
        <Sidebar
          tree={tree}
          longTree={longTree}
          longCount={longNotes.length}
          stats={stats}
          dreamStatus={dreamStatus}
          activePath={activePath}
          view={view}
          cardCount={cards.length}
          phenomenaCount={phenomenaCount}
          onOpenCards={() => goTo('cards')}
          onOpenAtlas={() => goTo('atlas')}
          onNewCard={() => compose()}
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
            if (activePath && !isEditing && view === 'doc') void loadDoc(activePath);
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
              {view === 'cards' && tagCounts.length > 0 ? (
                <nav className="wall-tags" aria-label="按标签筛选卡片">
                  {([[null, cards.length], ...tagCounts] as Array<[string | null, number]>).map(([tag, count]) => (
                    <button
                      key={tag ?? ''}
                      type="button"
                      aria-pressed={cardTag === tag}
                      onClick={() => withTransition(() => setCardTag(tag))}
                    >
                      <span>{tag ?? '全部'}</span>
                      <small>{count}</small>
                    </button>
                  ))}
                </nav>
              ) : (
                <span className="breadcrumb">
                  {view === 'cards' ? '卡片墙' : view === 'atlas' ? '训练现象' : doc?.path || activePath || '未选择文档'}
                </span>
              )}
            </div>

            <div className="topbar-actions">
              {view === 'cards' && sidebarCollapsed && (
                <button className="btn btn-primary" onClick={() => compose()}>
                  <Plus size={14} />
                  <span>新卡片</span>
                </button>
              )}
              {view === 'doc' && doc && !isEditing && (
                <>
                  {cards.some((c) => c.path === doc.path) ? (
                    <button className="btn" onClick={() => openDoc(doc.path)}>
                      <GalleryVerticalEnd size={14} />
                      <span>看卡片</span>
                    </button>
                  ) : (
                    longNotes.some((n) => n.path === doc.path) && (
                      <CopyPrompt text={splitPrompt(doc.slug)} label="拆成卡片" />
                    )
                  )}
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
          ) : view === 'cards' ? (
            stats && (
              <CardWall
                items={shownWall}
                toSplit={cardTag ? [] : toSplit}
                current={openCard?.path ?? null}
                onOpen={showCard}
                onCompose={(file) => compose({ file })}
                onAddExamples={handleAddExamples}
                onOpenDoc={openDoc}
              />
            )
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
              这篇笔记打不开了，可能已经被移动或删除。
            </div>
          )}
        </div>
      </div>

      {openCard && !composer && !(incomingPack && !isEditing) && (
        <CardReader
          card={openCard}
          cards={reach}
          theme={theme}
          slugMap={slugMap}
          titles={titles}
          covered={searchOpen || historyOpen || shareOpen || dirSettingsOpen || dreamOpen}
          onMove={showCard}
          onClose={closeCard}
          onEdit={(file) => compose({ card: openCard, file })}
          onOpenMarkdown={() => openDoc(openCard.path, { asPage: true })}
          onHistory={() => setHistoryOpen(true)}
          onShare={() => setShareOpen(true)}
          onDelete={() => void handleDeleteCard(openCard)}
          onOpenDoc={openDoc}
          onClickTag={(tag) => {
            setView('cards');
            setCardTag(tag);
            closeCard();
          }}
        />
      )}

      {composer && (
        <CardComposer
          card={composer.card}
          file={composer.file}
          cards={cards}
          onSaved={(saved, commit) => void handleCardSaved(saved, commit)}
          onClose={closeComposer}
          onDirtyChange={setComposerDirty}
          onNotify={notify}
        />
      )}

      {searchOpen && (
        <SearchModal
          initialTag={searchInitialTag}
          cards={cards}
          onSelect={openDoc}
          onClose={() => {
            setSearchOpen(false);
            setSearchInitialTag(undefined);
          }}
        />
      )}

      {historyOpen && subject && (
        <GitHistoryDrawer
          docPath={subject}
          onRestored={() => {
            void loadTree();
            if (!openCard) void loadDoc(subject);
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
            setIsEditing(false);
            setDoc(null);
            setActivePath('');
            setCardTag(null);
            setView('cards');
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

      {shareOpen && subject && (
        <ShareDialog
          docPath={subject}
          card={
            shareCard && {
              set: shareCard.card.set,
              mates: cards
                .filter((c) => shareCard.card.set && c.card.set === shareCard.card.set && c.path !== shareCard.path)
                .map((c) => c.path),
            }
          }
          onClose={() => setShareOpen(false)}
          onNotify={notify}
        />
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
            cardsRef.current = collectCards(res.tree);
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

      {dragOver && (
        <div className="pack-drop-overlay" aria-hidden="true">
          <span>
            {dragOver === 'pack'
              ? `松开即可预览这个分享文件（${PACK_EXTENSION}），确认前不会写入知识库`
              : openCard && !openCard.card.media
                ? '松开，把它放到这张卡片上'
                : '松开，用它写一张卡片'}
          </span>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};

import fs from 'node:fs';
import path from 'node:path';
import { GitService } from './gitService.js';

export interface DocFrontmatter {
  name?: string;
  description?: string;
  tags?: string[];
  updated?: string;
  source?: string;
}

export interface TreeNode {
  name: string;
  slug?: string;
  title: string;
  description?: string;
  tags?: string[];
  hasConflict?: boolean;
  path: string; // POSIX relative path e.g. "_index.md" or "topics/backend/redis.md"
  type: 'file' | 'folder';
  updatedAt?: string;
  children?: TreeNode[];
}

export interface BacklinkItem {
  path: string;
  slug: string;
  title: string;
}

export interface WikiDocument {
  path: string;
  slug: string;
  title: string;
  frontmatter: DocFrontmatter;
  hasConflict: boolean;
  backlinks: BacklinkItem[];
  content: string;
  updatedAt: string;
  size: number;
}

export interface SearchResult {
  path: string;
  slug: string;
  title: string;
  description?: string;
  tags?: string[];
  hasConflict?: boolean;
  score: number;
  matches: Array<{
    line: number;
    snippet: string;
  }>;
}

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'assets', '.obsidian', '.trash']);

/**
 * Lightweight zero-dependency YAML frontmatter parser for wiki docs.
 */
export function parseFrontmatter(content: string): {
  frontmatter: DocFrontmatter;
  body: string;
} {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) {
    return { frontmatter: {}, body: content };
  }

  const rawYaml = match[1];
  const body = content.slice(match[0].length);
  const fm: DocFrontmatter = {};

  for (const line of rawYaml.split(/\r?\n/)) {
    const kv = line.match(/^\s*([a-zA-Z0-9_-]+)\s*:\s*(.*)\s*$/);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    let val = kv[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }

    if (key === 'name') fm.name = val;
    else if (key === 'description') fm.description = val;
    else if (key === 'updated') fm.updated = val;
    else if (key === 'source') fm.source = val;
    else if (key === 'tags') {
      const cleaned = val.replace(/^\[/, '').replace(/\]$/, '');
      fm.tags = cleaned
        .split(/[,，]/)
        .map((s) => s.trim().replace(/^["'`]|["'`]$/g, ''))
        .filter(Boolean);
    }
  }

  return { frontmatter: fm, body };
}

export class WikiService {
  public readonly git: GitService;

  constructor(public readonly wikiDir: string) {
    this.git = new GitService(wikiDir);
  }

  normalizeRelPath(relPath: string): string {
    const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const resolved = path.resolve(this.wikiDir, cleaned);
    const rootResolved = path.resolve(this.wikiDir);
    if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) {
      throw new Error('Access outside wiki directory is forbidden');
    }
    return path.relative(rootResolved, resolved).replace(/\\/g, '/');
  }

  resolveSafePath(relPath: string): string {
    const normalized = this.normalizeRelPath(relPath);
    return path.resolve(this.wikiDir, normalized);
  }

  async ensureInitialized(seedDemo = true): Promise<{ created: boolean }> {
    fs.mkdirSync(this.wikiDir, { recursive: true });
    fs.mkdirSync(path.join(this.wikiDir, 'topics'), { recursive: true });
    fs.mkdirSync(path.join(this.wikiDir, 'assets'), { recursive: true });

    const indexPath = path.join(this.wikiDir, '_index.md');
    let created = false;

    if (!fs.existsSync(indexPath)) {
      created = true;
      const indexContent = `# 本地 AI 技术知识库地图

> 本文件是整个知识库的导航索引（借鉴 Anthropic \`knowledge-wiki\` 规范）。在 Antigravity / Claude Code / Codex 中输入 \`/wiki\` 时，AI 会先读此索引决定**增量合并**还是**新建**；积累较多后运行 \`/wiki organize\` 执行全库去重、归类与内链修复。

## 工作流与指南
${seedDemo ? `- [[getting-started]] — 跨三端 \`/wiki\` 沉淀、双向内链、Mermaid 在线改图与一键导出可编辑 Word 的实战说明（\`topics/getting-started.md\`）\n` : ''}
`;
      fs.writeFileSync(indexPath, indexContent, 'utf-8');
    }

    if (seedDemo) {
      const demoPath = path.join(this.wikiDir, 'topics', 'getting-started.md');
      const hasAnyTopics = this.collectMarkdownFiles(path.join(this.wikiDir, 'topics')).length > 0;
      if (!hasAnyTopics && !fs.existsSync(demoPath)) {
        const today = new Date().toISOString().slice(0, 10);
        const demoContent = `---
name: getting-started
description: 跨三端 /wiki 沉淀、[[slug]] 双向内链、CONFLICT 冲突标注、Mermaid 在线改图与一键导出可编辑 Word 的完整用法
tags: [workflow, guide, mdtool]
updated: ${today}
source: MDTool 示例
---

# MDTool 使用与工作流指南

## 一句话结论 (TL;DR)

平时在 **Antigravity / Claude Code / Codex** 聊完有价值的技术细节，直接敲 \`/wiki\` 自动增量沉淀到本地 Markdown；积累多了运行 \`/wiki organize\` 自动整理合并；平时在本网页秒搜查阅、实时微调架构图；需要交付时点右上角 **导出 Word** 一键带走图文。

## 整体架构图（原生高颜值 SVG 渲染）

相比默认流程图，原生 \`svg\` 代码块视觉质感更接近专业技术白皮书，且导出 Word 后右键 **「转换为形状」** 可直接拆散编辑：

\`\`\`svg
<svg viewBox="0 0 820 340" xmlns="http://www.w3.org/2000/svg" font-family="PingFang SC, Microsoft YaHei, Segoe UI, sans-serif">
  <defs>
    <filter id="cardShadow" x="-8%" y="-8%" width="116%" height="120%">
      <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#0f172a" flood-opacity="0.06" />
    </filter>
    <marker id="arrowBlue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#3b82f6" />
    </marker>
    <marker id="arrowSlate" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
    </marker>
  </defs>
  <rect x="0" y="0" width="820" height="340" rx="14" fill="#ffffff" />
  <rect x="20" y="20" width="198" height="278" rx="12" fill="#eff6ff" stroke="#bfdbfe" stroke-width="1.5" />
  <text x="119" y="48" text-anchor="middle" font-size="13.5" font-weight="700" fill="#1d4ed8">AI 编程对话入口</text>
  <rect x="36" y="66" width="166" height="42" rx="8" fill="#ffffff" stroke="#93c5fd" stroke-width="1.2" filter="url(#cardShadow)" />
  <text x="119" y="92" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a">Antigravity</text>
  <rect x="36" y="120" width="166" height="42" rx="8" fill="#ffffff" stroke="#93c5fd" stroke-width="1.2" filter="url(#cardShadow)" />
  <text x="119" y="146" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a">Claude Code</text>
  <rect x="36" y="174" width="166" height="42" rx="8" fill="#ffffff" stroke="#93c5fd" stroke-width="1.2" filter="url(#cardShadow)" />
  <text x="119" y="200" text-anchor="middle" font-size="13" font-weight="600" fill="#0f172a">Codex CLI</text>
  <rect x="36" y="236" width="166" height="40" rx="20" fill="#2563eb" filter="url(#cardShadow)" />
  <text x="119" y="261" text-anchor="middle" font-size="12.5" font-weight="600" fill="#ffffff">输入 /wiki 即时沉淀</text>
  <line x1="218" y1="158" x2="268" y2="158" stroke="#3b82f6" stroke-width="2" marker-end="url(#arrowBlue)" />
  <text x="243" y="148" text-anchor="middle" font-size="11" font-weight="600" fill="#2563eb">热上下文</text>
  <rect x="276" y="20" width="268" height="278" rx="12" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.5" />
  <text x="410" y="48" text-anchor="middle" font-size="13.5" font-weight="700" fill="#0f172a">本地活体 Wiki (~/ai-wiki)</text>
  <rect x="292" y="66" width="236" height="50" rx="8" fill="#ffffff" stroke="#3b82f6" stroke-width="1.4" filter="url(#cardShadow)" />
  <text x="410" y="88" text-anchor="middle" font-size="13" font-weight="700" fill="#0f172a">_index.md 导航地图</text>
  <text x="410" y="106" text-anchor="middle" font-size="11" fill="#64748b">先查地图，拒绝碎片文档堆砌</text>
  <line x1="360" y1="116" x2="348" y2="136" stroke="#64748b" stroke-width="1.4" marker-end="url(#arrowSlate)" />
  <line x1="460" y1="116" x2="472" y2="136" stroke="#64748b" stroke-width="1.4" marker-end="url(#arrowSlate)" />
  <rect x="292" y="142" width="112" height="58" rx="8" fill="#ecfdf5" stroke="#10b981" stroke-width="1.3" filter="url(#cardShadow)" />
  <text x="348" y="167" text-anchor="middle" font-size="12.5" font-weight="700" fill="#065f46">增量合并旧词条</text>
  <text x="348" y="186" text-anchor="middle" font-size="11" fill="#047857">CONFLICT 显式标注</text>
  <rect x="416" y="142" width="112" height="58" rx="8" fill="#eff6ff" stroke="#3b82f6" stroke-width="1.3" filter="url(#cardShadow)" />
  <text x="472" y="167" text-anchor="middle" font-size="12.5" font-weight="700" fill="#1e40af">新建主题词条</text>
  <text x="472" y="186" text-anchor="middle" font-size="11" fill="#2563eb">标准 Frontmatter</text>
  <line x1="348" y1="200" x2="365" y2="220" stroke="#64748b" stroke-width="1.4" marker-end="url(#arrowSlate)" />
  <line x1="472" y1="200" x2="455" y2="220" stroke="#64748b" stroke-width="1.4" marker-end="url(#arrowSlate)" />
  <rect x="292" y="226" width="236" height="54" rx="8" fill="#fffbeb" stroke="#f59e0b" stroke-width="1.3" filter="url(#cardShadow)" />
  <text x="410" y="249" text-anchor="middle" font-size="12.5" font-weight="700" fill="#92400e">Git 自动留痕 + /wiki organize</text>
  <text x="410" y="268" text-anchor="middle" font-size="11" fill="#b45309">随时 Diff 回滚 · 定期去重修复内链</text>
  <line x1="544" y1="158" x2="594" y2="158" stroke="#3b82f6" stroke-width="2" marker-end="url(#arrowBlue)" />
  <text x="569" y="148" text-anchor="middle" font-size="11" font-weight="600" fill="#2563eb">消费交付</text>
  <rect x="602" y="20" width="198" height="278" rx="12" fill="#f5f3ff" stroke="#ddd6fe" stroke-width="1.5" />
  <text x="701" y="48" text-anchor="middle" font-size="13.5" font-weight="700" fill="#5b21b6">查阅、微调与交付</text>
  <rect x="618" y="68" width="166" height="58" rx="8" fill="#ffffff" stroke="#8b5cf6" stroke-width="1.3" filter="url(#cardShadow)" />
  <text x="701" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="#0f172a">本地 Web 工作台</text>
  <text x="701" y="111" text-anchor="middle" font-size="11" fill="#64748b">秒搜 · 内链 · 在线改图</text>
  <rect x="618" y="142" width="166" height="58" rx="8" fill="#ffffff" stroke="#6366f1" stroke-width="1.3" filter="url(#cardShadow)" />
  <text x="701" y="166" text-anchor="middle" font-size="13" font-weight="700" fill="#0f172a">一键导出 Word</text>
  <text x="701" y="185" text-anchor="middle" font-size="11" fill="#64748b">矢量 SVG + 高清 PNG</text>
  <rect x="618" y="216" width="166" height="58" rx="8" fill="#ffffff" stroke="#10b981" stroke-width="1.3" filter="url(#cardShadow)" />
  <text x="701" y="240" text-anchor="middle" font-size="13" font-weight="700" fill="#0f172a">按需反哺 AI</text>
  <text x="701" y="259" text-anchor="middle" font-size="11" fill="#64748b">/wiki 查 · 不污染上下文</text>
  <text x="410" y="322" text-anchor="middle" font-size="11.5" fill="#64748b">纯本地 Markdown + Git · 零第三方 API Key · 三端共享知识资产</text>
</svg>
\`\`\`

## 轻量流程图对比（现代美化版 Mermaid · 可一键切手绘风）

\`\`\`mermaid
flowchart TD
    A["排查完 Bug / 理清架构"] -->|"/wiki 记住要点"| B{"_index.md 已有词条？"}
    B -->|"是"| C["增量合并 + 标出 CONFLICT"]
    B -->|"否"| D["新建 topics/*.md 词条"]
    C --> E["自动 git commit 留痕"]
    D --> E
\`\`\`

> [!TIP] 试试在线改图与双向内链
> - 悬停在架构图右上角点击 **「编辑图表」** 可分屏修改 Mermaid 并保存；
> - 点击类似 [[_index]] 或其他词条的 \`[[slug]]\` 标签可以直接在工作台内跳转；
> - 点击右上角 **「导出 Word」** 会自动嵌入矢量 SVG（Word 2019+/365 右键「转换为形状」即可编辑）及 2x 高清 PNG 兜底图。

## 冲突与演进标注示例

当遇到不同环境或互相矛盾的经验时，AI 不会擅自猜谁对，而是显式标出 \`CONFLICT\` 交给人裁决：

> [!WARNING] CONFLICT (示例：不同环境的超时策略)
> - **来源 A（${today} / 本地开发环境）**：建议将连接超时设为 \`30s\` 方便断点调试。
> - **来源 B（${today} / 生产环境）**：核心链路连接超时不得超过 \`3s\`，避免雪崩阻塞线程池。

## 关键命令速查

\`\`\`bash
# 1. 初始化知识库并安装跨三端 /wiki Skill
mdtool init

# 2. 启动本地知识库工作台
mdtool serve --open

# 3. 在任意 AI 对话中沉淀、查阅或全库大整理
/wiki 记住刚才排查 Redis 分布式锁续期失败的根因
/wiki 查 Redis
/wiki organize
\`\`\`

## 支持的表格与排版效果

| 能力 | 本地工作台 | 导出 Word (.docx) |
| :--- | :--- | :--- |
| Frontmatter 元信息 | 顶部标签卡片展示 | 清晰摘要信息呈现 |
| \`[[slug]]\` 双向内链 | 一键跳转到对应词条 | 保留清晰词条引用 |
| Mermaid 架构图 | 实时渲染 + 分屏在线编辑 | 矢量 SVG + 2x 高清 PNG 双轨嵌入 |
| 历史变更追溯 | 右上角「更新记录」看 Git Diff | 始终导出最新精炼版本 |
`;
        fs.writeFileSync(demoPath, demoContent, 'utf-8');
      }
    }

    await this.git.ensureRepo();
    if (created) {
      await this.git.commitAll('wiki: 初始化本地 AI 技术知识库');
    }

    return { created };
  }

  private detectConflict(body: string): boolean {
    const withoutCode = body.replace(/```[\s\S]*?```/g, '');
    return /\[!WARNING\]\s*CONFLICT|\bCONFLICT\s*[:(（]/i.test(withoutCode);
  }

  private extractMeta(filePath: string, fallbackName: string): {
    title: string;
    slug: string;
    frontmatter: DocFrontmatter;
    hasConflict: boolean;
  } {
    const stem = fallbackName.replace(/\.md$/i, '');
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      const { frontmatter, body } = parseFrontmatter(content);
      const slug = frontmatter.name?.trim() || stem;
      const hasConflict = this.detectConflict(body);
      const lines = body.split(/\r?\n/, 25);
      for (const line of lines) {
        const match = line.match(/^#\s+(.+)$/);
        if (match) {
          return { title: match[1].trim(), slug, frontmatter, hasConflict };
        }
      }
      return { title: stem, slug, frontmatter, hasConflict };
    } catch {
      return { title: stem, slug: stem, frontmatter: {}, hasConflict: false };
    }
  }

  getBacklinks(targetRelPath: string, targetSlug: string): BacklinkItem[] {
    const files = this.collectMarkdownFiles(this.wikiDir);
    const backlinks: BacklinkItem[] = [];
    const targetLowerPath = targetRelPath.toLowerCase();
    const targetStem = path.basename(targetRelPath, '.md').toLowerCase();
    const targetLowerSlug = targetSlug.toLowerCase();

    for (const fullPath of files) {
      const relPath = path.relative(this.wikiDir, fullPath).replace(/\\/g, '/');
      if (relPath.toLowerCase() === targetLowerPath) continue;

      try {
        const raw = fs.readFileSync(fullPath, 'utf-8');
        const withoutCode = raw.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]+`/g, '');
        let matched = false;

        // Check [[slug]] references
        const wikiLinkRe = /\[\[([^\]|\n]+)(?:\|[^\]\n]+)?\]\]/g;
        let m: RegExpExecArray | null;
        while ((m = wikiLinkRe.exec(withoutCode)) !== null) {
          const ref = m[1].trim().toLowerCase();
          if (ref === targetLowerSlug || ref === targetStem || ref === targetLowerPath.replace(/\.md$/, '')) {
            matched = true;
            break;
          }
        }

        // Check standard markdown links to the target .md file
        if (!matched && withoutCode.toLowerCase().includes(targetLowerPath)) {
          matched = true;
        }

        if (matched) {
          const meta = this.extractMeta(fullPath, path.basename(relPath));
          backlinks.push({
            path: relPath,
            slug: meta.slug,
            title: meta.title,
          });
        }
      } catch {
        // ignore unreadable file
      }
    }

    return backlinks.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
  }

  getSlugMap(): Record<string, string> {
    const map: Record<string, string> = {};
    const files = this.collectMarkdownFiles(this.wikiDir);
    for (const fullPath of files) {
      const relPath = path.relative(this.wikiDir, fullPath).replace(/\\/g, '/');
      const stem = path.basename(relPath, '.md');
      const { slug } = this.extractMeta(fullPath, path.basename(relPath));
      map[stem.toLowerCase()] = relPath;
      map[slug.toLowerCase()] = relPath;
      map[relPath.replace(/\.md$/i, '').toLowerCase()] = relPath;
    }
    return map;
  }

  getTree(): TreeNode[] {
    if (!fs.existsSync(this.wikiDir)) {
      return [];
    }

    const walk = (dirPath: string): TreeNode[] => {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      const nodes: TreeNode[] = [];

      for (const entry of entries) {
        if (entry.name.startsWith('.') && entry.name !== '.md') continue;
        if (IGNORED_DIRS.has(entry.name)) continue;

        const fullPath = path.join(dirPath, entry.name);
        const relPath = path.relative(this.wikiDir, fullPath).replace(/\\/g, '/');

        if (entry.isDirectory()) {
          const children = walk(fullPath);
          if (children.length > 0 || relPath === 'topics') {
            nodes.push({
              name: entry.name,
              title: entry.name === 'topics' ? '知识主题 (topics)' : entry.name,
              path: relPath,
              type: 'folder',
              children,
            });
          }
        } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
          const stat = fs.statSync(fullPath);
          const meta = this.extractMeta(fullPath, entry.name);
          nodes.push({
            name: entry.name,
            slug: meta.slug,
            title: meta.title,
            description: meta.frontmatter.description,
            tags: meta.frontmatter.tags,
            hasConflict: meta.hasConflict,
            path: relPath,
            type: 'file',
            updatedAt: stat.mtime.toISOString(),
          });
        }
      }

      return nodes.sort((a, b) => {
        if (a.path === '_index.md') return -1;
        if (b.path === '_index.md') return 1;
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return a.title.localeCompare(b.title, 'zh-CN');
      });
    };

    return walk(this.wikiDir);
  }

  readDocument(relPath: string): WikiDocument {
    const normalized = this.normalizeRelPath(relPath);
    const fullPath = this.resolveSafePath(normalized);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      throw new Error(`Document not found: ${normalized}`);
    }
    const content = fs.readFileSync(fullPath, 'utf-8');
    const stat = fs.statSync(fullPath);
    const meta = this.extractMeta(fullPath, path.basename(normalized));
    return {
      path: normalized,
      slug: meta.slug,
      title: meta.title,
      frontmatter: meta.frontmatter,
      hasConflict: meta.hasConflict,
      backlinks: this.getBacklinks(normalized, meta.slug),
      content,
      updatedAt: stat.mtime.toISOString(),
      size: stat.size,
    };
  }

  async writeDocument(
    relPath: string,
    content: string,
    commitMessage?: string,
  ): Promise<{ doc: WikiDocument; committed: boolean; hash?: string }> {
    let normalized = this.normalizeRelPath(relPath);
    if (!normalized.toLowerCase().endsWith('.md')) {
      normalized += '.md';
    }
    const fullPath = this.resolveSafePath(normalized);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf-8');

    const doc = this.readDocument(normalized);
    const msg = commitMessage?.trim() || `wiki: 更新 ${doc.title} (${normalized})`;
    const commitRes = await this.git.commitAll(msg);
    return {
      doc,
      committed: commitRes.committed,
      hash: commitRes.hash,
    };
  }

  async deleteDocument(relPath: string): Promise<void> {
    const normalized = this.normalizeRelPath(relPath);
    if (normalized === '_index.md') {
      throw new Error('Cannot delete _index.md');
    }
    const fullPath = this.resolveSafePath(normalized);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Document not found: ${normalized}`);
    }
    fs.unlinkSync(fullPath);
    await this.git.commitAll(`wiki: 删除 ${normalized}`);
  }

  private collectMarkdownFiles(dirPath: string): string[] {
    if (!fs.existsSync(dirPath)) return [];
    const results: string[] = [];
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        results.push(...this.collectMarkdownFiles(full));
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        results.push(full);
      }
    }
    return results;
  }

  search(query: string, tagFilter?: string): SearchResult[] {
    const q = query.trim().toLowerCase();
    const tagQ = tagFilter?.trim().toLowerCase() || '';
    if (!q && !tagQ) return [];

    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const files = this.collectMarkdownFiles(this.wikiDir);
    const results: SearchResult[] = [];

    for (const fullPath of files) {
      const relPath = path.relative(this.wikiDir, fullPath).replace(/\\/g, '/');
      const content = fs.readFileSync(fullPath, 'utf-8');
      const meta = this.extractMeta(fullPath, path.basename(relPath));
      const docTags = (meta.frontmatter.tags || []).map((t) => t.toLowerCase());

      if (tagQ && !docTags.includes(tagQ)) {
        continue;
      }

      const lowerTitle = meta.title.toLowerCase();
      const lowerSlug = meta.slug.toLowerCase();
      const lowerDesc = (meta.frontmatter.description || '').toLowerCase();
      const lowerPath = relPath.toLowerCase();
      const lines = content.split(/\r?\n/);

      let score = tagQ ? 10 : 0;
      const matches: Array<{ line: number; snippet: string }> = [];

      for (const term of terms) {
        if (lowerTitle.includes(term)) score += 10;
        if (lowerSlug.includes(term)) score += 8;
        if (lowerDesc.includes(term)) score += 6;
        if (docTags.some((t) => t.includes(term))) score += 7;
        if (lowerPath.includes(term)) score += 4;
      }

      if (terms.length > 0) {
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const lowerLine = line.toLowerCase();
          const hitCount = terms.reduce((acc, term) => (lowerLine.includes(term) ? acc + 1 : acc), 0);
          if (hitCount > 0) {
            score += hitCount * 2;
            if (matches.length < 4) {
              const trimmed = line.trim();
              matches.push({
                line: i + 1,
                snippet: trimmed.length > 140 ? `${trimmed.slice(0, 140)}…` : trimmed,
              });
            }
          }
        }
      }

      const fullLower = `${lowerTitle}\n${lowerSlug}\n${lowerDesc}\n${docTags.join(' ')}\n${lowerPath}\n${content.toLowerCase()}`;
      const allMatched = terms.every((t) => fullLower.includes(t));

      if (allMatched && score > 0) {
        results.push({
          path: relPath,
          slug: meta.slug,
          title: meta.title,
          description: meta.frontmatter.description,
          tags: meta.frontmatter.tags,
          hasConflict: meta.hasConflict,
          score,
          matches,
        });
      }
    }

    return results.sort((a, b) => b.score - a.score).slice(0, 30);
  }

  async saveAsset(
    topicSlug: string,
    filename: string,
    base64Data?: string,
    options?: { textContent?: string; overwritePath?: string },
  ): Promise<{ assetRelPath: string; url: string }> {
    let assetRelPath: string;

    if (options?.overwritePath) {
      const normalized = this.normalizeRelPath(options.overwritePath);
      if (!normalized.startsWith('assets/')) {
        throw new Error('Asset overwrite path must stay inside assets/');
      }
      assetRelPath = normalized;
    } else {
      const safeSlug = topicSlug.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-') || 'misc';
      const isExcalidrawSvg = filename.toLowerCase().endsWith('.excalidraw.svg');
      const ext = isExcalidrawSvg ? '.excalidraw.svg' : path.extname(filename).toLowerCase() || '.png';
      const rawBase = isExcalidrawSvg
        ? filename.slice(0, -'.excalidraw.svg'.length)
        : path.basename(filename, ext);
      const baseName = rawBase.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 48) || 'diagram';
      const finalName = `${baseName}-${Date.now().toString(36)}${ext}`;
      assetRelPath = `assets/${safeSlug}/${finalName}`;
    }

    const fullPath = this.resolveSafePath(assetRelPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });

    if (typeof options?.textContent === 'string') {
      fs.writeFileSync(fullPath, options.textContent, 'utf-8');
    } else if (base64Data) {
      const cleanBase64 = base64Data.replace(/^data:[^;]+;base64,/, '');
      fs.writeFileSync(fullPath, Buffer.from(cleanBase64, 'base64'));
    } else {
      throw new Error('Missing asset payload');
    }

    const commitMsg = options?.overwritePath
      ? `wiki: 更新白板图 ${assetRelPath}`
      : `wiki: 保存资源 ${assetRelPath}`;
    await this.git.commitAll(commitMsg);

    return {
      assetRelPath,
      url: `/wiki-assets/${assetRelPath}`,
    };
  }

  getStats(): { totalDocs: number; totalAssets: number; wikiDir: string } {
    const docs = this.collectMarkdownFiles(this.wikiDir);
    const assetsDir = path.join(this.wikiDir, 'assets');
    let totalAssets = 0;
    const countFiles = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) countFiles(full);
        else totalAssets++;
      }
    };
    countFiles(assetsDir);

    return {
      totalDocs: docs.length,
      totalAssets,
      wikiDir: this.wikiDir,
    };
  }
}

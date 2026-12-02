import fs from 'node:fs';
import path from 'node:path';
import {
  loadConfig,
  saveConfig,
  type DreamApiConfig,
  type DreamProviderType,
} from './config.js';
import type { WikiService } from './wikiService.js';

export interface DreamStatus {
  lastDreamAt: string | null;
  commitsSinceDream: number;
  docsAddedSinceDream: number;
  totalDocs: number;
  shouldRemind: boolean;
  remindReason: string | null;
  apiConfig: {
    provider: DreamProviderType;
    baseUrl: string;
    model: string;
    hasApiKey: boolean;
    maskedApiKey: string;
  };
}

export interface DreamMergeItem {
  keepPath: string;
  mergePaths: string[];
  reason: string;
  mergedContent: string;
}

export interface DreamUpdateItem {
  path: string;
  reason: string;
  updatedContent: string;
}

export interface DreamConflictItem {
  paths: string[];
  description: string;
}

export interface DreamProposal {
  summary: string;
  merges: DreamMergeItem[];
  updates: DreamUpdateItem[];
  conflictsFound: DreamConflictItem[];
  newIndexContent?: string;
  changes: string[];
  modelUsed: string;
  docsScanned: number;
}

function maskKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  // Try direct JSON first
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    // Strip markdown code fence if model wrapped JSON
    const fence = trimmed.match(/```(?:json)?\s*\r?\n([\s\S]*?)```/i);
    if (fence) {
      return JSON.parse(fence[1].trim()) as Record<string, unknown>;
    }
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error('模型返回的不是合法 JSON 格式，请重试或更换更稳定的模型');
  }
}

export async function getDreamStatus(wiki: WikiService): Promise<DreamStatus> {
  const config = loadConfig();
  const stats = wiki.getStats();
  const commits = await wiki.git.getHistory(undefined, 80);

  // Detect last dream/organize either from config state or git commit messages
  const dreamCommitInGit = commits.find((c) =>
    /^wiki:\s*(dream|organize)\b/i.test(c.message.trim()),
  );

  const lastDreamAt = config.dreamState?.lastDreamAt || dreamCommitInGit?.date || null;
  const lastDreamHash = config.dreamState?.lastDreamCommit || dreamCommitInGit?.hash || null;

  let commitsSinceDream = commits.length;
  if (lastDreamHash) {
    const idx = commits.findIndex(
      (c) => c.hash === lastDreamHash || c.shortHash === lastDreamHash,
    );
    commitsSinceDream = idx >= 0 ? idx : commits.length;
  }

  const prevCount = config.dreamState?.lastDreamDocCount ?? 0;
  const docsAddedSinceDream = Math.max(0, stats.totalDocs - prevCount);

  const daysSinceDream = lastDreamAt
    ? Math.floor((Date.now() - new Date(lastDreamAt).getTime()) / (1000 * 3600 * 24))
    : 0;

  let shouldRemind = false;
  let remindReason: string | null = null;
  if (stats.totalDocs >= 5 && commitsSinceDream >= 6) {
    shouldRemind = true;
    remindReason = `距上次整理已有 ${commitsSinceDream} 次改动`;
  } else if (stats.totalDocs >= 5 && lastDreamAt && daysSinceDream >= 7 && commitsSinceDream > 0) {
    shouldRemind = true;
    remindReason = `已 ${daysSinceDream} 天未做梦整理`;
  } else if (stats.totalDocs >= 6 && !lastDreamAt) {
    shouldRemind = true;
    remindReason = `已积累 ${stats.totalDocs} 篇，适合做一次整理`;
  }

  const dreamApi = config.dreamApi || {
    provider: 'openai' as DreamProviderType,
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-6-luna',
  };

  return {
    lastDreamAt,
    commitsSinceDream,
    docsAddedSinceDream,
    totalDocs: stats.totalDocs,
    shouldRemind,
    remindReason,
    apiConfig: {
      provider: dreamApi.provider === 'anthropic' ? 'anthropic' : 'openai',
      baseUrl: dreamApi.baseUrl || 'https://api.openai.com/v1',
      model: dreamApi.model || 'gpt-6-luna',
      hasApiKey: Boolean(dreamApi.apiKey?.trim()),
      maskedApiKey: maskKey(dreamApi.apiKey || ''),
    },
  };
}

export function saveDreamApiSettings(input: Partial<DreamApiConfig>): void {
  const current = loadConfig();
  const prev = current.dreamApi || {
    provider: 'openai' as DreamProviderType,
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-6-luna',
  };

  const provider: DreamProviderType =
    input.provider === 'anthropic'
      ? 'anthropic'
      : input.provider === 'openai'
        ? 'openai'
        : prev.provider || 'openai';

  saveConfig({
    dreamApi: {
      provider,
      baseUrl: (input.baseUrl ?? prev.baseUrl).trim().replace(/\/+$/, ''),
      model: (input.model ?? prev.model).trim(),
      // Empty string keeps existing key unless explicitly cleared via '__CLEAR__'
      apiKey:
        input.apiKey === '__CLEAR__'
          ? ''
          : input.apiKey && input.apiKey.trim()
            ? input.apiKey.trim()
            : prev.apiKey,
    },
  });
}

function collectWikiDocsForDream(wiki: WikiService, maxTotalChars = 75_000): Array<{
  path: string;
  content: string;
}> {
  const tree = wiki.getTree();
  const filePaths: string[] = [];

  const walk = (nodes: typeof tree) => {
    for (const n of nodes) {
      if (n.type === 'file') filePaths.push(n.path);
      else if (n.children) walk(n.children);
    }
  };
  walk(tree);

  const docs: Array<{ path: string; content: string }> = [];
  let totalChars = 0;

  for (const relPath of filePaths) {
    try {
      const doc = wiki.readDocument(relPath);
      const snippet = doc.content.length > 18_000 ? `${doc.content.slice(0, 18_000)}\n<!-- truncated -->` : doc.content;
      if (totalChars + snippet.length > maxTotalChars && docs.length >= 2) {
        break;
      }
      docs.push({ path: doc.path, content: snippet });
      totalChars += snippet.length;
    } catch {
      // ignore unreadable file
    }
  }
  return docs;
}

const DREAM_SYSTEM_PROMPT = `你是本地 AI 技术知识库（MDTool）的「做梦整理器（Dream / Organizer）」，遵循 Anthropic knowledge-wiki 的 Organizer 治理规范。

你的职责是审阅整个本地 Markdown 知识库，输出一份**严格 JSON 格式的整理提案**（只整理结构、补齐内链、去重合并、发现跨文档冲突；绝不编造新事实、绝不删掉有效代码与实战结论、绝不写入任何密钥或 Token）。

重点检查以下 5 项：
1. **重复/碎片合并（merges）**：若两篇或多篇 topics/*.md 高度重叠，合并到命名更准确的那一篇（keepPath），保留全部有效事实、代码与图表；无重复则 merges 为空数组 []。
2. **单篇规范与双向内链（updates）**：
   - 补齐缺失或不规范的 YAML Frontmatter（name 与文件名 stem 一致、description 一句话说明用途、tags、updated）；
   - 为关联词条补充 [[slug]] 双向内链；
   - 清理明显口水废话，但完整保留原代码块、SVG/Mermaid 图表与 ../assets/... 图片引用；
   - 如果某篇文章本身已经很规范无需改动，**不要放进 updates**！
3. **跨文档冲突扫描（conflictsFound）**：发现不同笔记中存在相互矛盾的技术结论或环境配置时，记录到 conflictsFound，并在对应文档更新中用 > [!WARNING] CONFLICT 显式标出，严禁擅自猜测删掉哪一边。
4. **重建整洁的 _index.md（newIndexContent）**：按 ## <领域分类> 分组列出全库所有现存词条（每条一行 \`- [[slug]] — 一句话摘要（\\\`topics/...\\\`）\`），确保无死链、无遗漏；如果 _index.md 已完全准确可留空省略。
5. **诚实克制**：如果当前知识库只有 1~2 篇且结构已经非常干净，merges 和 updates 可以为空数组 []，在 summary 中如实说明「当前知识库结构清晰，暂无需要合并或修改的词条」。

必须且只能输出一个合法 JSON 对象，结构如下：
{
  "summary": "2~3 句中文整体诊断摘要",
  "merges": [
    {
      "keepPath": "topics/xxx.md",
      "mergePaths": ["topics/old-dup.md"],
      "reason": "合并原因",
      "mergedContent": "合并后的完整 Markdown 内容（含 YAML Frontmatter）"
    }
  ],
  "updates": [
    {
      "path": "topics/yyy.md",
      "reason": "优化原因（如补齐 Frontmatter / 添加 [[slug]] 内链 / 标出 CONFLICT）",
      "updatedContent": "更新后的完整 Markdown 内容"
    }
  ],
  "conflictsFound": [
    {
      "paths": ["topics/a.md", "topics/b.md"],
      "description": "冲突简述"
    }
  ],
  "newIndexContent": "可选：更新后的 _index.md 完整内容；若无需改动可为 null",
  "changes": ["简短变更要点 1", "简短变更要点 2"]
}`;

export async function runDreamPreview(
  wiki: WikiService,
  overrideApi?: Partial<DreamApiConfig>,
): Promise<DreamProposal> {
  const config = loadConfig();
  const provider: DreamProviderType =
    overrideApi?.provider === 'anthropic'
      ? 'anthropic'
      : overrideApi?.provider === 'openai'
        ? 'openai'
        : config.dreamApi?.provider === 'anthropic'
          ? 'anthropic'
          : 'openai';

  const defaultBase =
    provider === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1';
  const defaultModel = provider === 'anthropic' ? 'claude-haiku-5-5' : 'gpt-6-luna';

  const baseUrl = (overrideApi?.baseUrl || config.dreamApi?.baseUrl || defaultBase)
    .trim()
    .replace(/\/+$/, '');
  const model = (overrideApi?.model || config.dreamApi?.model || defaultModel).trim();
  const apiKey = (overrideApi?.apiKey || config.dreamApi?.apiKey || '').trim();

  if (!apiKey) {
    throw new Error('请先填写 OpenAI 或 Claude 兼容接口的 API Key');
  }

  const docs = collectWikiDocsForDream(wiki);
  if (docs.length === 0) {
    throw new Error('当前知识库为空，先用 /wiki 沉淀几篇笔记再来做梦整理吧');
  }

  const corpusText = docs
    .map((d) => `===== FILE: ${d.path} =====\n${d.content}`)
    .join('\n\n');

  const userPrompt = `以下是当前知识库的全部 ${docs.length} 篇文档，请执行「做梦整理」诊断并输出严格 JSON 提案：\n\n${corpusText}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000);

  let rawResponseText = '';
  try {
    if (provider === 'anthropic') {
      const endpoint = baseUrl.endsWith('/messages')
        ? baseUrl
        : baseUrl.endsWith('/v1')
          ? `${baseUrl}/messages`
          : `${baseUrl}/v1/messages`;

      // Claude 5.5+ requires anthropic-version 2026-10-21 and rejects legacy temperature/top_p params
      const isLegacyClaude = /claude-[34]|claude-.*-[34][-.]/i.test(model);
      const anthropicVersion = isLegacyClaude ? '2023-06-01' : '2026-10-21';

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': anthropicVersion,
        },
        body: JSON.stringify({
          model,
          max_tokens: 8192,
          system: DREAM_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: userPrompt }],
        }),
        signal: controller.signal,
      });

      const text = await res.text();
      if (!res.ok) {
        throw new Error(`Claude 兼容接口调用失败 (HTTP ${res.status}): ${text.slice(0, 300)}`);
      }

      const parsed = JSON.parse(text) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      rawResponseText =
        parsed.content
          ?.filter((b) => b.type === 'text' && b.text)
          .map((b) => b.text)
          .join('\n') || '';
    } else {
      const endpoint = baseUrl.endsWith('/chat/completions')
        ? baseUrl
        : `${baseUrl}/chat/completions`;

      const callOpenAi = async (withJsonFormat: boolean) => {
        const payload: Record<string, unknown> = {
          model,
          messages: [
            { role: 'system', content: DREAM_SYSTEM_PROMPT },
            { role: 'user', content: userPrompt },
          ],
        };
        if (withJsonFormat) {
          payload.response_format = { type: 'json_object' };
        }
        return fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      };

      let res = await callOpenAi(true);
      let text = await res.text();
      // Graceful fallback if a relay or model rejects response_format
      if (!res.ok && res.status === 400 && /response_format/i.test(text)) {
        res = await callOpenAi(false);
        text = await res.text();
      }
      if (!res.ok) {
        throw new Error(`OpenAI 兼容接口调用失败 (HTTP ${res.status}): ${text.slice(0, 300)}`);
      }

      const parsed = JSON.parse(text) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      rawResponseText = parsed.choices?.[0]?.message?.content || '';
    }

    if (!rawResponseText.trim()) {
      throw new Error('模型返回内容为空');
    }
  } finally {
    clearTimeout(timeout);
  }

  const data = extractJsonObject(rawResponseText);

  const merges: DreamMergeItem[] = Array.isArray(data.merges)
    ? data.merges
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
        .map((m) => ({
          keepPath: String(m.keepPath || '').trim(),
          mergePaths: Array.isArray(m.mergePaths) ? m.mergePaths.map((p) => String(p).trim()).filter(Boolean) : [],
          reason: String(m.reason || '').trim(),
          mergedContent: String(m.mergedContent || ''),
        }))
        .filter((m) => m.keepPath && m.mergedContent.trim())
    : [];

  const updates: DreamUpdateItem[] = Array.isArray(data.updates)
    ? data.updates
        .filter((u): u is Record<string, unknown> => Boolean(u && typeof u === 'object'))
        .map((u) => ({
          path: String(u.path || '').trim(),
          reason: String(u.reason || '').trim(),
          updatedContent: String(u.updatedContent || ''),
        }))
        .filter((u) => u.path && u.path !== '_index.md' && u.updatedContent.trim())
    : [];

  const conflictsFound: DreamConflictItem[] = Array.isArray(data.conflictsFound)
    ? data.conflictsFound
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => ({
          paths: Array.isArray(c.paths) ? c.paths.map((p) => String(p).trim()) : [],
          description: String(c.description || '').trim(),
        }))
        .filter((c) => c.description)
    : [];

  const newIndexContent =
    typeof data.newIndexContent === 'string' && data.newIndexContent.trim()
      ? data.newIndexContent
      : undefined;

  const changes = Array.isArray(data.changes)
    ? data.changes.map((s) => String(s).trim()).filter(Boolean)
    : [];

  return {
    summary: String(data.summary || '整理分析完成').trim(),
    merges,
    updates,
    conflictsFound,
    newIndexContent,
    changes,
    modelUsed: model,
    docsScanned: docs.length,
  };
}

export async function applyDreamProposal(
  wiki: WikiService,
  payload: {
    merges: DreamMergeItem[];
    updates: DreamUpdateItem[];
    newIndexContent?: string;
    summary?: string;
  },
): Promise<{
  appliedMerges: number;
  appliedUpdates: number;
  updatedIndex: boolean;
  commitHash?: string;
}> {
  // Safety net: commit any pending local edits before applying dream changes
  await wiki.git.commitAll('wiki: 做梦整理前自动快照');

  let appliedMerges = 0;
  let appliedUpdates = 0;
  let updatedIndex = false;

  for (const merge of payload.merges || []) {
    if (!merge.keepPath || !merge.mergedContent?.trim()) continue;
    const keepSafe = wiki.resolveSafePath(merge.keepPath);
    fs.mkdirSync(path.dirname(keepSafe), { recursive: true });
    fs.writeFileSync(keepSafe, merge.mergedContent, 'utf-8');

    for (const delRel of merge.mergePaths || []) {
      const normDel = wiki.normalizeRelPath(delRel);
      const normKeep = wiki.normalizeRelPath(merge.keepPath);
      if (normDel === '_index.md' || normDel === normKeep) continue;
      const delFull = wiki.resolveSafePath(normDel);
      if (fs.existsSync(delFull)) {
        fs.unlinkSync(delFull);
      }
    }
    appliedMerges++;
  }

  for (const upd of payload.updates || []) {
    if (!upd.path || !upd.updatedContent?.trim()) continue;
    const safeFull = wiki.resolveSafePath(upd.path);
    fs.mkdirSync(path.dirname(safeFull), { recursive: true });
    fs.writeFileSync(safeFull, upd.updatedContent, 'utf-8');
    appliedUpdates++;
  }

  if (payload.newIndexContent && payload.newIndexContent.trim()) {
    const idxFull = wiki.resolveSafePath('_index.md');
    fs.writeFileSync(idxFull, payload.newIndexContent, 'utf-8');
    updatedIndex = true;
  }

  const commitMsg = `wiki: dream 深度整理（合并 ${appliedMerges} 组，优化 ${appliedUpdates} 篇${updatedIndex ? '，更新索引' : ''}）`;
  const commitRes = await wiki.git.commitAll(commitMsg);
  const stats = wiki.getStats();

  saveConfig({
    dreamState: {
      lastDreamAt: new Date().toISOString(),
      lastDreamCommit: commitRes.hash || loadConfig().dreamState?.lastDreamCommit,
      lastDreamDocCount: stats.totalDocs,
    },
  });

  return {
    appliedMerges,
    appliedUpdates,
    updatedIndex,
    commitHash: commitRes.hash,
  };
}

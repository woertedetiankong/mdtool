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
  /** Total documents in the wiki (docsScanned can be lower when the wiki exceeds the prompt budget). */
  docsTotal: number;
  /** Human-readable notes about what was left out or dropped for safety. */
  warnings: string[];
}

/** A document longer than this is sent truncated and treated as read-only. */
const DREAM_DOC_CHAR_LIMIT = 18_000;
/** Overall prompt budget for document text. */
const DREAM_TOTAL_CHAR_LIMIT = 75_000;
const TRUNCATION_MARKER = '<!-- mdtool:truncated -->';
const DREAM_MAX_OUTPUT_TOKENS = 16_000;
const DREAM_TIMEOUT_MS = 300_000;

function maskKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  // The whole reply, then (if the model wrapped it) a fenced block, then the outermost braces
  const candidates: string[] = [trimmed];
  const fence = trimmed.match(/```(?:json)?\s*\r?\n([\s\S]*?)```/i);
  if (fence) candidates.push(fence[1].trim());
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(trimmed.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      // Only a JSON object is a proposal: an array, string or number is not
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try the next candidate
    }
  }
  throw new Error('模型返回的不是合法 JSON 格式，请重试或更换更稳定的模型');
}

export async function getDreamStatus(wiki: WikiService): Promise<DreamStatus> {
  const config = loadConfig();
  const stats = wiki.getStats();
  const commits = await wiki.git.getHistory(undefined, 80);

  // The last organize run is whichever is more recent: the one this app recorded in its
  // config, or a `wiki: dream|organize ...` commit made by an agent running /wiki organize.
  const gitIdx = commits.findIndex((c) => /^wiki:\s*(dream|organize)\b/i.test(c.message.trim()));

  const state = config.dreamState;
  const stateHash = state?.lastDreamCommit;
  const stateIdx = stateHash
    ? commits.findIndex((c) => c.hash === stateHash || c.shortHash === stateHash)
    : -1;
  // Recorded state only counts for this wiki: either tagged with this directory, or (older
  // configs without the tag) pointing at a commit that exists in this repository.
  const stateIsForThisWiki = state?.wikiDir
    ? path.resolve(state.wikiDir) === path.resolve(wiki.wikiDir)
    : stateIdx >= 0;

  let commitsSinceDream = commits.length;
  let lastDreamAt: string | null = null;
  if (stateIsForThisWiki && stateIdx >= 0 && (gitIdx < 0 || stateIdx <= gitIdx)) {
    commitsSinceDream = stateIdx;
    lastDreamAt = state?.lastDreamAt || commits[stateIdx].date;
  } else if (gitIdx >= 0) {
    commitsSinceDream = gitIdx;
    lastDreamAt = commits[gitIdx].date;
  } else if (stateIsForThisWiki && state?.lastDreamAt) {
    lastDreamAt = state.lastDreamAt;
  }

  const prevCount = stateIsForThisWiki ? (state?.lastDreamDocCount ?? 0) : 0;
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

interface DreamCorpus {
  docs: Array<{ path: string; content: string }>;
  /** Paths sent only partially: the model must not rewrite or merge these. */
  truncatedPaths: string[];
  /** Paths not sent at all because the prompt budget was used up. */
  skippedPaths: string[];
  totalDocs: number;
}

function collectWikiDocsForDream(wiki: WikiService): DreamCorpus {
  const tree = wiki.getTree();
  const filePaths: string[] = [];

  const walk = (nodes: typeof tree) => {
    for (const n of nodes) {
      if (n.type === 'file') filePaths.push(n.path);
      else if (n.children) walk(n.children);
    }
  };
  walk(tree);

  const corpus: DreamCorpus = {
    docs: [],
    truncatedPaths: [],
    skippedPaths: [],
    totalDocs: filePaths.length,
  };
  let totalChars = 0;

  for (const relPath of filePaths) {
    let content: string;
    try {
      content = wiki.readDocument(relPath).content;
    } catch {
      corpus.totalDocs -= 1; // unreadable file
      continue;
    }
    const isTruncated = content.length > DREAM_DOC_CHAR_LIMIT;
    const snippet = isTruncated
      ? `${content.slice(0, DREAM_DOC_CHAR_LIMIT)}\n${TRUNCATION_MARKER}`
      : content;
    if (totalChars + snippet.length > DREAM_TOTAL_CHAR_LIMIT && corpus.docs.length >= 2) {
      corpus.skippedPaths.push(relPath);
      continue;
    }
    corpus.docs.push({ path: relPath, content: snippet });
    if (isTruncated) corpus.truncatedPaths.push(relPath);
    totalChars += snippet.length;
  }
  return corpus;
}

/** Document paths the organizer may touch: `.md` files outside hidden directories. */
function safeDreamPath(wiki: WikiService, relPath: string): string | null {
  try {
    return wiki.normalizeDocPath(relPath);
  } catch {
    return null;
  }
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

  const corpus = collectWikiDocsForDream(wiki);
  const { docs } = corpus;
  if (docs.length === 0) {
    throw new Error('当前知识库为空，先用 /wiki 沉淀几篇笔记再来做梦整理吧');
  }
  const isPartial = corpus.skippedPaths.length > 0;

  const corpusText = docs
    .map((d) => `===== FILE: ${d.path} =====\n${d.content}`)
    .join('\n\n');

  const scopeNotes: string[] = [];
  if (isPartial) {
    scopeNotes.push(
      `注意：知识库共有 ${corpus.totalDocs} 篇文档，受篇幅限制本次只提供了其中 ${docs.length} 篇。未提供的文档依然存在：` +
        `不要重建 _index.md（newIndexContent 必须为 null），也不要对未提供的文档做任何合并或修改。`,
    );
  }
  if (corpus.truncatedPaths.length > 0) {
    scopeNotes.push(
      `注意：以下文档过长，只提供了开头部分（以 ${TRUNCATION_MARKER} 结尾），它们是只读的，` +
        `不得出现在 merges 或 updates 中：${corpus.truncatedPaths.join('、')}`,
    );
  }

  const userPrompt =
    `以下是当前知识库的${isPartial ? '部分' : `全部 ${docs.length} 篇`}文档，请执行「做梦整理」诊断并输出严格 JSON 提案：\n\n` +
    (scopeNotes.length > 0 ? `${scopeNotes.join('\n')}\n\n` : '') +
    corpusText;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DREAM_TIMEOUT_MS);
  const truncatedOutputError = () =>
    new Error(
      '模型输出超过长度上限被截断，提案不完整。请换用输出上限更大的模型，或先用 /wiki organize 分批整理。',
    );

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
          max_tokens: DREAM_MAX_OUTPUT_TOKENS,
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
        stop_reason?: string;
      };
      if (parsed.stop_reason === 'max_tokens') {
        throw truncatedOutputError();
      }
      if (parsed.stop_reason === 'refusal') {
        throw new Error('模型拒绝了本次整理请求，请更换模型后重试');
      }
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
        choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
      };
      if (parsed.choices?.[0]?.finish_reason === 'length') {
        throw truncatedOutputError();
      }
      rawResponseText = parsed.choices?.[0]?.message?.content || '';
    }

    if (!rawResponseText.trim()) {
      throw new Error('模型返回内容为空');
    }
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(`模型在 ${DREAM_TIMEOUT_MS / 1000} 秒内没有返回结果，请稍后重试或更换更快的模型`);
    }
    if (err instanceof SyntaxError) {
      throw new Error('接口返回的不是合法 JSON，请检查 Base URL 是否正确');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }

  const data = extractJsonObject(rawResponseText);

  // Only documents the model saw in full may be rewritten or deleted. Anything else
  // (truncated, not sent, or an invalid path) is dropped from the proposal here.
  const sentInFull = new Set(
    docs.map((d) => d.path).filter((p) => !corpus.truncatedPaths.includes(p)),
  );
  const partiallySeen = new Set([...corpus.truncatedPaths, ...corpus.skippedPaths]);
  const warnings: string[] = [];
  let droppedForSafety = 0;
  const isRewritable = (relPath: string): boolean => {
    const safe = safeDreamPath(wiki, relPath);
    if (!safe || partiallySeen.has(safe)) return false;
    // An existing file must have been sent in full; a path that does not exist yet is a new file
    return sentInFull.has(safe) || !fs.existsSync(wiki.resolveSafePath(safe));
  };
  const hasMarker = (text: string) => text.includes(TRUNCATION_MARKER);

  const rawMerges: DreamMergeItem[] = Array.isArray(data.merges)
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
  const merges = rawMerges.filter((m) => {
    const ok =
      isRewritable(m.keepPath) &&
      !hasMarker(m.mergedContent) &&
      m.mergePaths.every((p) => {
        const safe = safeDreamPath(wiki, p);
        return Boolean(safe && sentInFull.has(safe));
      });
    if (!ok) droppedForSafety++;
    return ok;
  });

  const rawUpdates: DreamUpdateItem[] = Array.isArray(data.updates)
    ? data.updates
        .filter((u): u is Record<string, unknown> => Boolean(u && typeof u === 'object'))
        .map((u) => ({
          path: String(u.path || '').trim(),
          reason: String(u.reason || '').trim(),
          updatedContent: String(u.updatedContent || ''),
        }))
        .filter((u) => u.path && u.path !== '_index.md' && u.updatedContent.trim())
    : [];
  const updates = rawUpdates.filter((u) => {
    const ok = isRewritable(u.path) && !hasMarker(u.updatedContent);
    if (!ok) droppedForSafety++;
    return ok;
  });

  const conflictsFound: DreamConflictItem[] = Array.isArray(data.conflictsFound)
    ? data.conflictsFound
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => ({
          paths: Array.isArray(c.paths) ? c.paths.map((p) => String(p).trim()) : [],
          description: String(c.description || '').trim(),
        }))
        .filter((c) => c.description)
    : [];

  // An index rebuilt from a partial view of the wiki would silently lose entries
  const indexIsRewritable = !isPartial && !partiallySeen.has('_index.md');
  const newIndexContent =
    indexIsRewritable &&
    typeof data.newIndexContent === 'string' &&
    data.newIndexContent.trim() &&
    !hasMarker(data.newIndexContent)
      ? data.newIndexContent
      : undefined;

  if (isPartial) {
    warnings.push(
      `知识库共 ${corpus.totalDocs} 篇，受篇幅限制本次只分析了 ${docs.length} 篇，因此不会重建 _index.md；其余文档可用 /wiki organize 整理。`,
    );
  }
  if (corpus.truncatedPaths.length > 0) {
    warnings.push(
      `以下文档过长，仅作参考、不会被修改：${corpus.truncatedPaths.join('、')}`,
    );
  }
  if (droppedForSafety > 0) {
    warnings.push(`已丢弃 ${droppedForSafety} 条涉及未完整读取文档或非法路径的修改建议。`);
  }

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
    docsTotal: corpus.totalDocs,
    warnings,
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
  // Validate everything before touching the disk, so a bad item cannot leave a half-applied run.
  // A file longer than the per-document limit was never shown to the model in full, so a
  // "full replacement" for it would drop its tail: refuse those.
  const wasSeenInFull = (relPath: string): boolean => {
    const full = wiki.resolveSafePath(relPath);
    if (!fs.existsSync(full)) return true;
    return fs.readFileSync(full, 'utf-8').length <= DREAM_DOC_CHAR_LIMIT;
  };
  const assertWritable = (relPath: string, newContent: string): string => {
    const safe = wiki.normalizeDocPath(relPath);
    if (newContent.includes(TRUNCATION_MARKER) || !wasSeenInFull(safe)) {
      throw new Error(`${safe} 过长，模型没有读到完整内容，已拒绝覆盖`);
    }
    return safe;
  };

  const plannedMerges = (payload.merges || [])
    .filter((m) => m && m.keepPath && m.mergedContent?.trim())
    .map((m) => {
      const keep = assertWritable(m.keepPath, m.mergedContent);
      const remove = (Array.isArray(m.mergePaths) ? m.mergePaths : [])
        .map((p) => wiki.normalizeDocPath(String(p)))
        .filter((p) => p.toLowerCase() !== '_index.md' && p !== keep);
      for (const p of remove) {
        if (!wasSeenInFull(p)) {
          throw new Error(`${p} 过长，模型没有读到完整内容，已拒绝合并删除`);
        }
      }
      return { keep, remove, content: m.mergedContent };
    });
  const plannedUpdates = (payload.updates || [])
    .filter((u) => u && u.path && u.updatedContent?.trim())
    .map((u) => ({ path: assertWritable(u.path, u.updatedContent), content: u.updatedContent }));
  const plannedIndex =
    typeof payload.newIndexContent === 'string' && payload.newIndexContent.trim()
      ? payload.newIndexContent
      : null;
  if (plannedIndex !== null) {
    // The preview only offers an index rebuilt from a full view of the wiki; hold a direct
    // call to /api/dream/apply to the same rules.
    assertWritable('_index.md', plannedIndex);
    if (collectWikiDocsForDream(wiki).skippedPaths.length > 0) {
      throw new Error('知识库超出单次整理的篇幅上限，模型无法看到全部文档，已拒绝重建 _index.md');
    }
  }

  // Safety net: commit any pending local edits before applying dream changes
  await wiki.git.commitAll('wiki: 做梦整理前自动快照');

  for (const merge of plannedMerges) {
    wiki.writeDocumentFile(merge.keep, merge.content);
    for (const delRel of merge.remove) {
      wiki.removeDocumentFile(delRel);
    }
  }
  for (const upd of plannedUpdates) {
    wiki.writeDocumentFile(upd.path, upd.content);
  }
  if (plannedIndex !== null) {
    wiki.writeDocumentFile('_index.md', plannedIndex);
  }

  const appliedMerges = plannedMerges.length;
  const appliedUpdates = plannedUpdates.length;
  const updatedIndex = plannedIndex !== null;

  const commitMsg = `wiki: dream 深度整理（合并 ${appliedMerges} 组，优化 ${appliedUpdates} 篇${updatedIndex ? '，更新索引' : ''}）`;
  const commitRes = await wiki.git.commitAll(commitMsg);
  const stats = wiki.getStats();

  saveConfig({
    dreamState: {
      wikiDir: wiki.wikiDir,
      lastDreamAt: new Date().toISOString(),
      // When nothing changed there is no new commit: anchor on the current HEAD instead
      lastDreamCommit: commitRes.hash || (await wiki.git.getHeadHash()),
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

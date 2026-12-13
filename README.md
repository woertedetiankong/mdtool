# MDTool · 本地 AI 技术活体 Wiki 工作台

面向同时使用 **Antigravity / Claude Code / Codex** 开发者的本地技术知识沉淀工具（借鉴 Anthropic `knowledge-wiki` 的 Analyzer + Organizer 双阶段知识治理规范）：

- **零第三方 API Key、零日志格式兼容坑**：跨三端 `/wiki` Skill 直接在当前最热上下文增量写入本地 Markdown；
- **演进不堆砌 + 防敏感泄露**：AI 先查 `_index.md` 地图优先合并旧词条，严禁写入密钥/Token，冲突显式标 `CONFLICT`，积累多了用 `/wiki organize` 自动去重归类与修复内链；
- **高颜值图表 + 白板微调**：原生渲染现代风 `svg` 架构图、美化版 `mermaid`（支持一键切手绘风），并集成按需懒加载 **Excalidraw 中文白板**（Mermaid 一键转可拖拽白板，保存为 `.excalidraw.svg` 无限次二次编辑）；
- **内置「做梦整理（Dream）」+ 温柔提醒**：侧边栏自动追踪距上次整理以来的变动次数，点击 **「做梦整理」** 支持 OpenAI 兼容 / Claude 兼容接口（先预览提案再勾选应用并自动提交 Git），也支持零 Key 一键复制 `/wiki organize`；
- **实时联动 + 一键交付**：文件监听 SSE 自动刷新（AI 写完网页秒同步）、右侧悬浮目录、反向链接、Git Diff 回滚、一键复制干净 MD、以及 **零重型依赖一键导出 `.docx`**（纯手写 SVG 矢量嵌入 + Mermaid/Excalidraw 3x 超清 PNG 嵌入）。

---

## 快速开始（发给朋友 1 分钟上手）

### 方式一：一键启动脚本（最省心）
- **Windows**：直接双击根目录的 **`启动知识库.bat`**（首次自动安装依赖、构建、初始化 `~/ai-wiki` 并同步三端 `/wiki` Skill，随后自动打开浏览器）。
- **macOS / Linux**：终端执行 `./start.sh`。

### 方式二：命令行手动运行

```bash
# 1. 安装依赖并构建
#    lockfile 记录的是官方源地址，npm 会自动换成你本机配置的源；
#    想临时走国内镜像可追加 --registry=https://registry.npmmirror.com
npm install --legacy-peer-deps
npm run build

# 2. 初始化本地知识库 (默认 ~/ai-wiki) 并一键安装跨三端 /wiki Skill
node dist/cli/index.js init
# 自定义路径：node dist/cli/index.js init --dir D:/my-tech-wiki

# 3. 启动本地 Web 知识库工作台（端口已启动时自动打开现有服务，不报错）
node dist/cli/index.js serve --open
```

### 参与开发

```bash
npm run dev        # 同时启动 API 服务（改动自动重载）与 Vite 前端开发服务器
npm test           # 单元测试（Frontmatter 解析、代码块定位、路径与并发保护、做梦整理安全逻辑）
npm run typecheck  # 前后端类型检查
```

---

## 日常怎么用？

1. **在 Antigravity / Claude Code / Codex 聊完技术细节或排查完 Bug 后**，直接输入：
   ```text
   /wiki 记住这个排查根因和架构图
   ```
   AI 会自动读 `_index.md` → 合并进对应主题词条 → 归档本地截图到 `assets/` → 自动 `git commit` → **已打开的网页自动刷新同步**。
2. **需要回忆历史经验时**（按需召回，绝不污染上下文）：
   ```text
   /wiki 查 Redis 分布式锁
   ```
3. **攒了 15~20 篇后定期大扫除**：
   ```text
   /wiki organize
   ```
   自动合并重复词条、重命名模糊文件名、归类子目录并修复全库 `[[slug]]` 双向内链。
4. **在本地工作台（`http://127.0.0.1:3456`）高效查阅与微调**：
   - `Ctrl + K` 毫秒级全文搜索，或直接点击文章顶部的 `#tag` 按标签筛选；
   - 侧边栏琥珀色 `⚠` 图标一键筛出所有包含待裁决 `CONFLICT` 的文章；
   - Mermaid 图点 **「白板编辑」** 一键转 Excalidraw 自由拖拽批注，存为 `.excalidraw.svg` 随时 **「白板继续编辑」**；
   - 点击 **「复制 MD」** 一键复制无 Frontmatter 的干净正文粘贴到飞书/钉钉，或点 **「导出 Word」** 生成图文并茂的 `.docx`。
5. **训练出了问题并修好后，记一条固定格式的「训练现象」**（只有写明 `现象` 才用这个格式，其他 `/wiki` 笔记照旧自由组织）：
   ```text
   /wiki 现象
   ```
   AI 会在 `topics/phenomena/` 下按固定五段写一条：现象、对比、名字、成因、改法，并打上 `phenomenon` 和 `症状/…` 标签，之后点标签就能按症状筛出来。
   在工作台侧边栏点 **「训练现象」** 打开图鉴页：每条显示笔记里的第一张图，可以按症状和是否修复筛选，单击在右侧预览，双击打开全文。
6. **把一组术语或一篇文章做成「动画图解」**（只有写明 `动画` 才做）：
   ```text
   /wiki 动画 https://example.com/some-article
   /wiki 动画 coyote time, hitstop, optimistic UI
   ```
   AI 会先读完原文，挑出承载论点的几个词，给每个词画一段循环动画：左边是没有它的样子，右边是有它的样子。动画存成笔记旁的一个 `assets/<笔记名>/explainer.html`，不联网、可以单独用浏览器打开；笔记里用 `![说明](../../assets/<笔记名>/explainer.html#词的id)` 嵌入，工作台会直接在正文里播放。
   动画文件里的脚本在沙箱里运行：不能访问工作台的接口和数据，也不能联网。

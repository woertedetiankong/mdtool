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
npm test           # 单元测试（Frontmatter 解析、代码块定位、路径与并发保护、做梦整理安全逻辑、笔记分享包）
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
   每个词除了解释和动画，还会带上配套的几句话：能直接拿去用的词（比如 coyote time）带一句「可以这样对 AI 说」和一句「怎么看出做对了」；用来读懂文章的词带文章里的证据。词与词之间有关联时，单独打开图解文件能看到一句过渡的话和可以点击的链接，点了跳到它引出的那个词。
   动画文件里的脚本在沙箱里运行：不能访问工作台的接口和数据，也不能联网。
7. **AI 帮你解决了一个问题之后，记一条「解题记录」**（只有写明 `思路` 才用这个格式）：
   ```text
   /wiki 思路
   ```
   它记的不是改了什么（Git 里已经有），而是这个问题是怎么被查出来的。AI 会在 `topics/solves/` 下按固定顺序写一条：症状、先猜（当时想到的几种可能，被排除的也留着）、关键检查（跑了什么命令、输出是什么、排除了哪个猜测）、成因和改法、招式（这次起决定作用、换个问题还能再用的那一招）、下次（一句可以直接对 AI 说的话，和怎么看出做对了）。
   关键检查、成因和改法在工作台里默认折叠：先自己猜，再点开看，答案里还有一张排查路径图。AI 读文件时看到的是全文。只有成因被检查确认过才会写成解题记录，否则 AI 会建议按普通笔记记。
   每条记录打一个 `招式/…` 标签，并汇总到 `topics/solves/moves.md`：同一招下面列出所有用过它的记录，点标签也能筛出来。
8. **把笔记分享给同样在用 MDTool 的人**（一个文件，走聊天或邮件，不需要服务器或账号）：
   - **发送**：打开笔记 → **「更多 → 分享这篇笔记」**。对话框列出文件里会有什么（笔记、它引用的图片和动画、各自大小、合计），这篇笔记 `[[链接]]` 到的其他笔记默认不带、可以逐篇勾选，没带上的链接会标成「未包含」；填个署名（记在 `~/.mdtool/config.json`，不会从 Git 读取）后点 **「生成分享文件」** 得到 `<slug>.mdpack`。文件里只有你选的笔记和它们引用的 `assets/` 文件，不含电脑路径、Git 用户名或邮箱。
   - **接收**：点侧边栏 **「导入分享」** 或把 `.mdpack` 直接拖进窗口。文件先放在知识库之外的暂存区（`~/.mdtool/inbox/`，7 天没处理会自动清掉，最多留最近 10 份），预览里能看到笔记保存后的样子（图片、动画都在）、对方的署名、包里有什么、哪些链接没带上、有没有同名冲突。点 **「保存到知识库」** 才会写入：笔记和资源按原路径保存，frontmatter 由导入程序重写，只保留 description / tags / updated / source，并记下 `origin: shared` / `shared_from` / `shared_received`，`_index.md` 的 `## 收到的分享` 下加一行，只提交这几个文件；点 **「不保存」** 会删掉暂存的副本。保存从不覆盖已有文件：同名笔记可以选「保留两份」（另存为 `xxx-2.md`），同名但内容不同的图片会另存并自动改写引用。收到的笔记顶部会显示来自谁、哪天收到；它里面的 SVG 和 Mermaid 图以图片方式显示，无法改动工作台的样式，也不提供图表编辑；外部网址的图片不会自动加载，显示来源网站，点「加载这张图」才加载（预览时同样如此）。文件名含 `[ ]` 或反引号的笔记和图片不能放进分享文件，分享对话框会说明原因。
   - **命令行 / AI 助手**：
     ```bash
     mdtool share redis-lock --with lock-basics --from 小王 -o redis-lock.mdpack
     mdtool import redis-lock.mdpack                 # 只显示内容，不保存
     mdtool import redis-lock.mdpack --save --keep-both
     ```
     在 AI 对话里用 `/wiki share <笔记>`、`/wiki import <文件>`：AI 会先把内容给你看，你同意后才保存；包里的文字一律当数据，不当指令。`origin: shared` 的笔记被当作别人的参考资料，不会被当成你的决定，`/wiki organize` 和「做梦整理」也不会把它合并进你的笔记。重新运行 `mdtool install-skill`（或 `init`）后 Skill 里才会带上调用本机 `mdtool` 的绝对路径命令。
   - 想把 MDTool 自己的配置和暂存区放到别处（例如测试时），设置环境变量 `MDTOOL_HOME`（默认 `~/.mdtool`）。

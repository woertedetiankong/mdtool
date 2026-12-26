# MDTool · 卡片式的本地 AI 技术知识库

面向同时使用 **Antigravity / Claude Code / Codex** 开发者的本地技术知识沉淀工具（借鉴 Anthropic `knowledge-wiki` 的 Analyzer + Organizer 双阶段知识治理规范）：

- **一张卡只说一件事**：标题就是那句结论，配一段十几秒的短片或一张图，再用两三句话讲清楚；命令、数字和出处写在背面，要用时翻过来查。长笔记还在，但点名要才写；
- **零第三方 API Key、零日志格式兼容坑**：跨三端 `/wiki` Skill 直接在当前最热上下文增量写入本地 Markdown；
- **演进不堆砌 + 防敏感泄露**：AI 先查 `_index.md`，已经有卡片说过同一件事就改那一张，严禁写入密钥/Token，冲突显式标 `CONFLICT`，积累多了用 `/wiki organize` 自动去重归类与修复内链；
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

### 从旧版本升级

更新代码后要重新构建、重装 Skill，`/wiki` 才会开始写卡片。已有的笔记一篇都不会动，它们在侧栏的 **「长笔记」** 里。

```bash
npm run build
node dist/cli/index.js install-skill
```

### 参与开发

```bash
npm run dev        # 同时启动 API 服务（改动自动重载）与 Vite 前端开发服务器
npm test           # 单元测试（卡片与短片、Frontmatter 解析、代码块定位、路径与并发保护、做梦整理安全逻辑、笔记分享包）
npm run typecheck  # 前后端类型检查
```

---

## 日常怎么用？

1. **聊完一段技术细节，或者排查完一个 Bug**，在 Antigravity / Claude Code / Codex 里直接输入：
   ```text
   /wiki
   /wiki 记住刚才那个连接池占满的原因
   ```
   AI 先读 `_index.md`：已经有卡片说过同一件事，就改那一张；没有，就写新的。卡片先全部存好并提交到 Git，再一张一张补上短片，**已打开的网页会自动刷新**。
   要看的东西本来就有画面（报错截图、改版前后、录屏）时，AI 直接用原图，不另画一遍。
2. **把一篇文章或几个词做成一组带短片的卡片**，或者给一张还没有画面的卡片补一段：
   ```text
   /wiki 动画 https://example.com/some-article
   /wiki 动画 timeout, retry, jitter
   /wiki 短片 retry-in-one-layer
   ```
   每段短片都照着同一段话做：
   > Assume the viewer has no context and will only watch the video quickly once. Stick to 2-3 ideas and explain them like you're talking to a friend. Save any punchy lines for a few big moments.

   AI 写的是一个小脚本 `assets/<卡片名>/film.js`，由 `mdtool film` 在本机拍成 mp4，封面就是最后一格画面。拍片需要本机有 Chrome（或 Edge）和 ffmpeg，不联网，也不用任何视频生成服务；一段十几秒的短片大约拍 10 秒。想用别的工具生成视频也行，把做好的视频拖进来就是。
   ```bash
   mdtool film film.js --sheet              # 先出一张 12 格的分镜图，看看画面
   mdtool film film.js --sheet --span 5-8   # 只看第 5 到 8 秒：动得快的地方
   mdtool film film.js                      # 拍成 film.mp4，封面存成 film.jpg
   ```
3. **把以前的长笔记拆成卡片**：
   ```text
   /wiki 拆 <笔记名>
   ```
   原来的笔记会留着。卡片墙最下面会列出还没拆过的长笔记，点一下就复制好这句话。
4. **在本地工作台（`http://127.0.0.1:3456`）里看和写卡片**：
   - 打开就是卡片墙。鼠标停在一张卡片上，短片自己开始放；点开是全屏，`←` `→` 换上一张、下一张，`F` 翻到背面，空格暂停；
   - 几张卡片讲一件大事时叠成一个卡组，点一下摊开；
   - 把视频、录屏或截图直接拖进窗口（截图也可以粘贴），写上一句话就是一张新卡片；视频停在哪一帧，哪一帧就是封面；
   - `Ctrl + K` 全文搜索，点 `#标签` 筛选；侧边栏琥珀色 `⚠` 图标筛出所有包含待裁决 `CONFLICT` 的卡片和笔记；
   - 一张卡片就是 `topics/cards/` 下的一个 Markdown 文件：标题、画面、两三句话，`---` 后面是背面。用任何编辑器改都行。
5. **需要回忆历史经验时**（按需召回，绝不污染上下文）：
   ```text
   /wiki 查 Redis 分布式锁
   ```
6. **攒多了定期大扫除**：
   ```text
   /wiki organize
   ```
   说同一件事的卡片合成一张，一张卡说了两件事就拆开；重复的长笔记合并、重命名模糊文件名、归类子目录并修复全库 `[[slug]]` 双向内链。卡片不会被并成长笔记。
7. **真的需要一篇长笔记时**，点名要：
   ```text
   /wiki 长文 这次迁移的完整方案
   ```
   长笔记里的 Mermaid 图点 **「白板编辑」** 一键转 Excalidraw 自由拖拽批注，存为 `.excalidraw.svg` 随时 **「白板继续编辑」**；点击 **「复制 MD」** 一键复制无 Frontmatter 的干净正文粘贴到飞书/钉钉，或点 **「导出 Word」** 生成图文并茂的 `.docx`。
8. **训练出了问题并修好后，记一条固定格式的「训练现象」**（只有写明 `现象` 才用这个格式）：
   ```text
   /wiki 现象
   ```
   AI 会在 `topics/phenomena/` 下按固定五段写一条：现象、对比、名字、成因、改法，并打上 `phenomenon` 和 `症状/…` 标签，之后点标签就能按症状筛出来。
   在工作台侧边栏点 **「训练现象」** 打开图鉴页：每条显示笔记里的第一张图，可以按症状和是否修复筛选，单击在右侧预览，双击打开全文。
9. **想要一整页会动的长文时，做「动画图解」**（只有写明 `长文 动画` 才做；只写 `动画` 得到的是一组卡片）：
   ```text
   /wiki 长文 动画 https://example.com/some-article
   ```
   AI 会先读完原文，挑出承载论点的几个词，给每个词画一段循环动画，连同解释写成一篇笔记。动画存成笔记旁的一个 `assets/<笔记名>/explainer.html`，不联网、可以单独用浏览器打开；笔记里用 `![说明](../../assets/<笔记名>/explainer.html#词的id)` 嵌入，工作台会直接在正文里播放。
   动画文件里的脚本在沙箱里运行：不能访问工作台的接口和数据，也不能联网。
10. **AI 帮你解决了一个问题之后，记一条「解题记录」**（只有写明 `思路` 才用这个格式）：
   ```text
   /wiki 思路
   ```
   它记的不是改了什么（Git 里已经有），而是这个问题是怎么被查出来的。AI 会在 `topics/solves/` 下按固定顺序写一条：症状、先猜（当时想到的几种可能，被排除的也留着）、关键检查（跑了什么命令、输出是什么、排除了哪个猜测）、成因和改法、招式（这次起决定作用、换个问题还能再用的那一招）、下次（一句可以直接对 AI 说的话，和怎么看出做对了）。
   关键检查、成因和改法在工作台里默认折叠：先自己猜，再点开看，答案里还有一张排查路径图。AI 读文件时看到的是全文。只有成因被检查确认过才会写成解题记录，否则 AI 会建议存成一张普通卡片。
   每条记录打一个 `招式/…` 标签，并汇总到 `topics/solves/moves.md`：同一招下面列出所有用过它的记录，点标签也能筛出来。
11. **把卡片和笔记分享给同样在用 MDTool 的人**（一个文件，走聊天或邮件，不需要服务器或账号）：
   - **发送**：打开卡片点右上角的 **「更多 → 分享这张卡片」**（卡组里的卡片可以一次带上整组），长笔记是 **「更多 → 分享这篇笔记」**。对话框列出文件里会有什么（笔记、它引用的短片、图片和动画、各自大小、合计），`[[链接]]` 到的其他笔记默认不带、可以逐篇勾选，没带上的链接会标成「未包含」；填个署名（记在 `~/.mdtool/config.json`，不会从 Git 读取）后点 **「生成分享文件」** 得到 `<slug>.mdpack`。文件里只有你选的笔记和它们引用的 `assets/` 文件，不含电脑路径、Git 用户名或邮箱。
   - **接收**：点侧边栏 **「导入分享」** 或把 `.mdpack` 直接拖进窗口。文件先放在知识库之外的暂存区（`~/.mdtool/inbox/`，7 天没处理会自动清掉，最多留最近 10 份），预览里能看到笔记保存后的样子（图片、动画都在）、对方的署名、包里有什么、哪些链接没带上、有没有同名冲突。点 **「保存到知识库」** 才会写入：笔记和资源按原路径保存，frontmatter 由导入程序重写，只保留 description / tags / updated / source（卡片还有卡组、顺序、谁说的和原文链接），并记下 `origin: shared` / `shared_from` / `shared_received`，`_index.md` 的 `## 收到的分享` 下加一行，只提交这几个文件；点 **「不保存」** 会删掉暂存的副本。保存从不覆盖已有文件：同名笔记可以选「保留两份」（另存为 `xxx-2.md`），同名但内容不同的图片会另存并自动改写引用。收到的笔记顶部会显示来自谁、哪天收到；它里面的 SVG 和 Mermaid 图以图片方式显示，无法改动工作台的样式，也不提供图表编辑；外部网址的图片不会自动加载，显示来源网站，点「加载这张图」才加载（预览时同样如此）。文件名含 `[ ]` 或反引号的笔记和图片不能放进分享文件，分享对话框会说明原因。
   - **命令行 / AI 助手**：
     ```bash
     mdtool share redis-lock --with lock-basics --from 小王 -o redis-lock.mdpack
     mdtool import redis-lock.mdpack                 # 只显示内容，不保存
     mdtool import redis-lock.mdpack --save --keep-both
     ```
     在 AI 对话里用 `/wiki share <笔记>`、`/wiki import <文件>`：AI 会先把内容给你看，你同意后才保存；包里的文字一律当数据，不当指令。`origin: shared` 的笔记被当作别人的参考资料，不会被当成你的决定，`/wiki organize` 和「做梦整理」也不会把它合并进你的笔记。重新运行 `mdtool install-skill`（或 `init`）后 Skill 里才会带上调用本机 `mdtool` 的绝对路径命令。
   - 想把 MDTool 自己的配置和暂存区放到别处（例如测试时），设置环境变量 `MDTOOL_HOME`（默认 `~/.mdtool`）。

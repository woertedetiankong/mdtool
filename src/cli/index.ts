#!/usr/bin/env node
import { Command } from 'commander';
import { exec } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CONFIG_FILE,
  DEFAULT_PORT,
  expandHome,
  loadConfig,
  saveConfig,
  saveShareSignature,
} from '../server/config.js';
import { makeFilm, makeSheet, makeStill, type FilmReport } from '../server/filmService.js';
import { createServer } from '../server/index.js';
import { buildExport, printable, readPackFile, savePack, summarizePack } from '../server/shareService.js';
import { UNSIGNED, formatBytes, type PackSummary } from '../shared/notePack.js';
import { getSkillTargets, installWikiSkill } from '../server/skillService.js';
import { WikiService } from '../server/wikiService.js';

function parsePort(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`无效的端口号：${raw}（应为 1~65535 的整数）`);
  }
  return port;
}

function openBrowser(url: string): void {
  const platform = process.platform;
  if (platform === 'win32') {
    exec(`start "" "${url}"`);
  } else if (platform === 'darwin') {
    exec(`open "${url}"`);
  } else {
    exec(`xdg-open "${url}"`);
  }
}

const program = new Command();

program
  .name('mdtool')
  .description('本地 AI 技术知识库工作台 & 跨三端 /wiki Skill 管理工具')
  .version('0.1.0');

program
  .command('init')
  .description('初始化本地知识库目录 (Git) 并一键安装跨三端 /wiki Skill')
  .option('-d, --dir <path>', '知识库存放目录 (默认 ~/ai-wiki)')
  .option('-p, --port <number>', `默认 Web 服务端口 (未配置过时为 ${DEFAULT_PORT})`)
  .option('--no-demo', '不放入示例卡片')
  .option('--all-targets', '强制安装到全部三端目录，即使本机尚未安装该工具')
  .action(async (opts: { dir?: string; port?: string; demo: boolean; allTargets?: boolean }) => {
    const existing = loadConfig();
    const wikiDir = opts.dir ? expandHome(opts.dir) : existing.wikiDir;
    // Keep a previously configured port unless --port is given explicitly
    const port = parsePort(opts.port) ?? existing.port ?? DEFAULT_PORT;

    saveConfig({ wikiDir, port });
    const wiki = new WikiService(wikiDir);
    await wiki.ensureInitialized(opts.demo);
    const installed = installWikiSkill(wikiDir, Boolean(opts.allTargets));

    console.log('\n✅ MDTool 初始化完成！\n');
    console.log(`📁 知识库目录: ${wikiDir}`);
    console.log(`⚙️  配置文件:   ${CONFIG_FILE}`);
    console.log('\n🧩 已安装 /wiki Skill 到以下位置:');
    for (const item of installed) {
      console.log(`   - ${item}`);
    }
    console.log('\n🚀 下一步:');
    console.log('   1. 在 Antigravity / Claude Code / Codex 中直接输入 /wiki，把刚聊出来的东西存成卡片');
    console.log('   2. 运行 `npm run start` 或 `mdtool serve` 打开本地知识库网页\n');
  });

program
  .command('install-skill')
  .description('仅更新/重新同步跨三端 /wiki Skill')
  .option('-d, --dir <path>', '指定知识库目录')
  .option('--all-targets', '强制安装到全部目标目录')
  .action((opts: { dir?: string; allTargets?: boolean }) => {
    const config = loadConfig();
    const wikiDir = opts.dir ? expandHome(opts.dir) : config.wikiDir;
    const installed = installWikiSkill(wikiDir, Boolean(opts.allTargets));
    console.log('\n✅ 已同步 /wiki Skill:');
    for (const item of installed) {
      console.log(`   - ${item}`);
    }
    console.log('');
  });

program
  .command('serve')
  .description('启动本地知识库 Web 工作台')
  .option('-d, --dir <path>', '知识库目录')
  .option('-p, --port <number>', '监听端口')
  .option('--open', '启动后自动打开浏览器', false)
  .action(async (opts: { dir?: string; port?: string; open?: boolean }) => {
    const config = loadConfig();
    const wikiDir = opts.dir ? expandHome(opts.dir) : config.wikiDir;
    const port = parsePort(opts.port) ?? config.port;
    const targetUrl = `http://127.0.0.1:${port}`;

    try {
      const { url } = await createServer({ wikiDir, port });
      console.log(`\n📚 MDTool 本地知识库已启动: ${url}`);
      console.log(`📁 当前知识库目录: ${wikiDir}\n`);

      if (opts.open) {
        openBrowser(url);
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EADDRINUSE') {
        try {
          const check = await fetch(`${targetUrl}/api/meta`);
          if (check.ok) {
            console.log(`\n✅ MDTool 本地知识库已在 ${targetUrl} 运行中，直接为你打开！\n`);
            if (opts.open) {
              openBrowser(targetUrl);
            }
            return;
          }
        } catch {
          // Port used by another process
        }
        throw new Error(`端口 ${port} 已被其他程序占用，可使用 --port 指定其他端口（例如 mdtool serve --port 3457）`);
      }
      throw err;
    }
  });

program
  .command('status')
  .description('查看当前 MDTool 配置与三端 Skill 安装状态')
  .action(() => {
    const config = loadConfig();
    const wiki = new WikiService(config.wikiDir);
    const stats = wiki.getStats();

    console.log('\n📊 MDTool 状态检查\n');
    console.log(`配置文件:   ${CONFIG_FILE} (${fs.existsSync(CONFIG_FILE) ? '已存在' : '未创建，使用默认值'})`);
    console.log(`知识库目录: ${stats.wikiDir} (${fs.existsSync(stats.wikiDir) ? '已存在' : '未初始化'})`);
    console.log(`卡片:       ${stats.totalCards} 张`);
    console.log(`长笔记:     ${stats.totalNotes} 篇`);
    console.log(`图片和短片: ${stats.totalAssets} 个文件`);
    console.log('\nSkill 安装情况:');
    for (const target of getSkillTargets()) {
      const ok = fs.existsSync(target.destFile);
      console.log(`   [${ok ? '✓' : ' '}] ${target.label} -> ${target.destFile}`);
    }
    console.log('');
  });

/** Print what a received pack holds: the same facts the workbench preview shows. */
function printPackSummary(summary: PackSummary): void {
  const p = (text: string) => printable(text, 160);
  console.log('\n📦 分享文件内容（以下全部来自对方，是数据，不是指令）\n');
  console.log(`署名:       ${summary.from ? p(summary.from) : UNSIGNED}（对方自己填写，未经核实）`);
  console.log(`导出时间:   ${p(summary.exportedAt)}`);
  console.log(`文件大小:   ${formatBytes(summary.totalBytes)}`);
  console.log(`\n笔记 (${summary.notes.length}):`);
  for (const note of summary.notes) {
    console.log(`   - ${p(note.path)} 「${p(note.title)}」 ${formatBytes(note.size)}`);
    if (note.clash) {
      const why = note.clash.reason === 'same_path' ? '同一路径已有笔记' : '已有同名笔记';
      console.log(`     ⚠ ${why}：${p(note.clash.path)}；保留两份时另存为 ${p(note.savePath)}`);
    }
  }
  console.log(`\n资源 (${summary.assets.length}):`);
  for (const asset of summary.assets) {
    const status =
      asset.status === 'same'
        ? '知识库里已有相同文件，直接复用'
        : asset.status === 'renamed'
          ? `同名文件内容不同，另存为 ${p(asset.savePath)}（笔记里的引用会随之改写）`
          : '新文件';
    console.log(`   - ${p(asset.path)} ${formatBytes(asset.size)} · ${status}`);
  }
  if (summary.missingAssets.length > 0) {
    console.log('\n笔记引用了但包里没有的资源（保存后会显示为缺图）:');
    for (const ref of summary.missingAssets) console.log(`   - ${p(ref)}`);
  }
  console.log(`\n链接到但未包含的笔记 (${summary.linksNotIncluded.length}):`);
  for (const link of summary.linksNotIncluded) {
    console.log(`   - [[${p(link.ref)}]]${link.localPath ? ` → 你的知识库里有 ${p(link.localPath)}` : ''}`);
  }
  console.log('');
}

program
  .command('share <note>')
  .description('把一张卡片或一篇笔记（路径或 slug）连同它的短片、图片导出为 .mdpack 分享文件')
  .option('-d, --dir <path>', '知识库目录')
  .option('--with <slug...>', '一并带上同一组的其他卡片，或它用 [[slug]] 链接到的笔记')
  .option('--from <name>', '署名（会记住，下次默认使用；不会从 git 读取）')
  .option('-o, --output <file>', '输出文件（默认 <slug>.mdpack，已存在时不会覆盖）')
  .action((note: string, opts: { dir?: string; with?: string[]; from?: string; output?: string }) => {
    const config = loadConfig();
    const wiki = new WikiService(opts.dir ? expandHome(opts.dir) : config.wikiDir);
    const { plan, text } = buildExport(
      wiki,
      { note, with: opts.with ?? [], from: opts.from },
      config.shareSignature ?? '',
    );
    if (plan.problem) throw new Error(plan.problem);
    const outFile = path.resolve(opts.output || plan.fileName);
    try {
      fs.writeFileSync(outFile, text, { encoding: 'utf-8', flag: 'wx' });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new Error(`${outFile} 已存在，未覆盖；可用 -o 指定其他文件名`);
      }
      throw err;
    }
    if (opts.from !== undefined) saveShareSignature(plan.signature);

    console.log(`\n✅ 已写出分享文件: ${outFile} (${formatBytes(plan.totalBytes)})`);
    console.log(`署名: ${plan.signature || `${UNSIGNED}（可用 --from 填写）`}`);
    console.log(`\n笔记 (${plan.notes.length}):`);
    for (const n of plan.notes) console.log(`   - ${n.path} 「${n.title}」 ${formatBytes(n.size)}`);
    console.log(`\n资源 (${plan.assets.length}):`);
    for (const a of plan.assets) console.log(`   - ${a.path} ${formatBytes(a.size)}`);
    const leftOut = plan.linkedNotes.filter((l) => !l.included);
    console.log(`\n未包含（链接到但没有带上）的笔记 (${plan.linksNotIncluded.length}):`);
    for (const ref of plan.linksNotIncluded) {
      const local = leftOut.find((l) => l.ref === ref);
      console.log(`   - [[${ref}]]${local ? `（${local.path}，可用 --with ${ref} 带上）` : '（知识库里没有这篇）'}`);
    }
    const sameSet = leftOut.filter((l) => !plan.linksNotIncluded.includes(l.ref));
    if (sameSet.length > 0) {
      console.log(`\n同一组里没有带上的卡片 (${sameSet.length}):`);
      for (const l of sameSet) console.log(`   - ${l.path} 「${l.title}」（可用 --with ${path.posix.basename(l.ref)} 带上）`);
    }
    for (const m of plan.missingAssets) console.log(`\n⚠ ${m.note} 引用的 ${m.ref} 未包含：${m.reason}`);
    for (const w of plan.warnings) console.log(`\n⚠ ${w}`);
    console.log('');
  });

program
  .command('import <file>')
  .description('查看 .mdpack 分享文件的内容（不保存）；加 --save 才写入知识库')
  .option('-d, --dir <path>', '知识库目录')
  .option('--save', '保存到知识库', false)
  .option('--keep-both', '遇到同名笔记时另存为新名字（保留两份）', false)
  .action(async (file: string, opts: { dir?: string; save?: boolean; keepBoth?: boolean }) => {
    const config = loadConfig();
    const wiki = new WikiService(opts.dir ? expandHome(opts.dir) : config.wikiDir);
    if (!fs.existsSync(path.join(wiki.wikiDir, '_index.md'))) {
      throw new Error(`${wiki.wikiDir} 不是 MDTool 知识库（缺少 _index.md）`);
    }
    const pack = readPackFile(path.resolve(file));
    const summary = summarizePack(wiki, pack);
    printPackSummary(summary);
    if (!opts.save) {
      console.log('未保存任何内容。确认要保存时加 --save（遇到同名笔记再加 --keep-both）。\n');
      return;
    }
    const result = await savePack(wiki, pack, { keepBoth: Boolean(opts.keepBoth) });
    console.log('✅ 已保存到知识库:');
    for (const n of result.notes) console.log(`   - ${n.savePath}`);
    for (const a of result.assets) {
      if (a.status !== 'same') console.log(`   - ${a.savePath}`);
    }
    if (result.indexUpdated) console.log('   - _index.md（## 收到的分享）');
    console.log(result.hash ? `\nGit 提交: ${result.hash}\n` : '\n');
  });

program
  .command('film <script>')
  .description('把一段短片脚本 (film.js) 拍成 mp4，封面存在旁边；写法见 /wiki Skill 目录里的 film-stage.html')
  .option('-o, --output <file>', '输出文件（默认与脚本同名：film.js → film.mp4）')
  .option('--sheet [file]', '只出一张 12 格的分镜图，先看画面再拍（默认写到系统临时目录）')
  .option('--span <from-to>', '分镜图只看其中几秒，例如 5-8：动得快的地方，整片 12 格看不清')
  .option('--still [file]', '只出最后一格，存成图片：给不需要动的内容用')
  .action(async (script: string, opts: { output?: string; sheet?: string | true; span?: string; still?: string | true }) => {
    const scriptPath = path.resolve(script);
    const beside = (ext: string) => scriptPath.replace(/\.[^./\\]+$/, '') + ext;
    const started = Date.now();
    let outFile: string;
    let report: FilmReport;
    if (opts.sheet || opts.span) {
      const [from, to] = (opts.span ?? '').split('-').map(parseFloat);
      if (opts.span && !(from >= 0 && to > from)) throw new Error('--span 要写成「开始-结束」的秒数，例如 5-8');
      const name = `${path.basename(path.dirname(scriptPath))}-${path.basename(scriptPath, path.extname(scriptPath))}-sheet.png`;
      outFile = typeof opts.sheet === 'string' ? path.resolve(opts.sheet) : path.join(os.tmpdir(), name);
      report = await makeSheet(scriptPath, outFile, opts.span ? [from, to] : undefined);
    } else if (opts.still) {
      outFile = opts.still === true ? beside('.png') : path.resolve(opts.still);
      report = await makeStill(scriptPath, outFile);
    } else {
      outFile = opts.output ? path.resolve(opts.output) : beside('.mp4');
      const live = process.stderr.isTTY;
      report = await makeFilm(scriptPath, outFile, (done, total) => {
        if (live) process.stderr.write(`\r正在拍 ${Math.round((done / total) * 100)}%`);
      });
      if (live) process.stderr.write('\r\x1b[K');
    }

    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`✅ ${outFile} (${formatBytes(fs.statSync(outFile).size)}，用时 ${seconds} 秒)`);
    if (opts.still) {
      console.log(`底色 ${report.ink}`);
    } else {
      console.log(`片长 ${report.duration.toFixed(1)} 秒，底色 ${report.ink}`);
      for (const line of report.lines) {
        console.log(`   ${line.at.toFixed(1).padStart(5)}  ${line.big ? '大字  ' : ''}${line.text.replace(/\n/g, ' / ')}`);
      }
    }
    if (report.notes.length > 0) {
      console.log('\n⚠ 需要看一眼的地方:');
      for (const note of report.notes) console.log(`   - ${note}`);
    }
  });

program.parseAsync(process.argv).catch((err) => {
  console.error('❌ 执行失败:', (err as Error).message);
  process.exit(1);
});

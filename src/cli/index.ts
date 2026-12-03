#!/usr/bin/env node
import { Command } from 'commander';
import { exec } from 'node:child_process';
import fs from 'node:fs';
import {
  CONFIG_FILE,
  DEFAULT_PORT,
  expandHome,
  loadConfig,
  saveConfig,
} from '../server/config.js';
import { createServer } from '../server/index.js';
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
  .option('--no-demo', '不创建示例引导文章')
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
    console.log('   1. 在 Antigravity / Claude Code / Codex 中直接输入 /wiki 沉淀技术笔记');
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
    console.log(`文章数量:   ${stats.totalDocs} 篇`);
    console.log(`图片资源:   ${stats.totalAssets} 个`);
    console.log('\nSkill 安装情况:');
    for (const target of getSkillTargets()) {
      const ok = fs.existsSync(target.destFile);
      console.log(`   [${ok ? '✓' : ' '}] ${target.label} -> ${target.destFile}`);
    }
    console.log('');
  });

program.parseAsync(process.argv).catch((err) => {
  console.error('❌ 执行失败:', (err as Error).message);
  process.exit(1);
});

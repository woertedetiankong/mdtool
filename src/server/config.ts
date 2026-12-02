import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface MdtoolConfig {
  wikiDir: string;
  port: number;
}

export const CONFIG_DIR = path.join(os.homedir(), '.mdtool');
export const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
export const DEFAULT_WIKI_DIR = path.join(os.homedir(), 'ai-wiki');
export const DEFAULT_PORT = 3456;

export function expandHome(inputPath: string): string {
  if (inputPath === '~') {
    return os.homedir();
  }
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return path.resolve(inputPath);
}

export function loadConfig(): MdtoolConfig {
  let fileConfig: Partial<MdtoolConfig> = {};
  if (fs.existsSync(CONFIG_FILE)) {
    try {
      const raw = fs.readFileSync(CONFIG_FILE, 'utf-8');
      fileConfig = JSON.parse(raw) as Partial<MdtoolConfig>;
    } catch {
      fileConfig = {};
    }
  }

  const envDir = process.env.MDTOOL_WIKI_DIR;
  const envPort = process.env.MDTOOL_PORT ? Number(process.env.MDTOOL_PORT) : undefined;

  const wikiDir = expandHome(envDir || fileConfig.wikiDir || DEFAULT_WIKI_DIR);
  const port = Number.isFinite(envPort) && envPort! > 0
    ? envPort!
    : Number.isFinite(fileConfig.port) && fileConfig.port! > 0
      ? fileConfig.port!
      : DEFAULT_PORT;

  return { wikiDir, port };
}

export function saveConfig(config: MdtoolConfig): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(
    CONFIG_FILE,
    JSON.stringify(
      {
        wikiDir: expandHome(config.wikiDir),
        port: config.port,
      },
      null,
      2,
    ) + '\n',
    'utf-8',
  );
}

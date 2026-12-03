import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type DreamProviderType = 'openai' | 'anthropic';

export interface DreamApiConfig {
  provider: DreamProviderType;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface DreamMetaState {
  /** Wiki directory this state belongs to; state recorded for another wiki is ignored. */
  wikiDir?: string;
  lastDreamAt?: string;
  lastDreamCommit?: string;
  lastDreamDocCount?: number;
}

export interface MdtoolConfig {
  wikiDir: string;
  port: number;
  dreamApi?: DreamApiConfig;
  dreamState?: DreamMetaState;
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

  return {
    wikiDir,
    port,
    dreamApi: fileConfig.dreamApi,
    dreamState: fileConfig.dreamState,
  };
}

export function saveConfig(patch: Partial<MdtoolConfig>): MdtoolConfig {
  const current = loadConfig();
  const next: MdtoolConfig = {
    ...current,
    ...patch,
    wikiDir: expandHome(patch.wikiDir || current.wikiDir),
    port: patch.port ?? current.port,
  };

  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  // The config can hold an API key: keep it readable by the owner only.
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2) + '\n', {
    encoding: 'utf-8',
    mode: 0o600,
  });
  try {
    fs.chmodSync(CONFIG_FILE, 0o600);
  } catch {
    // Best effort (no POSIX permissions on some filesystems)
  }
  return next;
}

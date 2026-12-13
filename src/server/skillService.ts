import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface SkillTarget {
  label: string;
  destFile: string;
  alwaysInstall: boolean;
  detectDir: string;
}

export function findSkillTemplatePath(): string {
  const candidates = [
    path.resolve(__dirname, '../../skills/wiki/SKILL.md'),
    path.resolve(__dirname, '../../../skills/wiki/SKILL.md'),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error(`Cannot locate skills/wiki/SKILL.md. Checked:\n${candidates.join('\n')}`);
  }
  return found;
}

/**
 * An absolute command that runs this copy of the `mdtool` CLI from any folder and any agent's
 * shell (no reliance on PATH): this Node binary plus the built CLI, or tsx plus the source when
 * the project has not been built.
 */
export function resolveCliCommand(): string {
  const root = path.resolve(path.dirname(findSkillTemplatePath()), '..', '..');
  const quote = (p: string) => `"${p}"`;
  const built = path.join(root, 'dist', 'cli', 'index.js');
  if (fs.existsSync(built)) return `${quote(process.execPath)} ${quote(built)}`;
  const tsx = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  return `${quote(process.execPath)} ${quote(tsx)} ${quote(path.join(root, 'src', 'cli', 'index.ts'))}`;
}

export function getSkillTargets(): SkillTarget[] {
  const home = os.homedir();
  return [
    {
      label: '通用 Agents 标准 (Antigravity / Codex 等)',
      destFile: path.join(home, '.agents', 'skills', 'wiki', 'SKILL.md'),
      alwaysInstall: true,
      detectDir: path.join(home, '.agents'),
    },
    {
      label: 'Claude Code',
      destFile: path.join(home, '.claude', 'skills', 'wiki', 'SKILL.md'),
      alwaysInstall: true,
      detectDir: path.join(home, '.claude'),
    },
    {
      label: 'Codex 专属目录',
      destFile: path.join(home, '.codex', 'skills', 'wiki', 'SKILL.md'),
      alwaysInstall: false,
      detectDir: path.join(home, '.codex'),
    },
    {
      label: 'Antigravity 专属目录',
      destFile: path.join(home, '.gemini', 'antigravity', 'skills', 'wiki', 'SKILL.md'),
      alwaysInstall: false,
      detectDir: path.join(home, '.gemini', 'antigravity'),
    },
  ];
}

/**
 * Install the skill into each agent's skills folder: SKILL.md with its placeholders filled in
 * ({{WIKI_DIR}}, {{SKILL_DIR}} = the folder it lands in, {{MDTOOL_CLI}} = an absolute command
 * for the CLI), plus the files that sit beside it in skills/wiki/ (such as the explainer
 * template), copied as they are.
 */
export function installWikiSkill(
  wikiDir: string,
  installAll = false,
  targets: SkillTarget[] = getSkillTargets(),
  cliCommand: string = resolveCliCommand(),
): string[] {
  const templatePath = findSkillTemplatePath();
  const sourceDir = path.dirname(templatePath);
  const rawTemplate = fs.readFileSync(templatePath, 'utf-8');
  const companions = fs
    .readdirSync(sourceDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== 'SKILL.md' && !entry.name.startsWith('.'))
    .map((entry) => entry.name);

  const installed: string[] = [];
  for (const target of targets) {
    if (target.alwaysInstall || installAll || fs.existsSync(target.detectDir)) {
      const destDir = path.dirname(target.destFile);
      const rendered = rawTemplate
        .replaceAll('{{WIKI_DIR}}', wikiDir.replace(/\\/g, '/'))
        .replaceAll('{{SKILL_DIR}}', destDir.replace(/\\/g, '/'))
        .replaceAll('{{MDTOOL_CLI}}', cliCommand);
      fs.mkdirSync(destDir, { recursive: true });
      fs.writeFileSync(target.destFile, rendered, 'utf-8');
      for (const name of companions) fs.copyFileSync(path.join(sourceDir, name), path.join(destDir, name));
      installed.push(`${target.label}: ${target.destFile}`);
    }
  }
  return installed;
}

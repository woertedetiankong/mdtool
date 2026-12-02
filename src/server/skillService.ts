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

export function installWikiSkill(wikiDir: string, installAll = false): string[] {
  const templatePath = findSkillTemplatePath();
  const rawTemplate = fs.readFileSync(templatePath, 'utf-8');
  const rendered = rawTemplate.replaceAll('{{WIKI_DIR}}', wikiDir.replace(/\\/g, '/'));

  const installed: string[] = [];
  for (const target of getSkillTargets()) {
    if (target.alwaysInstall || installAll || fs.existsSync(target.detectDir)) {
      fs.mkdirSync(path.dirname(target.destFile), { recursive: true });
      fs.writeFileSync(target.destFile, rendered, 'utf-8');
      installed.push(`${target.label}: ${target.destFile}`);
    }
  }
  return installed;
}

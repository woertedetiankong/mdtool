import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface GitCommitSummary {
  hash: string;
  shortHash: string;
  date: string;
  relativeDate: string;
  message: string;
  author: string;
  filesChanged: string[];
}

export class GitService {
  constructor(private readonly wikiDir: string) {}

  private async runGit(args: string[]): Promise<{ stdout: string; stderr: string }> {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd: this.wikiDir,
      maxBuffer: 10 * 1024 * 1024,
      env: {
        ...process.env,
        LC_ALL: 'C.UTF-8',
      },
    });
    return { stdout, stderr };
  }

  async ensureRepo(): Promise<boolean> {
    fs.mkdirSync(this.wikiDir, { recursive: true });
    const gitDir = path.join(this.wikiDir, '.git');
    if (fs.existsSync(gitDir)) {
      return false;
    }

    await this.runGit(['init']);
    // Ensure UTF-8 file paths display cleanly on Windows
    try {
      await this.runGit(['config', 'core.quotepath', 'false']);
    } catch {
      // Ignore optional config failure
    }

    // Ensure local identity exists if global user.name/email isn't configured
    try {
      await this.runGit(['config', 'user.name']);
    } catch {
      await this.runGit(['config', 'user.name', 'MDTool User']);
    }
    try {
      await this.runGit(['config', 'user.email']);
    } catch {
      await this.runGit(['config', 'user.email', 'mdtool@local']);
    }

    return true;
  }

  async commitAll(message: string): Promise<{ committed: boolean; hash?: string }> {
    try {
      await this.ensureRepo();
      await this.runGit(['add', '-A']);
      const status = await this.runGit(['status', '--porcelain']);
      if (!status.stdout.trim()) {
        return { committed: false };
      }

      await this.runGit(['commit', '-m', message]);
      const rev = await this.runGit(['rev-parse', '--short', 'HEAD']);
      return { committed: true, hash: rev.stdout.trim() };
    } catch {
      return { committed: false };
    }
  }

  /**
   * Commit exactly `paths` (relative to the wiki), leaving every other change, staged or not,
   * out of the commit. Paths are taken literally (no pathspec magic or globs).
   */
  async commitPaths(paths: string[], message: string): Promise<{ committed: boolean; hash?: string }> {
    if (paths.length === 0) return { committed: false };
    try {
      await this.ensureRepo();
      await this.runGit(['--literal-pathspecs', 'add', '--', ...paths]);
      const status = await this.runGit(['--literal-pathspecs', 'status', '--porcelain', '--', ...paths]);
      if (!status.stdout.trim()) {
        return { committed: false };
      }
      await this.runGit(['--literal-pathspecs', 'commit', '-m', message, '--only', '--', ...paths]);
      const rev = await this.runGit(['rev-parse', '--short', 'HEAD']);
      return { committed: true, hash: rev.stdout.trim() };
    } catch {
      return { committed: false };
    }
  }

  /** Full hash of the current HEAD commit, or undefined when the repo has no commits yet. */
  async getHeadHash(): Promise<string | undefined> {
    try {
      const rev = await this.runGit(['rev-parse', 'HEAD']);
      return rev.stdout.trim() || undefined;
    } catch {
      return undefined;
    }
  }

  async getHistory(filePath?: string, limit = 25): Promise<GitCommitSummary[]> {
    try {
      await this.ensureRepo();
      const safeLimit = Math.min(200, Math.max(1, Math.floor(Number(limit)) || 25));
      const separator = '<<<MDTOOL_SEP>>>';
      const endMarker = '<<<MDTOOL_END>>>';
      const args = [
        'log',
        `-${safeLimit}`,
        `--pretty=format:%H${separator}%h${separator}%aI${separator}%ar${separator}%s${separator}%an${endMarker}`,
        '--name-only',
      ];
      if (filePath) {
        args.push('--', filePath);
      }

      const { stdout } = await this.runGit(args);
      if (!stdout.trim()) return [];

      const commits: GitCommitSummary[] = [];
      const chunks = stdout.split(endMarker);

      for (let i = 0; i < chunks.length - 1; i++) {
        const headerPart = chunks[i];
        const nextPart = chunks[i + 1] || '';

        // Header line is the last non-empty line before endMarker
        const headerLines = headerPart.split(/\r?\n/).filter((line) => line.includes(separator));
        const headerLine = headerLines[headerLines.length - 1];
        if (!headerLine) continue;

        const [hash, shortHash, date, relativeDate, message, author] = headerLine.split(separator);

        // Files for this commit appear at the start of nextPart before the next header
        const fileLines = nextPart
          .split(/\r?\n/)
          .filter((line) => line.trim() !== '' && !line.includes(separator));

        commits.push({
          hash: hash.trim(),
          shortHash: shortHash.trim(),
          date: date.trim(),
          relativeDate: relativeDate.trim(),
          message: message.trim(),
          author: author.trim(),
          filesChanged: fileLines.map((f) => f.trim().replace(/\\/g, '/')),
        });
      }

      return commits;
    } catch {
      return [];
    }
  }

  async getCommitDiff(hash: string, filePath?: string): Promise<string> {
    // Validate commit hash to avoid flag injection
    if (!/^[a-fA-F0-9]{4,40}$/.test(hash)) {
      throw new Error('Invalid commit hash');
    }

    try {
      const args = ['show', '--format=', '--patch', '--unified=3', hash];
      if (filePath) {
        args.push('--', filePath);
      }
      const { stdout } = await this.runGit(args);
      return stdout;
    } catch (err) {
      throw new Error(`Failed to get diff for ${hash}: ${(err as Error).message}`);
    }
  }

  async restoreFileFromCommit(hash: string, filePath: string): Promise<void> {
    if (!/^[a-fA-F0-9]{4,40}$/.test(hash)) {
      throw new Error('Invalid commit hash');
    }
    await this.runGit(['checkout', hash, '--', filePath]);
    await this.commitAll(`wiki: 回滚 ${filePath} 到版本 ${hash.slice(0, 7)}`);
  }
}

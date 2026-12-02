import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface FolderPickResult {
  supported: boolean;
  cancelled: boolean;
  path?: string;
}

/**
 * Open the native OS folder chooser dialog on Windows, macOS, or Linux (zenity/kdialog).
 */
export async function pickDirectoryNative(initialDir?: string): Promise<FolderPickResult> {
  const platform = process.platform;
  const validInitial = initialDir && fs.existsSync(initialDir) ? initialDir : undefined;

  if (platform === 'win32') {
    const escapedInit = (validInitial || '').replace(/'/g, "''");
    const psScript = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '$owner = New-Object System.Windows.Forms.Form',
      '$owner.TopMost = $true',
      '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
      '$dialog.Description = "选择 MDTool 本地知识库存放目录"',
      '$dialog.UseDescriptionForTitle = $true',
      '$dialog.ShowNewFolderButton = $true',
      escapedInit ? `$dialog.SelectedPath = '${escapedInit}'` : '',
      '$res = $dialog.ShowDialog($owner)',
      '$owner.Dispose()',
      'if ($res -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }',
    ]
      .filter(Boolean)
      .join('; ');

    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', psScript],
      { timeout: 120_000 },
    );
    const chosen = stdout.trim();
    if (!chosen) return { supported: true, cancelled: true };
    return { supported: true, cancelled: false, path: chosen };
  }

  if (platform === 'darwin') {
    const escapedInit = (validInitial || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const appleScript = validInitial
      ? `POSIX path of (choose folder with prompt "选择 MDTool 本地知识库存放目录" default location POSIX file "${escapedInit}")`
      : 'POSIX path of (choose folder with prompt "选择 MDTool 本地知识库存放目录")';

    try {
      const { stdout } = await execFileAsync('osascript', ['-e', appleScript], {
        timeout: 120_000,
      });
      const chosen = stdout.trim().replace(/\/+$/, '') || '/';
      return { supported: true, cancelled: false, path: chosen };
    } catch (err) {
      const msg = String((err as { stderr?: string })?.stderr || (err as Error).message || '');
      if (msg.includes('-128') || msg.toLowerCase().includes('cancel')) {
        return { supported: true, cancelled: true };
      }
      throw err;
    }
  }

  // Linux best-effort via zenity or kdialog
  for (const [cmd, args] of [
    ['zenity', ['--file-selection', '--directory', '--title=选择 MDTool 本地知识库目录']],
    ['kdialog', ['--getexistingdirectory', validInitial || '.']],
  ] as const) {
    try {
      const { stdout } = await execFileAsync(cmd, [...args], { timeout: 120_000 });
      const chosen = stdout.trim();
      if (!chosen) return { supported: true, cancelled: true };
      return { supported: true, cancelled: false, path: chosen };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') continue;
      return { supported: true, cancelled: true };
    }
  }

  return { supported: false, cancelled: true };
}

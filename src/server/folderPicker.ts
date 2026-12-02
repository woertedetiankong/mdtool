import { type ChildProcess, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface FolderPickResult {
  supported: boolean;
  cancelled: boolean;
  path?: string;
  reason?: string;
}

export interface DirBrowseRoot {
  label: string;
  path: string;
}

export interface DirBrowseEntry {
  name: string;
  path: string;
}

export interface DirBrowseResult {
  currentPath: string;
  parentPath: string | null;
  roots: DirBrowseRoot[];
  entries: DirBrowseEntry[];
}

const SKIP_BROWSE_NAMES = new Set([
  '$recycle.bin',
  'system volume information',
  'recovery',
  'config.msi',
  'msocache',
]);

function getBrowseRoots(): DirBrowseRoot[] {
  const roots: DirBrowseRoot[] = [];
  const seen = new Set<string>();
  const addRoot = (label: string, targetPath: string) => {
    const resolved = path.resolve(targetPath);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) return;
    try {
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        seen.add(key);
        roots.push({ label, path: resolved });
      }
    } catch {
      // ignore inaccessible root
    }
  };

  const home = os.homedir();
  addRoot('主目录', home);
  addRoot('桌面', path.join(home, 'Desktop'));
  addRoot('文档', path.join(home, 'Documents'));

  if (process.platform === 'win32') {
    for (let code = 67; code <= 90; code++) {
      const drive = `${String.fromCharCode(code)}:\\`;
      addRoot(drive.slice(0, 2), drive);
    }
  } else if (process.platform === 'darwin') {
    addRoot('iCloud 云盘', path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'));
    addRoot('磁盘卷', '/Volumes');
    addRoot('/', '/');
  } else {
    addRoot('/', '/');
  }

  return roots;
}

function resolveExistingDirectory(inputPath?: string, fallbackDir?: string): string {
  const candidates = [inputPath, fallbackDir, os.homedir()].filter(Boolean) as string[];
  for (const candidate of candidates) {
    let cur = path.resolve(candidate.trim());
    for (let depth = 0; depth < 20; depth++) {
      try {
        if (fs.existsSync(cur) && fs.statSync(cur).isDirectory()) {
          return cur;
        }
      } catch {
        // climb up
      }
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return os.homedir();
}

export function listDirectories(requestedPath?: string, fallbackDir?: string): DirBrowseResult {
  const currentPath = resolveExistingDirectory(requestedPath, fallbackDir);
  const parentCandidate = path.dirname(currentPath);
  const parentPath = parentCandidate !== currentPath ? parentCandidate : null;

  const entries: DirBrowseEntry[] = [];
  try {
    const dirents = fs.readdirSync(currentPath, { withFileTypes: true });
    for (const entry of dirents) {
      if (entry.name.startsWith('.')) continue;
      if (SKIP_BROWSE_NAMES.has(entry.name.toLowerCase())) continue;

      const full = path.join(currentPath, entry.name);
      let isDir = entry.isDirectory();
      if (!isDir && entry.isSymbolicLink()) {
        try {
          isDir = fs.statSync(full).isDirectory();
        } catch {
          isDir = false;
        }
      }
      if (isDir) {
        entries.push({ name: entry.name, path: full });
      }
    }
  } catch (err) {
    throw new Error(`无法读取目录 ${currentPath}：${(err as Error).message}`);
  }

  entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { sensitivity: 'base' }));

  return {
    currentPath,
    parentPath,
    roots: getBrowseRoots(),
    entries,
  };
}

export function createSubdirectory(parentPath: string, rawName: string): { path: string } {
  const name = rawName.trim();
  if (!name || name === '.' || name === '..' || /[\\/:*?"<>|]/.test(name)) {
    throw new Error('文件夹名称包含非法字符（不能包含 \\ / : * ? " < > |）');
  }
  const resolvedParent = path.resolve(parentPath);
  if (!fs.existsSync(resolvedParent) || !fs.statSync(resolvedParent).isDirectory()) {
    throw new Error('父目录不存在');
  }
  const targetPath = path.join(resolvedParent, name);
  fs.mkdirSync(targetPath, { recursive: true });
  return { path: targetPath };
}

let activePickerChild: ChildProcess | null = null;

function runPickerProcess(
  command: string,
  args: string[],
  options: { timeout?: number; windowsHide?: boolean; signal?: AbortSignal },
): Promise<{ stdout: string; stderr: string; aborted: boolean }> {
  // Cancel any previous lingering picker dialog so only one native dialog is open at a time
  if (activePickerChild && !activePickerChild.killed) {
    try {
      activePickerChild.kill();
    } catch {
      // ignore
    }
    activePickerChild = null;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const child = execFile(
      command,
      args,
      {
        timeout: options.timeout ?? 120_000,
        windowsHide: options.windowsHide ?? true,
        maxBuffer: 2 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (activePickerChild === child) {
          activePickerChild = null;
        }
        if (settled) return;
        settled = true;

        if (options.signal?.aborted) {
          resolve({ stdout: '', stderr: '', aborted: true });
          return;
        }

        if (err) {
          if ((err as NodeJS.ErrnoException & { killed?: boolean }).killed) {
            resolve({ stdout: '', stderr: String(stderr || ''), aborted: true });
            return;
          }
          reject(err);
          return;
        }

        resolve({ stdout: String(stdout || ''), stderr: String(stderr || ''), aborted: false });
      },
    );

    activePickerChild = child;

    const onAbort = () => {
      if (!child.killed) {
        try {
          child.kill();
        } catch {
          // ignore
        }
      }
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener('abort', onAbort, { once: true });
        child.once('exit', () => {
          options.signal?.removeEventListener('abort', onAbort);
        });
      }
    }
  });
}

function buildWindowsPickerScript(initialDir?: string): string {
  const titleB64 = Buffer.from('选择 MDTool 本地知识库存放目录', 'utf8').toString('base64');
  const initB64 = Buffer.from(initialDir || '', 'utf8').toString('base64');

  return `
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$title = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${titleB64}'))
$initDir = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${initB64}'))

$picked = ''
try {
  Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class MdtoolFolderPicker {
  [DllImport("user32.dll")]
  private static extern bool SetForegroundWindow(IntPtr hWnd);

  [DllImport("user32.dll")]
  private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

  private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  private const uint SWP_NOMOVE = 0x0002;
  private const uint SWP_NOSIZE = 0x0001;
  private const uint SWP_SHOWWINDOW = 0x0040;

  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
  private class FileOpenDialogRCW {}

  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes();
    void SetFileTypeIndex(uint iFileType);
    void GetFileTypeIndex(out uint piFileType);
    void Advise();
    void Unadvise();
    void SetOptions(uint fos);
    void GetOptions(out uint pfos);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem ppsi);
    void GetCurrentSelection(out IShellItem ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
    void AddPlace(IShellItem psi, int alignment);
    void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
    void Close(int hr);
    void SetClientGuid();
    void ClearClientData();
    void SetFilter([MarshalAs(UnmanagedType.Interface)] IntPtr pFilter);
    void GetResults([MarshalAs(UnmanagedType.Interface)] out IntPtr ppenum);
    void GetSelectedItems([MarshalAs(UnmanagedType.Interface)] out IntPtr ppsai);
  }

  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IShellItem {
    void BindToHandler();
    void GetParent();
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes();
    void Compare();
  }

  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
  private static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, out IShellItem ppv);

  [DllImport("user32.dll")]
  private static extern IntPtr GetProcessWindowStation();

  [DllImport("user32.dll")]
  private static extern IntPtr GetThreadDesktop(uint dwThreadId);

  [DllImport("kernel32.dll")]
  private static extern uint GetCurrentThreadId();

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern bool GetUserObjectInformation(IntPtr hObj, int nIndex, byte[] pvInfo, int nLen, out int lpnNeeded);

  private static string GetObjectName(IntPtr handle) {
    if (handle == IntPtr.Zero) return "";
    byte[] buf = new byte[512];
    int needed;
    if (GetUserObjectInformation(handle, 2, buf, buf.Length, out needed) && needed >= 2) {
      return System.Text.Encoding.Unicode.GetString(buf, 0, needed - 2).TrimEnd((char)0);
    }
    return "";
  }

  public static string GetNonInteractiveDesktopReason() {
    string winSta = GetObjectName(GetProcessWindowStation());
    string desktop = GetObjectName(GetThreadDesktop(GetCurrentThreadId()));
    if (!string.Equals(winSta, "WinSta0", StringComparison.OrdinalIgnoreCase) ||
        !string.Equals(desktop, "Default", StringComparison.OrdinalIgnoreCase)) {
      return winSta + "\\\\" + desktop;
    }
    return "";
  }

  public static string Pick(string title, string initialDir) {
    string nonInteractive = GetNonInteractiveDesktopReason();
    if (!string.IsNullOrEmpty(nonInteractive)) {
      return "__NON_INTERACTIVE_DESKTOP__:" + nonInteractive;
    }

    // Show a 1x1 transparent TopMost owner Form so the native dialog opens in front of the browser
    using (var owner = new Form()) {
      owner.FormBorderStyle = FormBorderStyle.None;
      owner.StartPosition = FormStartPosition.CenterScreen;
      owner.Size = new System.Drawing.Size(1, 1);
      owner.Opacity = 0;
      owner.ShowInTaskbar = false;
      owner.TopMost = true;
      owner.Show();
      SetWindowPos(owner.Handle, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
      owner.Activate();
      SetForegroundWindow(owner.Handle);

      var dialog = (IFileOpenDialog)new FileOpenDialogRCW();
      try {
        uint options;
        dialog.GetOptions(out options);
        // FOS_PICKFOLDERS (0x20) | FOS_FORCEFILESYSTEM (0x40) | FOS_PATHMUSTEXIST (0x800)
        dialog.SetOptions(options | 0x20u | 0x40u | 0x800u);
        if (!string.IsNullOrEmpty(title)) {
          dialog.SetTitle(title);
        }
        if (!string.IsNullOrEmpty(initialDir) && Directory.Exists(initialDir)) {
          Guid shellItemGuid = typeof(IShellItem).GUID;
          IShellItem item;
          if (SHCreateItemFromParsingName(initialDir, IntPtr.Zero, ref shellItemGuid, out item) == 0 && item != null) {
            dialog.SetFolder(item);
            Marshal.ReleaseComObject(item);
          }
        }
        int hr = dialog.Show(owner.Handle);
        if (hr == 0) {
          IShellItem result;
          dialog.GetResult(out result);
          if (result != null) {
            string path;
            result.GetDisplayName(0x80058000u, out path);
            Marshal.ReleaseComObject(result);
            return path ?? "";
          }
        }
        return "";
      } finally {
        Marshal.ReleaseComObject(dialog);
        owner.Close();
      }
    }
  }
}
"@
  $picked = [MdtoolFolderPicker]::Pick($title, $initDir)
} catch {
  # Fallback to classic FolderBrowserDialog with a shown TopMost owner form
  $owner = New-Object System.Windows.Forms.Form
  $owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
  $owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
  $owner.Size = New-Object System.Drawing.Size(1, 1)
  $owner.Opacity = 0
  $owner.ShowInTaskbar = $false
  $owner.TopMost = $true
  $owner.Show()
  $owner.Activate()
  $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
  $dialog.Description = $title
  $dialog.ShowNewFolderButton = $true
  if ($initDir -and (Test-Path -LiteralPath $initDir)) {
    $dialog.SelectedPath = $initDir
  }
  $res = $dialog.ShowDialog($owner)
  $owner.Close()
  $owner.Dispose()
  if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
    $picked = $dialog.SelectedPath
  }
}

if ($picked) {
  Write-Output $picked
}
`;
}

/**
 * Open the native OS folder chooser dialog on Windows, macOS, or Linux (zenity/kdialog).
 */
export async function pickDirectoryNative(
  initialDir?: string,
  signal?: AbortSignal,
): Promise<FolderPickResult> {
  const platform = process.platform;
  const validInitial = initialDir && fs.existsSync(initialDir) ? initialDir : undefined;

  if (platform === 'win32') {
    const psScript = buildWindowsPickerScript(validInitial);
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');

    const { stdout, aborted } = await runPickerProcess(
      'powershell.exe',
      ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-InputFormat', 'None', '-EncodedCommand', encoded],
      { timeout: 120_000, windowsHide: true, signal },
    );
    if (aborted) return { supported: true, cancelled: true };
    const chosen = stdout.trim();
    if (chosen.startsWith('__NON_INTERACTIVE_DESKTOP__:')) {
      return {
        supported: false,
        cancelled: true,
        reason:
          '当前 mdtool 服务运行在隔离的后台桌面（例如 AI Agent 终端）中，Windows 不允许在此环境下向主桌面弹出文件选择框。请直接粘贴目录路径，或关闭该后台服务后双击项目里的「启动知识库.bat」启动。',
      };
    }
    if (!chosen) return { supported: true, cancelled: true };
    return { supported: true, cancelled: false, path: chosen };
  }

  if (platform === 'darwin') {
    const escapedInit = (validInitial || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const appleScript = validInitial
      ? `activate\nPOSIX path of (choose folder with prompt "选择 MDTool 本地知识库存放目录" default location POSIX file "${escapedInit}")`
      : 'activate\nPOSIX path of (choose folder with prompt "选择 MDTool 本地知识库存放目录")';

    try {
      const { stdout, aborted } = await runPickerProcess('osascript', ['-e', appleScript], {
        timeout: 120_000,
        signal,
      });
      if (aborted) return { supported: true, cancelled: true };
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
      const { stdout, aborted } = await runPickerProcess(cmd, [...args], {
        timeout: 120_000,
        signal,
      });
      if (aborted) return { supported: true, cancelled: true };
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

// The platform's key facts, in one place. macOS has Cmd for the app's own
// keys; on Linux (and Windows) Ctrl does that work, Super belongs to the
// desktop, and Ctrl+C and the other Ctrl editing keys are a text field's.

import os from "os";
import { exec, settings } from "herdr";
import { firstKeystroke } from "./chord.js";
import { desktopDocument, invalidLocalPath } from "./links.js";

// The app's runtime says "macos" (not Node's "darwin").
const mac = os.platform() === "macos";

// Herdr's app and fs/promises stay on Windows; exec, readTextFile and hc use the local core.
const wsl = !!settings().wsl;
export function backendPath(path) {
  if (!wsl || !/^[A-Za-z]:[\\/]/.test(path)) return path;
  // shortcut: Ubuntu's default drive mounts; use wslpath if custom automount roots are supported.
  return "/mnt/" + path[0].toLowerCase() + path.slice(2).replace(/\\/g, "/");
}

const drivePath = /^[a-z]:[\\/]/i;
const wslShare = /^\\\\(?:wsl\.localhost|wsl\$)\\[^\\]+\\/i;
const outputPath = (r) => r.stdout.replace(/\r?\n$/, "");

async function windowsLink(path, desktop, fromWsl = false) {
  path = path.replace(/\//g, "\\");
  const root = (drivePath.exec(path) ?? (fromWsl && wslShare.exec(path)))?.[0];
  if (!root || invalidLocalPath(path.slice(root.length)) || path.slice(root.length).split("\\").some((part) =>
    /[:*?"<>|]/.test(part) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(part) ||
    (part !== "." && part !== ".." && /[. ]$/.test(part)))) throw new Error("not a local Windows file path");
  // PowerShell joins the -Command arguments. Pass a fixed program and a syntax-free hex token, never the path as code.
  const token = "p" + path.split("").map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("");
  const r = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_LINK, token, desktop ? "open" : "check"]);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || "could not open the Windows file");
}

const WINDOWS_LINK = String.raw`& { param($token, $mode)
  $ErrorActionPreference = 'Stop'
  $path = -join $(for ($i = 1; $i -lt $token.Length; $i += 4) { [char][Convert]::ToInt32($token.Substring($i, 4), 16) })
  $path = [IO.Path]::GetFullPath($path)
  $root = [IO.Path]::GetPathRoot($path)
  if ($root -match '^[a-z]:') {
    if ([IO.DriveInfo]::new($root).DriveType -in @('Network', 'Unknown', 'NoRootDirectory')) { throw 'not a local drive' }
  }
  $next = $root
  foreach ($part in $path.Substring($root.Length).Split([char]92, [StringSplitOptions]::RemoveEmptyEntries)) {
    $next = [IO.Path]::Combine($next, $part)
    try { $item = Get-Item -LiteralPath $next -Force }
    catch [System.Management.Automation.ItemNotFoundException] { Write-Output 'no such file'; exit 1 }
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'not opening a Windows reparse point' }
  }
  if ($item -is [IO.DirectoryInfo]) { Write-Output 'it''s a folder'; exit 1 }
  if ($item -isnot [IO.FileInfo]) { throw 'not a regular file' }
  if ($mode -eq 'open') {
    $stream = [IO.File]::OpenRead($path)
    try { if ($stream.ReadByte() -eq 77 -and $stream.ReadByte() -eq 90) { throw 'not opening an executable' } }
    finally { $stream.Dispose() }
    $start = [Diagnostics.ProcessStartInfo]::new($path)
    $start.UseShellExecute = $true
    $start.Verb = 'open'
    [Diagnostics.Process]::Start($start) | Out-Null
  }
}`;

// Only links need validation. The doc route returns after launching; the editor route keeps the source path.
export async function routeLinkedFile(path, line) {
  if (invalidLocalPath(path)) throw new Error("not a local file path");
  const desktop = desktopDocument(path, line);
  if (PLATFORM.win) {
    await windowsLink(path, desktop);
  } else {
    if (wsl && drivePath.test(path)) {
      const converted = await exec("wslpath", ["-u", "--", path]);
      if (converted.code !== 0) throw new Error("could not convert the Windows path");
      path = outputPath(converted);
    }
    if (!path.startsWith("/") || invalidLocalPath(path)) throw new Error("not a local file path");
    const resolved = await exec("realpath", [path]);
    const real = outputPath(resolved);
    if (resolved.code !== 0) throw new Error("no such file");
    if (!real.startsWith("/") || invalidLocalPath(real)) throw new Error("not a local file path");
    if ((await exec("/bin/test", ["-f", real])).code !== 0) {
      if ((await exec("/bin/test", ["-d", real])).code === 0) throw new Error("it's a folder");
      throw new Error((await exec("/bin/test", ["-e", real])).code === 0 ? "not a regular file" : "no such file");
    }
    if (desktop) {
      if (!desktopDocument(real)) throw new Error("not a desktop document");
      if (wsl) {
        if (real.includes("\\")) throw new Error("not a Windows-compatible file path");
        const converted = await exec("wslpath", ["-w", "--", real]);
        if (converted.code !== 0) throw new Error("could not convert the WSL path");
        const winPath = outputPath(converted);
        // Windows drive mounts can report every file executable; Windows checks the document there.
        if (wslShare.test(winPath)) await refuseExecutable(real);
        if (!desktopDocument(winPath)) throw new Error("not a desktop document");
        await windowsLink(winPath, true, true);
      } else {
        await refuseExecutable(real);
        const r = await exec(mac ? "/usr/bin/open" : "xdg-open", [real]);
        if (r.code !== 0) throw new Error(r.stderr.trim() || "desktop opener failed");
      }
    }
  }
  return { path, desktop };
}

async function refuseExecutable(path) {
  if ((await exec("/bin/test", ["-x", path])).code !== 1) throw new Error("not opening an executable");
}

// GPUI's text fields' Ctrl editing keys off macOS (gpui-kit crates/base/src/input/base/state.rs).
// On macOS the defaults use none of the fields' ⌘ keys, and a chord you bind there wins, as it always has.
const FIELD_KEYS = ["ctrl-a", "ctrl-c", "ctrl-x", "ctrl-v", "ctrl-z", "ctrl-y", "ctrl-f", "ctrl-h", "ctrl-.", "ctrl-[", "ctrl-]",
  "ctrl-left", "ctrl-right", "ctrl-home", "ctrl-end", "ctrl-shift-left", "ctrl-shift-right", "ctrl-shift-home", "ctrl-shift-end",
  "ctrl-backspace", "ctrl-delete"];
const fieldKeys = new Set(mac ? [] : FIELD_KEYS);

export const PLATFORM = {
  mac,
  /** Windows: no sh, /bin/pwd or kill for exec. The runtime's name for it: "windows" as its "macos", or Node's "win32". */
  win: !wsl && ["windows", "win32"].includes(os.platform()),
  wsl,
  /** The chords that differ from keys.default.json here (shortcuts.js merges them over it); null on macOS. */
  keyOverrides: mac ? null : "keys.default.linux.json",
  /** Submits the editor dialog, where Enter is a new line. */
  submitChord: mac ? "cmd-enter" : "ctrl-enter",
  /**
   * More keys the composer pastes on, besides the field's own. Linux: a terminal app's paste keys, since
   * dictation tools and clipboard managers paste into a terminal app's window with Ctrl+Shift+V or
   * Shift+Insert, whatever its pane shows. Both paste the clipboard here, as GTK and Qt apps do
   * (an X11 terminal's Shift+Insert pastes the PRIMARY selection instead).
   */
  pasteChords: mac ? [] : ["ctrl-shift-v", "shift-insert"],
  /** How the viewer's hint writes "zoom with the modifier and the wheel". */
  zoomScroll: mac ? "⌘ scroll" : "Ctrl+scroll",
  /** Whether a chord's first key is a text field's own (copy, select all…): the chat leaves it to the field. */
  fieldOwns: (chord) => fieldKeys.has(firstKeystroke(chord, mac)),
};

/**
 * dsh-wsl-file-open-fix
 *
 * DeepSeek Harness resolves native desktop helpers by name (explorer.exe,
 * powershell.exe, cmd.exe). On a WSL Host those Windows executables are not
 * on PATH, and Windows PowerShell cannot open scripts created under /tmp
 * (a Linux tmpfs that the WSL file server does not expose). This Host-only
 * bundle prepends temporary shims to the Host process PATH and moves the
 * Node temporary directory to a Windows-readable WSL location.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, release, tmpdir } from "node:os";
import { join } from "node:path";

export const name = "dsh-wsl-file-open-fix";
export const inject = [];

const PLUGIN = "dsh-wsl-file-open-fix";

function isWsl() {
  if (process.platform !== "linux") return false;
  const env = process.env;
  return Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP) || release().toLowerCase().includes("microsoft");
}

function shellQuote(value) {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function findExecutable(windowsPath, candidates) {
  try {
    const mapped = execFileSync("wslpath", ["-u", windowsPath], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (mapped !== "" && existsSync(mapped)) return mapped;
  } catch {
    // fall through to fixed mount-point candidates
  }
  return candidates.find((candidate) => existsSync(candidate));
}

const POWERSHELL_SHIM = String.raw`#!/usr/bin/env node
import { spawn, execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

const REAL = __REAL__;
const READABLE_TMP = __READABLE_TMP__;

function wslpath(args) {
  return execFileSync("wslpath", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

function isLinuxOnlyMount(path) {
  return path === "/tmp" || path.startsWith("/tmp/")
    || path === "/var/tmp" || path.startsWith("/var/tmp/")
    || path === "/dev/shm" || path.startsWith("/dev/shm/");
}

const rawArgs = process.argv.slice(2);
let fileIndex = -1;
for (let i = 0; i < rawArgs.length; i += 1) {
  const arg = rawArgs[i].toLowerCase();
  if (arg === "-file" || arg === "-f") {
    fileIndex = i + 1;
    break;
  }
}

let copiedDir = null;
if (fileIndex >= 0 && fileIndex < rawArgs.length) {
  const script = rawArgs[fileIndex];
  if (existsSync(script)) {
    try {
      mkdirSync(READABLE_TMP, { recursive: true, mode: 0o700 });
      copiedDir = mkdtempSync(join(READABLE_TMP, "ps-"));
      const copiedScript = join(copiedDir, basename(script));
      copyFileSync(script, copiedScript);
      const windowsScript = wslpath(["-w", copiedScript]).trim();
      if (windowsScript !== "") rawArgs[fileIndex] = windowsScript;
      // Convert Linux absolute path arguments that Windows can reach. Paths
      // under /tmp, /var/tmp and /dev/shm live on Linux-only mounts and have no
      // Windows-visible UNC location, so they stay untouched.
      for (let i = fileIndex + 1; i < rawArgs.length; i += 1) {
        const arg = rawArgs[i];
        if (arg.startsWith("/") && !arg.startsWith("//") && !isLinuxOnlyMount(arg)) {
          try {
            const converted = wslpath(["-w", arg]).trim();
            if (converted !== "") rawArgs[i] = converted;
          } catch {
            // leave unknown arguments untouched
          }
        }
      }
    } catch {
      // fall through to the original script path
    }
  }
}

const child = spawn(REAL, rawArgs, { stdio: "inherit" });
let cleaned = false;
const cleanup = () => {
  if (cleaned) return;
  cleaned = true;
  if (copiedDir !== null) {
    try { rmSync(copiedDir, { recursive: true, force: true }); } catch {}
    copiedDir = null;
  }
};
// Windows PowerShell can finish a -File script before all stdio has drained.
// Keep the copied script until the child and its stdio have fully settled.
child.on("error", () => {
  cleanup();
  process.exit(1);
});
child.on("exit", (code, signal) => {
  cleanup();
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
`;

function writeShim(dir, filename, content) {
  const file = join(dir, filename);
  writeFileSync(file, content, "utf8");
  chmodSync(file, 0o755);
  return file;
}

export function apply(ctx, config = {}) {
  if (!isWsl()) return;

  const explorer = findExecutable("C:\\Windows\\explorer.exe", ["/mnt/c/Windows/explorer.exe"]);
  const powershell = findExecutable(
    "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    ["/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"],
  );
  const cmd = findExecutable("C:\\Windows\\System32\\cmd.exe", ["/mnt/c/Windows/System32/cmd.exe"]);
  if (explorer === undefined && powershell === undefined && cmd === undefined) {
    console.warn(`[${PLUGIN}] Windows executables are unavailable; desktop file actions stay unchanged`);
    return;
  }

  const readableTmp = config.tmpDir !== undefined && config.tmpDir !== ""
    ? config.tmpDir
    : join(homedir(), ".cache", PLUGIN, "tmp");

  const install = () => {
    const previousPath = process.env.PATH ?? "";
    const previousTmpdir = process.env.TMPDIR;
    mkdirSync(readableTmp, { recursive: true, mode: 0o700 });
    // Keep the shims beside the readable temp directory rather than in /tmp:
    // a sandboxed Host shell may mount a private /tmp that hides them.
    const shimDir = mkdtempSync(join(readableTmp, "shims-"));

    if (explorer !== undefined) {
      writeShim(shimDir, "explorer.exe", `#!/bin/sh\nexec ${shellQuote(explorer)} "$@"\n`);
    }
    if (cmd !== undefined) {
      writeShim(shimDir, "cmd.exe", `#!/bin/sh\nexec ${shellQuote(cmd)} "$@"\n`);
    }
    if (powershell !== undefined) {
      const shimScript = writeShim(
        shimDir,
        "powershell-shim.mjs",
        POWERSHELL_SHIM
          .replace("__REAL__", JSON.stringify(powershell))
          .replace("__READABLE_TMP__", JSON.stringify(readableTmp)),
      );
      writeShim(
        shimDir,
        "powershell.exe",
        `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(shimScript)} "$@"\n`,
      );
      process.env.TMPDIR = readableTmp;
    }

    process.env.PATH = previousPath === "" ? shimDir : `${shimDir}:${previousPath}`;

    return () => {
      if (previousTmpdir === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previousTmpdir;
      process.env.PATH = previousPath;
      rmSync(shimDir, { recursive: true, force: true });
    };
  };

  ctx.effect(install, `${PLUGIN}: PATH and temp-directory shims`);
}

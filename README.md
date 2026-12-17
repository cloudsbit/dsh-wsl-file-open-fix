# dsh-wsl-file-open-fix

[English](README.md) | [简体中文](README.zh-CN.md)

DeepSeek Harness Host-only bundle that fixes "Reveal in file manager" and "Open with app" for files generated in a session when DSH runs inside WSL.

## What this plugin fixes

When DSH is started inside WSL and you click a generated file in a session, it cannot invoke the Windows file manager or application associations:

- **Reveal in file manager** shows "Cannot display file location, please retry".
- **Open with app** shows "Unable to get application list" or an empty list.

After enabling this plugin both actions work again: **Reveal in file manager** opens Windows Explorer with the file selected, and **Open with app** lists Windows file associations and opens the file.

### Screenshots

![Reveal in file manager failed](docs/images/problem-reveal-failed.png)

*Clicking "Reveal in file manager" in WSL shows "Cannot display file location, please retry".*

![Error toast close-up](docs/images/problem-toast.png)

*Close-up of the error toast.*

![Open with app menu](docs/images/problem-open-menu.png)

*The "Open with app" entry on the file card; before the fix the application list failed to load.*

## Problem

On a WSL Host, DeepSeek Harness resolves Windows helpers by name:

- **Reveal in file manager** runs `explorer.exe /select,<path>`. The WSL Host process PATH usually has no Windows directories, so `explorer.exe` fails with `ENOENT` and the Web UI reports "cannot display file location".
- **Open with app** queries file associations with `powershell.exe -File <script>`. DSH writes that script (and the extracted icon path) under the Linux temp directory, usually `/tmp`. Windows PowerShell cannot read scripts on the Linux-only `/tmp` tmpfs, so the association query and icon extraction fail.
- **Windows interop can be missing.** WSL runs Windows `.exe` files through the `WSLInterop` binfmt_misc entry. If that entry is missing (for example after `binfmt_misc` was remounted), even the correct `/mnt/c/Windows/*.exe` paths fail with `ENOEXEC` ("exec format error") and both actions fail regardless of PATH.

## What the plugin does

After it is enabled, the plugin detects WSL and, for the DSH Host process only:

1. Prepends a temporary shim directory to `PATH` with wrappers for `explorer.exe`, `cmd.exe`, and `powershell.exe`, pointing at the Windows executables under `/mnt/c/Windows/...` (resolved with `wslpath`).
2. Sets `TMPDIR` to a Windows-readable location (`~/.cache/dsh-wsl-file-open-fix/tmp`, exposed through `\\\\wsl.localhost\\<distro>\\...`), so scripts and icons created by DSH can be read by Windows PowerShell.
3. The `powershell.exe` wrapper copies any `-File` script from a Linux path to the readable temp directory and converts it to a Windows UNC path before invoking real PowerShell; other reachable Linux absolute path arguments are converted too.
4. On each Host start, checks the `WSLInterop` binfmt_misc entry and restores the standard registration (`:WSLInterop:M::MZ::/init:PF`) when it is missing or disabled.

The shim directory is created inside the readable temp directory rather than `/tmp`, so sandboxed Host shells that mount a private `/tmp` can still see it.

The plugin is a no-op outside WSL. Disabling or removing it restores the original `PATH` and `TMPDIR` and deletes the shim directory.

## Requirements

- DeepSeek Harness `>= 0.3.0-rc.2` (see `engines.dsh` in `package.json`).
- WSL with Windows interop enabled: `/mnt/c/Windows/explorer.exe`, `powershell.exe`, and `cmd.exe` must be reachable, and `wslpath` must be on `PATH`.
- If the `WSLInterop` binfmt_misc entry needs to be restored automatically, the DSH Host user must be able to write `/proc/sys/fs/binfmt_misc/register` (root).
- A WSL user whose home directory is readable from Windows (`\\\\wsl.localhost\\<distro>\\...`). The default temp location is `~/.cache/dsh-wsl-file-open-fix/tmp`; override it with plugin config `tmpDir` if needed.

## Installation

> Commands below install into the `web` profile. Replace `--profile web` if you use another profile.

### Option A: install from GitHub with the DSH CLI (recommended)

```bash
dsh plugin --profile web add github:cloudsbit/dsh-wsl-file-open-fix
```

Or from a local checkout:

```bash
dsh plugin --profile web add /home/johnny/code/cloudsbit/dsh-wsl-file-open-fix
```

`dsh plugin` forwards to `pnpm` in the profile directory and adds the package to `dsh.profile.bundles` because `package.json` declares `dsh.bundle.patch`.

Then restart DSH (or reload the profile) so the Host process picks up the new `PATH` and `TMPDIR`:

```bash
# if DSH runs as a systemd service in WSL
sudo systemctl restart dsh-web.service
```

### Option B: install from the Web UI / plugin manager

In the DSH Web UI open **Plugins → Install**, choose the local directory `/home/johnny/code/cloudsbit/dsh-wsl-file-open-fix`, and confirm. When installed through the running Host, toggle the plugin off and on once (or restart DSH) so the Host process re-applies `PATH` and `TMPDIR`.

### Option C: install script

```bash
bash /home/johnny/code/cloudsbit/dsh-wsl-file-open-fix/scripts/install.sh
# another profile:
PROFILE=desktop bash /home/johnny/code/cloudsbit/dsh-wsl-file-open-fix/scripts/install.sh
```

The script runs `dsh plugin --profile <profile> add <this directory>` and reminds you to restart DSH.

### Option D: pack as tgz and install offline

```bash
cd /home/johnny/code/cloudsbit/dsh-wsl-file-open-fix
npm pack
dsh plugin --profile web add "./dsh-wsl-file-open-fix-1.0.0.tgz"
```

Restart DSH afterwards as well.

### Verify

```bash
# Host PATH should start with .../dsh-wsl-file-open-fix/tmp/shims-*
echo "$PATH" | tr ':' '\n' | head -1
echo "$TMPDIR"

# shims should resolve
powershell.exe -NoProfile -NonInteractive -Command 'Write-Output ok'
explorer.exe /select, 'C:\Windows'
```

> Run these inside the DSH Host process environment (e.g. a shell started within the same systemd service). A regular login shell does not load the plugin, so its PATH/TMPDIR is unchanged.

`explorer.exe` exits with code 1 after handing the request to Explorer; that is normal. The Web UI "Reveal in file manager" and "Open with app" actions should now work.

Check plugin status:

```bash
dsh plugin --profile web list
```

### Uninstall

```bash
dsh plugin --profile web remove dsh-wsl-file-open-fix
# or
bash /home/johnny/code/cloudsbit/dsh-wsl-file-open-fix/scripts/uninstall.sh
```

Or disable/remove it in the Web UI plugin manager. Restart DSH after uninstalling to restore the original `PATH` and `TMPDIR`, and optionally remove `~/.cache/dsh-wsl-file-open-fix/`.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Still "cannot display file location" after install | DSH was not restarted; Host still uses old `PATH` | Restart the DSH service or Host process |
| `powershell.exe` reports file not found | Windows drive not mounted or not on C: | Check `/mnt/c/Windows/powershell.exe` exists |
| `explorer.exe` reports `ENOENT` | Plugin not enabled or not active | Check the plugin is active and Host `PATH` starts with the shim dir |
| Scripts/icons still unreadable by PowerShell | Home directory not readable from Windows | Set `tmpDir` to a Windows-readable WSL directory |
| No effect outside WSL | Plugin only activates when WSL is detected | Expected behaviour |

## Configuration

| Key | Default | Description |
| --- | --- | --- |
| `tmpDir` | `~/.cache/dsh-wsl-file-open-fix/tmp` | Windows-readable WSL directory for copied PowerShell scripts, shim files, and temporary outputs. |

Example in the profile patch layer:

```yaml
- id: dsh-wsl-file-open-fix
  config:
    tmpDir: /home/johnny/.cache/dsh-wsl-file-open-fix/tmp
```

## Layout

```
dsh-wsl-file-open-fix/
├── index.js               # Host plugin entry (WSL detection, shims, TMPDIR handling)
├── cordis.patch.yml       # bundle patch row
├── package.json           # package metadata and dsh.bundle.patch declaration
├── locale/
│   ├── en.json            # plugin manager title/description (English)
│   └── zh.json            # plugin manager title/description (Chinese)
├── icon.svg               # plugin icon
├── scripts/
│   ├── install.sh         # install script
│   └── uninstall.sh       # uninstall script
├── README.md              # English docs
├── README.zh-CN.md        # Chinese docs
└── LICENSE                # MIT license
```

## Development checks

```bash
npm run check      # node --check index.js and shell syntax check for scripts
npm run pack:dry   # show npm pack file list
```

## License

MIT, see [LICENSE](LICENSE).

# dsh-wsl-file-open-fix

[English](README.md) | 简体中文

用于修复在 WSL 中运行的 DeepSeek Harness 无法“显示文件位置”和“打开方式”的 Host-only 插件。

## 主要解决的问题

在 WSL 中启动的 DSH，在会话里点击生成文件时无法调用 Windows 的文件管理器和应用关联：

- 点击 **显示文件位置**，Web UI 提示“无法显示文件位置，请重试”。
- 点击 **打开方式**，提示“无法获取应用列表”或应用列表为空。

启用本插件后，这两个操作恢复正常：**显示文件位置** 会在 Windows 资源管理器中定位并选中该文件，**打开方式** 会列出 Windows 文件关联应用并可正常打开文件。

### 问题截图

![显示文件位置失败提示](docs/images/problem-reveal-failed.png)

*图：在 WSL 中点击“显示文件位置”后，Web UI 弹出“无法显示文件位置，请重试”。*

![显示文件位置失败提示放大](docs/images/problem-toast.png)

*图：错误提示放大。*

![打开方式菜单](docs/images/problem-open-menu.png)

*图：文件卡片的“打开方式”入口；修复前应用列表无法加载。*

## 问题原因

WSL 的 Host 进程 `PATH` 通常不包含 Windows 目录，DSH 按名称调用 Windows 辅助程序时失败：

- **显示文件位置** 调用 `explorer.exe /select,<路径>`，报 `ENOENT`。
- **打开方式** 通过 `powershell.exe -File <脚本>` 查询文件关联。DSH 把脚本（以及提取图标的输出路径）写在 Linux 临时目录（通常是 `/tmp`）下，而 Windows PowerShell 访问不了 Linux-only 的 `/tmp` tmpfs，导致关联查询和图标提取失败。
- **Windows 互操作可能失效**：WSL 通过 binfmt_misc 的 `WSLInterop` 条目执行 Windows `.exe`。该条目缺失时（例如 `binfmt_misc` 被重新挂载后），即使路径指向正确的 `/mnt/c/Windows/*.exe` 也会报 `ENOEXEC`（exec format error），此时只修 PATH 没有用，两个操作都会失败。

## 插件功能

启用后，插件在检测到 WSL 时仅对 DSH Host 进程生效：

1. 在 `PATH` 前插入临时 shim 目录，提供 `explorer.exe`、`cmd.exe`、`powershell.exe` 包装脚本，分别指向 `/mnt/c/Windows/...` 下的真实可执行文件（通过 `wslpath` 解析）。
2. 把 `TMPDIR` 指向 Windows 可读的位置（`~/.cache/dsh-wsl-file-open-fix/tmp`，Windows 可通过 `\\\\wsl.localhost\\<发行版>\\...` 访问），保证 DSH 生成的脚本和图标能被 Windows PowerShell 读取。
3. `powershell.exe` 包装脚本会把位于 Linux 路径的 `-File` 脚本复制到可读临时目录并转成 Windows UNC 路径后再调用真实 PowerShell，同时把其他可访问的 Linux 绝对路径参数转换为 Windows 路径。
4. 每次 Host 启动时检查 `WSLInterop` binfmt_misc 条目，缺失或未启用时重新注册标准条目（`:WSLInterop:M::MZ::/init:PF`）。

shim 目录放在可读临时目录内而不是 `/tmp`，这样挂载了私有 `/tmp` 的沙箱 Host Shell 也能看到。

非 WSL 环境不生效。禁用或移除插件会恢复原 `PATH`/`TMPDIR` 并删除 shim 目录。

## 环境要求

- DeepSeek Harness `>= 0.3.0-rc.2`（见 `package.json` 的 `engines.dsh`）。
- WSL 已开启 Windows 互操作：能访问 `/mnt/c/Windows/explorer.exe`、`powershell.exe`、`cmd.exe`，且 `PATH` 中有 `wslpath`。
- 若需要自动恢复 `WSLInterop` binfmt_misc 条目，DSH Host 进程用户需要能写 `/proc/sys/fs/binfmt_misc/register`（root）。
- WSL 用户主目录可从 Windows 读取（`\\\\wsl.localhost\\<发行版>\\...`）。默认临时目录为 `~/.cache/dsh-wsl-file-open-fix/tmp`，如有需要可通过插件配置 `tmpDir` 覆盖。

## 安装步骤

> 以下命令默认安装在 `web` profile。如果使用其他 profile，请把 `--profile web` 替换为对应名称。

### 方式一：使用 DSH CLI 从 GitHub 安装（推荐）

```bash
dsh plugin --profile web add github:cloudsbit/dsh-wsl-file-open-fix
```

也可以从本机已克隆的源码目录安装：

```bash
dsh plugin --profile web add /home/johnny/code/cloudsbit/dsh-wsl-file-open-fix
```

`dsh plugin` 会在 profile 目录内转发给 `pnpm`；由于 `package.json` 声明了 `dsh.bundle.patch`，该包会被自动加入 `dsh.profile.bundles`。

安装后需要重启 DSH（或重新加载 profile），让 Host 进程重新应用新的 `PATH` 和 `TMPDIR`：

```bash
# 如果 DSH 在 WSL 中由 systemd 服务托管
sudo systemctl restart dsh-web.service
```

### 方式二：在 Web UI / 插件管理器中安装

在 DSH Web UI 打开 **插件 → 安装**，选择本地目录 `/home/johnny/code/cloudsbit/dsh-wsl-file-open-fix` 并确认。如果是在运行中的 Host 上安装，安装后请将插件禁用再启用一次（或重启 DSH），让 Host 进程重新应用 `PATH` 和 `TMPDIR`。

### 方式三：使用安装脚本

```bash
bash /home/johnny/code/cloudsbit/dsh-wsl-file-open-fix/scripts/install.sh
# 指定其他 profile：
PROFILE=desktop bash /home/johnny/code/cloudsbit/dsh-wsl-file-open-fix/scripts/install.sh
```

脚本会执行 `dsh plugin --profile <profile> add <本插件目录>`，并提示重启 DSH。

### 方式四：打包为 tgz 后离线安装

```bash
cd /home/johnny/code/cloudsbit/dsh-wsl-file-open-fix
npm pack
dsh plugin --profile web add "./dsh-wsl-file-open-fix-1.0.0.tgz"
```

安装后同样需要重启 DSH。

### 验证

```bash
# Host 的 PATH 第一项应为 .../dsh-wsl-file-open-fix/tmp/shims-*
echo "$PATH" | tr ':' '\n' | head -1
echo "$TMPDIR"

# shim 应可正常解析
powershell.exe -NoProfile -NonInteractive -Command 'Write-Output ok'
explorer.exe /select, 'C:\Windows'
```

> 以上命令需在 DSH Host 进程的环境里执行（例如同一 systemd 服务内启动的 shell）；普通登录 shell 未加载插件，PATH/TMPDIR 不会变化。

`explorer.exe` 把请求交给资源管理器后以退出码 1 结束，属于正常现象。此时 Web UI 的“显示文件位置”和“打开方式”应可正常使用。

也可以查看插件状态：

```bash
dsh plugin --profile web list
```

### 卸载

```bash
dsh plugin --profile web remove dsh-wsl-file-open-fix
# 或
bash /home/johnny/code/cloudsbit/dsh-wsl-file-open-fix/scripts/uninstall.sh
```

也可以在 Web UI 插件管理器中禁用或移除。卸载后请重启 DSH 以恢复原来的 `PATH` 和 `TMPDIR`，并可按需清理 `~/.cache/dsh-wsl-file-open-fix/`。

## 故障排查

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| 安装后仍提示“无法显示文件位置” | 未重启 DSH，Host 进程仍使用旧 `PATH` | 重启 DSH 服务或 Host 进程 |
| `powershell.exe` 提示找不到文件 | Windows 盘未挂载或不是 C 盘 | 确认 `/mnt/c/Windows/powershell.exe` 存在 |
| `explorer.exe` 报 `ENOENT` | 插件未启用或未生效 | 检查插件是否 active，Host 进程 `PATH` 首项是否为 shim 目录 |
| 脚本/图标仍无法被 PowerShell 读取 | 主目录在 Windows 侧不可读 | 配置 `tmpDir` 到 Windows 可读的 WSL 目录 |
| 非 WSL 环境无效果 | 插件仅在检测到 WSL 时生效 | 属预期行为 |

## 配置

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `tmpDir` | `~/.cache/dsh-wsl-file-open-fix/tmp` | Windows 可读的 WSL 目录，用于存放复制的 PowerShell 脚本、shim 文件和临时输出。 |

在 profile 的 patch 层中配置示例：

```yaml
- id: dsh-wsl-file-open-fix
  config:
    tmpDir: /home/johnny/.cache/dsh-wsl-file-open-fix/tmp
```

## 目录结构

```
dsh-wsl-file-open-fix/
├── index.js               # Host 插件入口（WSL 检测、shim、TMPDIR 处理）
├── cordis.patch.yml       # bundle patch 条目
├── package.json           # 包元数据与 dsh.bundle.patch 声明
├── locale/
│   ├── en.json            # 插件管理器中的英文标题和说明
│   └── zh.json            # 插件管理器中的中文标题和说明
├── icon.svg               # 插件图标
├── scripts/
│   ├── install.sh         # 安装脚本
│   └── uninstall.sh       # 卸载脚本
├── README.md              # 英文说明
├── README.zh-CN.md        # 中文说明
└── LICENSE                # MIT 许可证
```

## 开发校验

```bash
npm run check      # node --check index.js 与安装脚本语法检查
npm run pack:dry   # 查看 npm 打包文件清单
```

## 许可证

MIT，见 [LICENSE](LICENSE)。

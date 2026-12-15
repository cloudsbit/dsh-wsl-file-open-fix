#!/usr/bin/env bash
set -euo pipefail

PROFILE="${PROFILE:-web}"
PLUGIN_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if ! command -v dsh >/dev/null 2>&1; then
  echo "未找到 dsh 命令，请先安装 DeepSeek Harness。" >&2
  exit 1
fi

echo "安装 dsh-wsl-file-open-fix 到 profile: $PROFILE"
echo "插件目录: $PLUGIN_DIR"

dsh plugin --profile "$PROFILE" add "$PLUGIN_DIR"

cat <<EOF

安装完成。请重启 DSH 使 Host 进程重新应用 PATH 和 TMPDIR：
  sudo systemctl restart dsh-web.service   # 若 DSH 由 systemd 托管
  # 或手动重启 dsh --profile $PROFILE
重启后刷新浏览器页面，再测试“显示文件位置”和“打开方式”。
EOF

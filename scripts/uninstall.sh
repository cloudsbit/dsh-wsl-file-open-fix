#!/usr/bin/env bash
set -euo pipefail

PROFILE="${PROFILE:-web}"

if ! command -v dsh >/dev/null 2>&1; then
  echo "未找到 dsh 命令，请先安装 DeepSeek Harness。" >&2
  exit 1
fi

dsh plugin --profile "$PROFILE" remove dsh-wsl-file-open-fix

cat <<EOF

已从 profile $PROFILE 移除 dsh-wsl-file-open-fix。
请重启 DSH 使 Host 进程恢复原来的 PATH 和 TMPDIR：
  sudo systemctl restart dsh-web.service
  # 或手动重启 dsh --profile $PROFILE
EOF

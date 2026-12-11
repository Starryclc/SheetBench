#!/usr/bin/env bash
# SheetBench - macOS 双击启动脚本
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

PYTHON_BIN=""
for candidate in \
  "$HOME/anaconda3/bin/python" \
  "$HOME/miniconda3/bin/python" \
  "/opt/homebrew/bin/python3" \
  "$(command -v python3 2>/dev/null || true)"; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    if "$candidate" -c "import openpyxl" >/dev/null 2>&1; then
      PYTHON_BIN="$candidate"
      break
    fi
  fi
done

if [ -z "$PYTHON_BIN" ]; then
  echo "未找到带 openpyxl 的 Python 环境，请安装 openpyxl 后运行: python3 server.py"
  read -r -p "按回车键退出..."
  exit 1
fi

echo "Using Python: $PYTHON_BIN"
exec "$PYTHON_BIN" "$SCRIPT_DIR/server.py"

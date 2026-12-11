#!/usr/bin/env bash
# SheetBench - 麒麟 / 通用 Linux 一键启动脚本
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

PYTHON_BIN=""
for candidate in \
  "$HOME/anaconda3/bin/python" \
  "$HOME/miniconda3/bin/python" \
  "/opt/anaconda3/bin/python" \
  "/usr/local/anaconda3/bin/python" \
  "$(command -v python3 2>/dev/null || true)"; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    if "$candidate" -c "import openpyxl" >/dev/null 2>&1; then
      PYTHON_BIN="$candidate"
      break
    fi
  fi
done

if [ -z "$PYTHON_BIN" ]; then
  echo "========================================================"
  echo "未找到带 openpyxl 的 Python 环境。"
  echo "请先安装 openpyxl（pip install openpyxl）或激活 Anaconda 环境后运行："
  echo "  python server.py"
  echo "========================================================"
  read -r -p "按回车键退出..."
  exit 1
fi

echo "Using Python: $PYTHON_BIN"
exec "$PYTHON_BIN" "$SCRIPT_DIR/server.py"

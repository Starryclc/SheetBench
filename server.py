#!/usr/bin/env python3
"""
SheetBench - 零依赖本地多报表查询与对比 HTTP 服务
仅使用 Python 标准库（http.server.ThreadingHTTPServer）+ excel_engine（openpyxl）。
兼容麒麟 / 通用 Linux、macOS 与 Windows。
"""

from __future__ import annotations

import os
import json
import time
import platform
import argparse
import threading
import subprocess
import webbrowser
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from excel_engine import ReportEngine, TOOL_DIR, load_example_config

STATIC_DIR = TOOL_DIR / "static"
ENGINE = ReportEngine()

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}


def open_in_os(target: Path, reveal_folder: bool = False) -> tuple[bool, str]:
    system = platform.system().lower()
    try:
        if system == "darwin":
            cmd = ["open", "-R", str(target)] if reveal_folder else ["open", str(target)]
            subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        elif system == "windows":
            if reveal_folder:
                subprocess.Popen(["explorer", "/select,", str(target)])
            else:
                os.startfile(str(target))  # type: ignore[attr-defined]
        else:
            path_to_open = str(target.parent if reveal_folder else target)
            subprocess.Popen(["xdg-open", path_to_open], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return True, ""
    except Exception as exc:
        return False, str(exc)


class ReportRequestHandler(BaseHTTPRequestHandler):
    server_version = "SheetBench/1.0"

    def log_message(self, format: str, *args) -> None:
        if args and len(args) >= 2 and str(args[1]).startswith(("4", "5")):
            super().log_message(format, *args)

    def _send_json(self, payload: dict, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def _serve_static(self, req_path: str) -> None:
        rel = "index.html" if req_path in ("/", "") else req_path.lstrip("/")
        target = (STATIC_DIR / rel).resolve()
        if STATIC_DIR.resolve() not in target.parents and target != STATIC_DIR.resolve():
            self.send_error(HTTPStatus.FORBIDDEN, "Forbidden")
            return
        if not target.exists() or not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "Not Found")
            return
        data = target.read_bytes()
        ctype = CONTENT_TYPES.get(target.suffix.lower(), "application/octet-stream")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        try:
            if path == "/api/health":
                self._send_json({"ok": True, "platform": platform.system(), "python": platform.python_version()})
                return

            if path == "/api/config":
                self._send_json({
                    "ok": True,
                    "config": ENGINE.config,
                    "resolved_data_root": str(ENGINE.get_data_root()),
                    "all_subfolders": ENGINE.list_all_subfolders(),
                })
                return

            if path == "/api/config/example":
                self._send_json({"ok": True, "example": load_example_config()})
                return

            if path == "/api/catalog":
                force = qs.get("refresh", ["0"])[0] in ("1", "true", "yes")
                catalog = ENGINE.build_catalog(force=force)
                self._send_json({"ok": True, "catalog": catalog})
                return

            if path == "/api/sheet":
                rel_path = qs.get("path", [""])[0]
                sheet_name = qs.get("sheet", [None])[0]
                if not rel_path:
                    self._send_json({"ok": False, "error": "缺少参数 path"}, HTTPStatus.BAD_REQUEST)
                    return
                sheet_data = ENGINE.parse_sheet(rel_path, sheet_name)
                self._send_json({"ok": True, "sheet": sheet_data})
                return

            self._serve_static(path)
        except PermissionError as e:
            self._send_json({"ok": False, "error": str(e)}, HTTPStatus.FORBIDDEN)
        except FileNotFoundError as e:
            self._send_json({"ok": False, "error": str(e)}, HTTPStatus.NOT_FOUND)
        except Exception as e:
            self._send_json({"ok": False, "error": f"服务处理异常: {e}"}, HTTPStatus.INTERNAL_SERVER_ERROR)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        try:
            body = self._read_json_body()

            if path == "/api/config":
                replace_all = bool(body.pop("_replace_all", False))
                updated = ENGINE.reload_config(body, replace_all=replace_all)
                catalog = ENGINE.build_catalog(force=True)
                self._send_json({
                    "ok": True,
                    "config": updated,
                    "resolved_data_root": str(ENGINE.get_data_root()),
                    "all_subfolders": ENGINE.list_all_subfolders(),
                    "catalog": catalog,
                })
                return

            if path == "/api/search":
                keyword = str(body.get("keyword", "")).strip()
                targets = body.get("targets", [])
                hits = ENGINE.search_in_targets(keyword, targets)
                self._send_json({"ok": True, "hits": hits, "count": len(hits)})
                return

            if path == "/api/open-file":
                rel_path = str(body.get("path", "")).strip()
                reveal = bool(body.get("reveal", False))
                if not rel_path:
                    self._send_json({"ok": False, "error": "缺少文件路径"}, HTTPStatus.BAD_REQUEST)
                    return
                target = ENGINE.safe_resolve_file(rel_path)
                ok, err = open_in_os(target, reveal_folder=reveal)
                if ok:
                    self._send_json({"ok": True, "opened": str(target)})
                else:
                    self._send_json({"ok": False, "error": f"唤起系统程序失败: {err}"}, HTTPStatus.INTERNAL_SERVER_ERROR)
                return

            self._send_json({"ok": False, "error": "未知接口"}, HTTPStatus.NOT_FOUND)
        except (ValueError, json.JSONDecodeError) as e:
            self._send_json({"ok": False, "error": f"配置校验失败: {e}"}, HTTPStatus.BAD_REQUEST)
        except PermissionError as e:
            self._send_json({"ok": False, "error": str(e)}, HTTPStatus.FORBIDDEN)
        except FileNotFoundError as e:
            self._send_json({"ok": False, "error": str(e)}, HTTPStatus.NOT_FOUND)
        except Exception as e:
            self._send_json({"ok": False, "error": f"服务处理异常: {e}"}, HTTPStatus.INTERNAL_SERVER_ERROR)


def run_server(host: str, port: int, open_browser: bool = True) -> None:
    httpd = ThreadingHTTPServer((host, port), ReportRequestHandler)
    url = f"http://{host}:{port}"
    print("=" * 56)
    print("  SheetBench 本地多报表查询与对比工作台已启动")
    print(f"  访问地址: {url}")
    print(f"  数据目录: {ENGINE.get_data_root()}")
    allowed = ENGINE.config.get("allowed_folders", [])
    print(f"  扫描范围: {', '.join(allowed) if allowed else '自动扫描全部子目录'}")
    print("  按 Ctrl+C 可停止服务")
    print("=" * 56)

    if open_browser:
        def _open():
            time.sleep(0.6)
            webbrowser.open(url)
        threading.Thread(target=_open, daemon=True).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n正在关闭服务...")
    finally:
        httpd.server_close()


def main() -> None:
    parser = argparse.ArgumentParser(description="SheetBench 本地多报表查询与对比工作台")
    parser.add_argument("--host", default=ENGINE.config.get("host", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(ENGINE.config.get("port", 8765)))
    parser.add_argument("--no-browser", action="store_true", help="启动时不自动打开浏览器")
    args = parser.parse_args()
    run_server(args.host, args.port, open_browser=not args.no_browser)


if __name__ == "__main__":
    main()

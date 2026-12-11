#!/usr/bin/env python3
"""
SheetBench - 通用本地多报表索引与 Excel 解析引擎（零数据库、仅依赖标准库 + openpyxl）

完全配置驱动，无任何业务硬编码。规则按三级优先级合并：
  全局默认 (parser / date_patterns) -> 文件夹规则 (folder_rules) -> 单文件特例规则 (file_rules)

内置 4 种通用 Sheet 读取策略：
  1. all_sheets: 读取全部工作表（支持 preferred_sheets 排序及 include_sheets / exclude_sheets 过滤）
  2. first_sheet_only: 仅读取第一张工作表
  3. selected_sheets: 仅读取 include_sheets / preferred_sheets 匹配的工作表
  4. latest_file_multi_period: 单文件含多个历史期 Sheet 的滚动台账聚合，按年或全局取最新文件，
     并保留所有历史原始文件作为可切换版本
"""

from __future__ import annotations

import re
import copy
import json
import math
import shutil
import fnmatch
import datetime
from collections import OrderedDict
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import openpyxl
from openpyxl.utils import get_column_letter, column_index_from_string

TOOL_DIR = Path(__file__).resolve().parent
CONFIG_PATH = TOOL_DIR / "config.json"
EXAMPLE_CONFIG_PATH = TOOL_DIR / "config.example.json"

VALID_STRATEGIES = (
    "all_sheets",
    "first_sheet_only",
    "selected_sheets",
    "latest_file_multi_period",
)
VALID_GROUP_BY = ("year", "all")

DEFAULT_DATE_PATTERNS: List[str] = [
    r"[（(]\s*(?P<year>(?:19|20)\d{2})\s*年\s*(?P<month>\d{1,2})\s*月末?\s*[）)]",
    r"[-_](?P<year>(?:19|20)\d{2})(?P<month>0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:\D|$)",
    r"(?P<year>(?:19|20)\d{2})\s*年\s*(?P<month>\d{1,2})\s*月",
    r"(?P<year>(?:19|20)\d{2})[-._](?P<month>0[1-9]|1[0-2])(?:\D|$)",
    r"(?<!\d)(?P<year>(?:19|20)\d{2})(?P<month>0[1-9]|1[0-2])(?!\d)",
]

DEFAULT_PERIOD_SHEET_PATTERN = r"^\s*(?P<year>(?:19|20)\d{2})(?P<month>0[1-9]|1[0-2])\s*$"

DEFAULT_CONFIG: Dict[str, Any] = {
    "data_root": "./demo_data",
    "host": "127.0.0.1",
    "port": 8765,
    "allowed_folders": [],
    "parser": {
        "max_rows": 100,
        "max_cols": 50,
        "skip_hidden_rows": True,
        "skip_hidden_cols": True,
        "total_row_keywords": ["合计", "总计", "小计", "汇总", "Total", "TOTAL"],
    },
    "date_patterns": list(DEFAULT_DATE_PATTERNS),
    "folder_rules": {},
    "file_rules": [],
}

# 文本格式存储的数字/百分比识别正则
RE_TEXT_PCT = re.compile(r"^([+-]?)\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*%$")
RE_TEXT_PAREN_NUM = re.compile(r"^\(\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*\)$")
RE_TEXT_NUM = re.compile(r"^([+-]?)\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)$")
RE_LEADING_ZERO_CODE = re.compile(r"^0\d+$")


def _merge_config_defaults(raw: Dict[str, Any]) -> Dict[str, Any]:
    cfg = copy.deepcopy(DEFAULT_CONFIG)
    if not isinstance(raw, dict):
        return cfg

    for k in ("data_root", "host", "port", "allowed_folders", "date_patterns", "folder_rules", "file_rules"):
        if k in raw:
            cfg[k] = raw[k]

    # 兼容旧版顶层 max_rows / max_cols 字段
    parser_in = raw.get("parser", {})
    if isinstance(parser_in, dict):
        cfg["parser"].update(parser_in)
    if "max_rows" in raw and "max_rows" not in parser_in:
        cfg["parser"]["max_rows"] = raw["max_rows"]
    if "max_cols" in raw and "max_cols" not in parser_in:
        cfg["parser"]["max_cols"] = raw["max_cols"]

    # 兼容旧版 rules 字段名
    if "rules" in raw and "folder_rules" not in raw and isinstance(raw["rules"], dict):
        cfg["folder_rules"] = raw["rules"]

    return cfg


def validate_config(cfg: Any) -> Dict[str, Any]:
    """校验配置合法性，返回规范化配置；不合法时抛出 ValueError。"""
    if not isinstance(cfg, dict):
        raise ValueError("配置必须是 JSON 对象")

    norm = _merge_config_defaults(cfg)

    if not isinstance(norm.get("data_root"), str) or not norm["data_root"].strip():
        raise ValueError("data_root 必须是非空字符串")
    norm["data_root"] = norm["data_root"].strip()

    try:
        port = int(norm.get("port", 8765))
        if not (1 <= port <= 65535):
            raise ValueError()
        norm["port"] = port
    except Exception:
        raise ValueError("port 必须是 1 到 65535 之间的整数")

    if not isinstance(norm.get("allowed_folders"), list):
        raise ValueError("allowed_folders 必须是字符串数组")
    norm["allowed_folders"] = [str(x).strip() for x in norm["allowed_folders"] if str(x).strip()]

    parser = norm.get("parser")
    if not isinstance(parser, dict):
        raise ValueError("parser 必须是对象")
    try:
        max_rows = int(parser.get("max_rows", 100))
        max_cols = int(parser.get("max_cols", 50))
        if not (10 <= max_rows <= 10000) or not (5 <= max_cols <= 500):
            raise ValueError()
        parser["max_rows"] = max_rows
        parser["max_cols"] = max_cols
    except Exception:
        raise ValueError("parser.max_rows 需在 10~10000 之间，parser.max_cols 需在 5~500 之间")

    parser["skip_hidden_rows"] = bool(parser.get("skip_hidden_rows", True))
    parser["skip_hidden_cols"] = bool(parser.get("skip_hidden_cols", True))
    kw_list = parser.get("total_row_keywords", [])
    if not isinstance(kw_list, list):
        raise ValueError("parser.total_row_keywords 必须是字符串数组")
    parser["total_row_keywords"] = [str(x).strip() for x in kw_list if str(x).strip()]

    # 校验全局日期正则
    date_patterns = norm.get("date_patterns", [])
    if not isinstance(date_patterns, list):
        raise ValueError("date_patterns 必须是正则表达式数组")
    for idx, pat in enumerate(date_patterns):
        try:
            re.compile(str(pat))
        except re.error as exc:
            raise ValueError(f"date_patterns[{idx}] 正则语法错误: {exc}")

    def _validate_rule(rule: Any, label: str) -> Dict[str, Any]:
        if not isinstance(rule, dict):
            raise ValueError(f"{label} 必须是对象")
        out = copy.deepcopy(rule)
        strat = out.get("strategy", "all_sheets")
        if strat == "peer_latest_per_year":
            strat = "latest_file_multi_period"
        if strat not in VALID_STRATEGIES:
            raise ValueError(f"{label}.strategy 无效: {strat}（可选: {', '.join(VALID_STRATEGIES)}）")
        out["strategy"] = strat

        if "group_by" in out and out["group_by"] not in VALID_GROUP_BY:
            raise ValueError(f"{label}.group_by 必须是 year 或 all")

        if "period_sheet_pattern" in out and out["period_sheet_pattern"]:
            try:
                re.compile(str(out["period_sheet_pattern"]))
            except re.error as exc:
                raise ValueError(f"{label}.period_sheet_pattern 正则错误: {exc}")

        if "date_patterns" in out:
            if not isinstance(out["date_patterns"], list):
                raise ValueError(f"{label}.date_patterns 必须是数组")
            for p in out["date_patterns"]:
                try:
                    re.compile(str(p))
                except re.error as exc:
                    raise ValueError(f"{label}.date_patterns 正则错误: {exc}")

        for list_field in ("preferred_sheets", "include_sheets", "exclude_sheets"):
            if list_field in out:
                if not isinstance(out[list_field], list):
                    raise ValueError(f"{label}.{list_field} 必须是字符串数组")
                cleaned = [str(x).strip() for x in out[list_field] if str(x).strip()]
                if list_field in ("include_sheets", "exclude_sheets"):
                    for p in cleaned:
                        try:
                            re.compile(p)
                        except re.error as exc:
                            raise ValueError(f"{label}.{list_field} 正则 '{p}' 错误: {exc}")
                out[list_field] = cleaned
        return out

    folder_rules = norm.get("folder_rules", {})
    if not isinstance(folder_rules, dict):
        raise ValueError("folder_rules 必须是对象")
    cleaned_folder_rules: Dict[str, Any] = {}
    for fname, r in folder_rules.items():
        cleaned_folder_rules[str(fname).strip()] = _validate_rule(r, f"folder_rules.{fname}")
    norm["folder_rules"] = cleaned_folder_rules

    file_rules = norm.get("file_rules", [])
    if not isinstance(file_rules, list):
        raise ValueError("file_rules 必须是数组")
    cleaned_file_rules: List[Dict[str, Any]] = []
    for idx, r in enumerate(file_rules):
        vr = _validate_rule(r, f"file_rules[{idx}]")
        if not isinstance(vr.get("pattern"), str) or not vr["pattern"].strip():
            raise ValueError(f"file_rules[{idx}].pattern 必须是非空通配符字符串")
        vr["pattern"] = vr["pattern"].strip()
        cleaned_file_rules.append(vr)
    norm["file_rules"] = cleaned_file_rules

    return norm


def ensure_config_exists() -> None:
    if not CONFIG_PATH.exists() and EXAMPLE_CONFIG_PATH.exists():
        try:
            shutil.copyfile(EXAMPLE_CONFIG_PATH, CONFIG_PATH)
        except Exception:
            pass


def load_example_config() -> Dict[str, Any]:
    if EXAMPLE_CONFIG_PATH.exists():
        try:
            with open(EXAMPLE_CONFIG_PATH, "r", encoding="utf-8") as f:
                return validate_config(json.load(f))
        except Exception:
            pass
    return copy.deepcopy(DEFAULT_CONFIG)


def load_config() -> Dict[str, Any]:
    ensure_config_exists()
    if CONFIG_PATH.exists():
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                return validate_config(json.load(f))
        except Exception:
            pass
    return load_example_config()


def save_config(new_cfg: Dict[str, Any], replace_all: bool = False) -> Dict[str, Any]:
    if replace_all:
        merged = validate_config(new_cfg)
    else:
        base = load_config()
        base.update(new_cfg)
        merged = validate_config(base)
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(merged, f, ensure_ascii=False, indent=2)
    return merged


def resolve_data_root(cfg: Dict[str, Any]) -> Path:
    raw = cfg.get("data_root", "./demo_data")
    p = Path(raw).expanduser()
    if not p.is_absolute():
        p = (TOOL_DIR / p).resolve()
    else:
        p = p.resolve()
    return p


def _match_year_month_patterns(text: str, patterns: List[str]) -> Optional[Tuple[int, int]]:
    for pat in patterns:
        try:
            m = re.search(pat, text)
        except re.error:
            continue
        if not m:
            continue
        gd = m.groupdict()
        try:
            if "year" in gd and "month" in gd and gd["year"] and gd["month"]:
                y, mo = int(gd["year"]), int(gd["month"])
            else:
                y, mo = int(m.group(1)), int(m.group(2))
        except Exception:
            continue
        if 1990 <= y <= 2100 and 1 <= mo <= 12:
            return y, mo
    return None


def _get_sheet_names_fast(filepath: Path) -> List[str]:
    """轻量读取工作簿的 Sheet 名称列表（不解析单元格数据）。"""
    wb = openpyxl.load_workbook(filepath, read_only=True, data_only=True)
    try:
        return list(wb.sheetnames)
    finally:
        wb.close()


def _parse_text_numeric(text: str) -> Tuple[Optional[float], bool]:
    """识别以文本格式存储的数值或百分比，返回 (raw_float_or_None, is_percent)。"""
    cleaned = text.replace("\u3000", " ").replace("\xa0", " ").strip()
    if not cleaned:
        return None, False

    m_pct = RE_TEXT_PCT.match(cleaned)
    if m_pct:
        sign = -1.0 if m_pct.group(1) == "-" else 1.0
        num = float(m_pct.group(2).replace(",", ""))
        return sign * num / 100.0, True

    m_paren = RE_TEXT_PAREN_NUM.match(cleaned)
    if m_paren:
        num = float(m_paren.group(1).replace(",", ""))
        return -num, False

    m_num = RE_TEXT_NUM.match(cleaned)
    if m_num:
        raw_digits = m_num.group(2)
        if RE_LEADING_ZERO_CODE.match(raw_digits):
            return None, False
        sign = -1.0 if m_num.group(1) == "-" else 1.0
        num = float(raw_digits.replace(",", ""))
        return sign * num, False

    return None, False


def _format_cell_value(val: Any, number_format: Optional[str]) -> Tuple[str, Optional[float], bool]:
    if val is None:
        return "", None, False
    if isinstance(val, bool):
        return ("是" if val else "否"), None, False
    if isinstance(val, (datetime.datetime, datetime.date)):
        if isinstance(val, datetime.datetime) and (val.hour or val.minute or val.second):
            return val.strftime("%Y-%m-%d %H:%M"), None, False
        return val.strftime("%Y-%m-%d"), None, False
    if isinstance(val, (int, float)):
        if math.isnan(val) or math.isinf(val):
            return "", None, False
        fmt = (number_format or "").strip()
        is_pct = "%" in fmt
        if is_pct:
            m = re.search(r"\.(0+)", fmt)
            dec = len(m.group(1)) if m else (0 if re.search(r"0%", fmt) else 2)
            dec = min(dec, 4)
            return f"{val * 100:.{dec}f}%", float(val), True

        has_comma = "," in fmt
        m = re.search(r"\.(0+)", fmt)
        if m:
            dec = min(len(m.group(1)), 4)
            text = f"{val:,.{dec}f}" if has_comma else f"{val:.{dec}f}"
        elif fmt in ("0", "#,##0", "#,##0;-#,##0", "#,##0;(#,##0)"):
            text = f"{round(val):,}" if has_comma else f"{round(val)}"
        else:
            if float(val).is_integer():
                text = f"{int(val):,}" if abs(val) >= 1000 else str(int(val))
            else:
                text = f"{val:,.2f}"
        return text, float(val), False

    text = str(val).strip()
    raw_num, is_pct = _parse_text_numeric(text)
    return text, raw_num, is_pct


def _collect_hidden_cols(ws, max_col: int) -> Set[int]:
    hidden: Set[int] = set()
    for key, dim in ws.column_dimensions.items():
        if not dim.hidden:
            continue
        c_min = dim.min
        c_max = dim.max
        if c_min is None or c_max is None:
            try:
                idx = column_index_from_string(key)
                if 1 <= idx <= max_col:
                    hidden.add(idx)
            except Exception:
                pass
        else:
            for c in range(max(1, c_min), min(max_col, c_max) + 1):
                hidden.add(c)
    return hidden


def _matches_any_pattern(name: str, patterns: List[str]) -> bool:
    for pat in patterns:
        if name == pat:
            return True
        try:
            if re.search(pat, name):
                return True
        except re.error:
            pass
    return False


class ReportEngine:
    """线程友好的通用本地报表索引与解析引擎（带内存 LRU 缓存）。"""

    def __init__(self) -> None:
        self.config: Dict[str, Any] = load_config()
        self._sheet_names_cache: Dict[Tuple[str, float], List[str]] = {}
        self._sheet_data_cache: OrderedDict[Tuple[str, float, str], Dict[str, Any]] = OrderedDict()
        self._max_sheet_cache = 48
        self._catalog_cache: Optional[Dict[str, Any]] = None

    def reload_config(self, new_cfg: Optional[Dict[str, Any]] = None, replace_all: bool = False) -> Dict[str, Any]:
        if new_cfg is not None:
            self.config = save_config(new_cfg, replace_all=replace_all)
        else:
            self.config = load_config()
        self._catalog_cache = None
        self._sheet_data_cache.clear()
        return self.config

    def invalidate_catalog(self) -> None:
        self._catalog_cache = None

    def get_data_root(self) -> Path:
        return resolve_data_root(self.config)

    def _cached_sheet_names(self, filepath: Path) -> List[str]:
        mtime = filepath.stat().st_mtime
        key = (str(filepath), mtime)
        if key not in self._sheet_names_cache:
            self._sheet_names_cache[key] = _get_sheet_names_fast(filepath)
        return self._sheet_names_cache[key]

    def _rel_path(self, filepath: Path, root: Path) -> str:
        return filepath.resolve().relative_to(root.resolve()).as_posix()

    def safe_resolve_file(self, rel_path: str) -> Path:
        root = self.get_data_root()
        target = (root / rel_path).resolve()
        if root not in target.parents and target != root:
            raise PermissionError("非法路径访问")
        if not target.exists() or not target.is_file():
            raise FileNotFoundError(f"文件不存在: {rel_path}")
        return target

    def list_all_subfolders(self) -> List[str]:
        root = self.get_data_root()
        if not root.exists() or not root.is_dir():
            return []
        return sorted(
            [p.name for p in root.iterdir() if p.is_dir() and not p.name.startswith(".")]
        )

    def _effective_rule_for_file(self, folder_rule: Dict[str, Any], filepath: Path, rel_path: str) -> Dict[str, Any]:
        """合并文件夹规则与命中的单文件特例规则（file_rules 优先级最高）。"""
        eff = copy.deepcopy(folder_rule)
        for fr in self.config.get("file_rules", []):
            pat = fr.get("pattern", "")
            if not pat:
                continue
            if fnmatch.fnmatch(filepath.name, pat) or fnmatch.fnmatch(rel_path, pat):
                for k, v in fr.items():
                    if k != "pattern":
                        eff[k] = copy.deepcopy(v)
        return eff

    def _extract_file_ym(self, filepath: Path, rule: Dict[str, Any]) -> Optional[Tuple[int, int]]:
        patterns: List[str] = []
        if rule.get("date_patterns"):
            patterns.extend(rule["date_patterns"])
        patterns.extend(self.config.get("date_patterns", DEFAULT_DATE_PATTERNS))
        return _match_year_month_patterns(filepath.stem, patterns)

    def _filter_sheets_by_rule(self, all_sheets: List[str], rule: Dict[str, Any]) -> List[str]:
        if not all_sheets:
            return []
        strategy = rule.get("strategy", "all_sheets")
        if strategy == "first_sheet_only":
            return [all_sheets[0]]

        include_pats = rule.get("include_sheets", [])
        exclude_pats = rule.get("exclude_sheets", [])
        preferred = rule.get("preferred_sheets", [])

        if strategy == "selected_sheets":
            if include_pats:
                picked = [s for s in all_sheets if _matches_any_pattern(s, include_pats)]
            elif preferred:
                picked = [s for s in preferred if s in all_sheets]
            else:
                picked = list(all_sheets)
        else:
            picked = list(all_sheets)
            if include_pats:
                picked = [s for s in picked if _matches_any_pattern(s, include_pats)]

        if exclude_pats:
            picked = [s for s in picked if not _matches_any_pattern(s, exclude_pats)]

        if preferred and picked:
            ordered = [s for s in preferred if s in picked]
            rest = [s for s in picked if s not in ordered]
            picked = ordered + rest

        return picked if picked else [all_sheets[0]]

    def _scan_folder_files(self, folder_path: Path, rule: Dict[str, Any]) -> List[Path]:
        recursive = bool(rule.get("recursive", False))
        file_glob = rule.get("file_glob", "*.xlsx") or "*.xlsx"
        iterator = folder_path.rglob("*") if recursive else folder_path.iterdir()
        found: List[Path] = []
        for p in iterator:
            if not p.is_file():
                continue
            if p.name.startswith("~$") or p.name.startswith("."):
                continue
            if p.suffix.lower() != ".xlsx":
                continue
            if not fnmatch.fnmatch(p.name, file_glob):
                continue
            found.append(p)
        found.sort()
        return found

    def build_catalog(self, force: bool = False) -> Dict[str, Any]:
        if self._catalog_cache is not None and not force:
            return self._catalog_cache

        root = self.get_data_root()
        all_subs = self.list_all_subfolders()
        allowed = self.config.get("allowed_folders", [])
        target_folders = allowed if allowed else all_subs
        folder_rules = self.config.get("folder_rules", {})

        categories: List[Dict[str, Any]] = []
        all_ym_set = set()
        all_years_set = set()

        for folder_name in target_folders:
            folder_path = root / folder_name
            folder_rule = folder_rules.get(folder_name, {"strategy": "all_sheets"})
            strategy = folder_rule.get("strategy", "all_sheets")

            if not folder_path.exists() or not folder_path.is_dir():
                categories.append({
                    "name": folder_name,
                    "strategy": strategy,
                    "exists": False,
                    "entries": [],
                    "years": [],
                    "months": [],
                })
                continue

            xlsx_files = self._scan_folder_files(folder_path, folder_rule)

            # 拆分：走 multi_period 聚合的文件 vs 走常规/单文件覆盖规则的文件
            multi_period_files: List[Tuple[Path, Dict[str, Any]]] = []
            standard_files: List[Tuple[Path, Dict[str, Any]]] = []

            for fp in xlsx_files:
                rel = self._rel_path(fp, root)
                eff_rule = self._effective_rule_for_file(folder_rule, fp, rel)
                if eff_rule.get("strategy") == "latest_file_multi_period":
                    multi_period_files.append((fp, eff_rule))
                else:
                    standard_files.append((fp, eff_rule))

            entries: List[Dict[str, Any]] = []
            if multi_period_files:
                entries.extend(self._index_multi_period_files(multi_period_files, root, folder_name, folder_rule))
            if standard_files:
                entries.extend(self._index_standard_files(standard_files, root, folder_name))

            # 去重合并（按 id，若有同名期次优先保留单文件特例或最新文件）
            dedup_map: Dict[str, Dict[str, Any]] = {}
            for e in entries:
                dedup_map[e["id"]] = e
            final_entries = sorted(
                dedup_map.values(),
                key=lambda x: (x["year"], x["month"], x["file_name"]),
                reverse=True,
            )

            years = sorted({e["year"] for e in final_entries}, reverse=True)
            months = sorted({e["month"] for e in final_entries})
            for e in final_entries:
                all_ym_set.add(e["ym"])
                all_years_set.add(e["year"])

            categories.append({
                "name": folder_name,
                "strategy": strategy,
                "exists": True,
                "entries": final_entries,
                "years": years,
                "months": months,
            })

        catalog = {
            "data_root": str(root),
            "data_root_exists": root.exists(),
            "all_subfolders": all_subs,
            "allowed_folders": allowed,
            "categories": categories,
            "all_yms": sorted(all_ym_set, reverse=True),
            "all_years": sorted(all_years_set, reverse=True),
        }
        self._catalog_cache = catalog
        return catalog

    def _index_standard_files(
        self,
        file_pairs: List[Tuple[Path, Dict[str, Any]]],
        root: Path,
        category: str,
    ) -> List[Dict[str, Any]]:
        entries: List[Dict[str, Any]] = []
        for fp, rule in file_pairs:
            ym_tuple = self._extract_file_ym(fp, rule)
            if not ym_tuple:
                continue
            y, m = ym_tuple
            try:
                all_sheets = self._cached_sheet_names(fp)
            except Exception:
                all_sheets = []
            if not all_sheets:
                continue

            visible_sheets = self._filter_sheets_by_rule(all_sheets, rule)
            rel = self._rel_path(fp, root)
            entries.append({
                "id": f"{category}::{y:04d}-{m:02d}",
                "category": category,
                "year": y,
                "month": m,
                "ym": f"{y:04d}-{m:02d}",
                "label": f"{y}年{m:02d}月",
                "file_name": fp.name,
                "rel_path": rel,
                "default_sheet": visible_sheets[0],
                "sheets": visible_sheets,
                "total_sheet_count": len(all_sheets),
                "versions": [
                    {
                        "label": fp.name,
                        "rel_path": rel,
                        "sheet": visible_sheets[0],
                        "is_default": True,
                    }
                ],
            })
        return entries

    def _index_multi_period_files(
        self,
        file_pairs: List[Tuple[Path, Dict[str, Any]]],
        root: Path,
        category: str,
        folder_rule: Dict[str, Any],
    ) -> List[Dict[str, Any]]:
        """
        通用「单文件含多历史期 Sheet」聚合索引：
        - group_by == "year" 时每年仅预读最新 1 个文件的 Sheet 列表；group_by == "all" 时仅预读最新 1 个文件
        - 其余历史旧文件不预打开，仅按文件名登记为对应月份可切换的原始版本
        """
        parsed_files: List[Tuple[int, int, Path, Dict[str, Any]]] = []
        for fp, rule in file_pairs:
            ym_tuple = self._extract_file_ym(fp, rule)
            if ym_tuple:
                parsed_files.append((ym_tuple[0], ym_tuple[1], fp, rule))

        if not parsed_files:
            return []

        group_by = folder_rule.get("group_by", "year")
        period_pat = folder_rule.get("period_sheet_pattern") or DEFAULT_PERIOD_SHEET_PATTERN

        # 选择需要预读 Sheet 列表的代表文件
        primary_files: List[Tuple[int, int, Path, Dict[str, Any]]] = []
        primary_paths: Set[Path] = set()

        if group_by == "all":
            parsed_files.sort(key=lambda t: (t[0], t[1], t[2].name), reverse=True)
            primary_files = [parsed_files[0]]
            primary_paths.add(parsed_files[0][2])
        else:
            by_year: Dict[int, List[Tuple[int, int, Path, Dict[str, Any]]]] = {}
            for item in parsed_files:
                by_year.setdefault(item[0], []).append(item)
            for y in sorted(by_year.keys(), reverse=True):
                by_year[y].sort(key=lambda t: (t[1], t[2].name), reverse=True)
                best = by_year[y][0]
                primary_files.append(best)
                primary_paths.add(best[2])

        ym_map: Dict[Tuple[int, int], Dict[str, Any]] = {}

        # 1. 预读代表文件的 Sheet 列表
        for fy, fm, fp, rule in primary_files:
            rel = self._rel_path(fp, root)
            pat = rule.get("period_sheet_pattern") or period_pat
            try:
                sheets = self._cached_sheet_names(fp)
            except Exception:
                sheets = []

            for sh in sheets:
                matched = _match_year_month_patterns(sh, [pat])
                if not matched:
                    continue
                sy, sm = matched
                key = (sy, sm)
                is_same_year = (sy == fy)
                ver_item = {
                    "label": f"{fy}年{fm:02d}月末 [页:{sh}]" + (" · 最新" if is_same_year else " · 跨年"),
                    "rel_path": rel,
                    "sheet": sh,
                    "file_year": fy,
                    "file_month": fm,
                    "is_same_year": is_same_year,
                    "is_default": False,
                }
                ym_map.setdefault(key, {"versions": []})["versions"].append(ver_item)

        # 2. 其余历史文件按命名登记为当月原始版本（不预打开，零 I/O）
        for fy, fm, fp, _rule in parsed_files:
            if fp in primary_paths:
                continue
            rel = self._rel_path(fp, root)
            target_key = (fy, fm)
            sh_guess = f"{fy:04d}{fm:02d}"
            ver_item = {
                "label": f"{fy}年{fm:02d}月末 [原始版本]",
                "rel_path": rel,
                "sheet": sh_guess,
                "file_year": fy,
                "file_month": fm,
                "is_same_year": True,
                "is_default": False,
            }
            ym_map.setdefault(target_key, {"versions": []})["versions"].append(ver_item)

        entries: List[Dict[str, Any]] = []
        for (sy, sm), info in ym_map.items():
            versions = info["versions"]
            versions.sort(
                key=lambda v: (
                    1 if v["is_same_year"] else 0,
                    v["file_year"],
                    v["file_month"],
                ),
                reverse=True,
            )
            deduped = []
            seen = set()
            for v in versions:
                sig = (v["rel_path"], v["sheet"])
                if sig not in seen:
                    seen.add(sig)
                    deduped.append(v)
            deduped[0]["is_default"] = True
            primary = deduped[0]

            entries.append({
                "id": f"{category}::{sy:04d}-{sm:02d}",
                "category": category,
                "year": sy,
                "month": sm,
                "ym": f"{sy:04d}-{sm:02d}",
                "label": f"{sy}年{sm:02d}月",
                "file_name": Path(primary["rel_path"]).name,
                "rel_path": primary["rel_path"],
                "default_sheet": primary["sheet"],
                "sheets": [primary["sheet"]],
                "total_sheet_count": 1,
                "versions": [
                    {
                        "label": v["label"],
                        "rel_path": v["rel_path"],
                        "sheet": v["sheet"],
                        "is_default": v["is_default"],
                    }
                    for v in deduped
                ],
            })
        return entries

    def parse_sheet(self, rel_path: str, sheet_name: Optional[str] = None) -> Dict[str, Any]:
        """按需解析单个 Sheet：按配置跳过隐藏行列、重算合并单元格、支持文本数字与单 Sheet 多小表分块。"""
        fp = self.safe_resolve_file(rel_path)
        mtime = fp.stat().st_mtime
        cache_key = (str(fp), mtime, sheet_name or "__FIRST__")

        if cache_key in self._sheet_data_cache:
            self._sheet_data_cache.move_to_end(cache_key)
            return self._sheet_data_cache[cache_key]

        parser_cfg = self.config.get("parser", DEFAULT_CONFIG["parser"])
        max_rows_limit = max(10, int(parser_cfg.get("max_rows", 100)))
        max_cols_limit = max(5, int(parser_cfg.get("max_cols", 50)))
        skip_hidden_rows = bool(parser_cfg.get("skip_hidden_rows", True))
        skip_hidden_cols = bool(parser_cfg.get("skip_hidden_cols", True))
        total_keywords = tuple(parser_cfg.get("total_row_keywords", DEFAULT_CONFIG["parser"]["total_row_keywords"]))

        wb = openpyxl.load_workbook(fp, data_only=True)
        try:
            all_sheets = list(wb.sheetnames)
            if not all_sheets:
                raise ValueError("工作簿中没有工作表")
            actual_sheet = sheet_name if (sheet_name and sheet_name in all_sheets) else all_sheets[0]
            ws = wb[actual_sheet]

            scan_max_row = min(ws.max_row or 0, max_rows_limit)
            scan_max_col = min(ws.max_column or 0, max_cols_limit)

            hidden_cols = _collect_hidden_cols(ws, scan_max_col) if skip_hidden_cols else set()
            visible_rows: List[int] = [
                r for r in range(1, scan_max_row + 1)
                if not (skip_hidden_rows and r in ws.row_dimensions and ws.row_dimensions[r].hidden)
            ]
            visible_cols: List[int] = [
                c for c in range(1, scan_max_col + 1)
                if c not in hidden_cols
            ]

            if not visible_rows or not visible_cols:
                result = self._empty_sheet_result(rel_path, fp.name, actual_sheet)
            else:
                merge_anchors: Dict[Tuple[int, int], Tuple[int, int, int, int]] = {}
                hidden_by_merge: Set[Tuple[int, int]] = set()
                for mr in ws.merged_cells.ranges:
                    if mr.min_row > scan_max_row or mr.min_col > scan_max_col:
                        continue
                    vr = [r for r in visible_rows if mr.min_row <= r <= mr.max_row]
                    vc = [c for c in visible_cols if mr.min_col <= c <= mr.max_col]
                    if not vr or not vc:
                        continue
                    anchor = (vr[0], vc[0])
                    merge_anchors[anchor] = (len(vr), len(vc), mr.min_row, mr.min_col)
                    for rr in vr:
                        for cc in vc:
                            if (rr, cc) != anchor:
                                hidden_by_merge.add((rr, cc))

                last_vr_idx = -1
                last_vc_idx = -1
                for ri, r in enumerate(visible_rows):
                    for ci, c in enumerate(visible_cols):
                        if (r, c) in hidden_by_merge:
                            continue
                        if (r, c) in merge_anchors:
                            rs, cs, orig_r, orig_c = merge_anchors[(r, c)]
                            val = ws.cell(row=orig_r, column=orig_c).value
                            if val is not None and str(val).strip() != "":
                                last_vr_idx = max(last_vr_idx, ri + rs - 1)
                                last_vc_idx = max(last_vc_idx, ci + cs - 1)
                        else:
                            val = ws.cell(row=r, column=c).value
                            if val is not None and str(val).strip() != "":
                                last_vr_idx = max(last_vr_idx, ri)
                                last_vc_idx = max(last_vc_idx, ci)

                if last_vr_idx < 0 or last_vc_idx < 0:
                    result = self._empty_sheet_result(rel_path, fp.name, actual_sheet)
                else:
                    eff_rows = visible_rows[: last_vr_idx + 1]
                    eff_cols = visible_cols[: last_vc_idx + 1]
                    eff_col_count = len(eff_cols)

                    start_idx = 0
                    while start_idx < len(eff_rows):
                        r = eff_rows[start_idx]
                        has_any = any(
                            ws.cell(
                                row=merge_anchors[(r, c)][2] if (r, c) in merge_anchors else r,
                                column=merge_anchors[(r, c)][3] if (r, c) in merge_anchors else c,
                            ).value not in (None, "")
                            for c in eff_cols
                            if (r, c) not in hidden_by_merge
                        )
                        if has_any:
                            break
                        start_idx += 1
                    eff_rows = eff_rows[start_idx:]

                    raw_rows: List[Dict[str, Any]] = []
                    for row_pos, r in enumerate(eff_rows):
                        row_cells: List[Dict[str, Any]] = []
                        non_empty_count = 0
                        num_count = 0
                        text_count = 0
                        first_text = ""
                        has_merge_continuation = False

                        for vis_ci, c in enumerate(eff_cols):
                            if (r, c) in hidden_by_merge:
                                has_merge_continuation = True
                                continue
                            if (r, c) in merge_anchors:
                                rs, cs, orig_r, orig_c = merge_anchors[(r, c)]
                                rs = min(rs, len(eff_rows) - row_pos)
                                cs = min(cs, eff_col_count - vis_ci)
                                cell = ws.cell(row=orig_r, column=orig_c)
                            else:
                                rs, cs = 1, 1
                                cell = ws.cell(row=r, column=c)

                            display, raw, is_pct = _format_cell_value(cell.value, cell.number_format)
                            if display != "":
                                non_empty_count += 1
                                if not first_text:
                                    first_text = display
                                if raw is not None:
                                    num_count += 1
                                else:
                                    text_count += 1

                            align = (cell.alignment.horizontal if cell.alignment else None) or (
                                "right" if raw is not None else "left"
                            )
                            is_bold = bool(cell.font and cell.font.bold)
                            cell_obj: Dict[str, Any] = {
                                "c": c,
                                "vc": vis_ci,
                                "col_letter": get_column_letter(c),
                                "v": display,
                                "align": align,
                            }
                            if raw is not None:
                                cell_obj["raw"] = raw
                            if is_pct:
                                cell_obj["pct"] = True
                            if is_bold:
                                cell_obj["b"] = True
                            if rs > 1:
                                cell_obj["rs"] = rs
                            if cs > 1:
                                cell_obj["cs"] = cs
                            row_cells.append(cell_obj)

                        is_blank = (non_empty_count == 0 and not has_merge_continuation)
                        raw_rows.append({
                            "r": r,
                            "is_blank": is_blank,
                            "num_count": num_count,
                            "text_count": text_count,
                            "non_empty_count": non_empty_count,
                            "row_label": first_text,
                            "cells": row_cells,
                        })

                    blocks: List[List[int]] = []
                    cur_block: List[int] = []
                    for idx, rr in enumerate(raw_rows):
                        if rr["is_blank"]:
                            if cur_block:
                                blocks.append(cur_block)
                                cur_block = []
                        else:
                            cur_block.append(idx)
                    if cur_block:
                        blocks.append(cur_block)

                    row_meta: Dict[int, Dict[str, Any]] = {}
                    for b_id, idx_list in enumerate(blocks):
                        header_phase = True
                        header_rows_in_block = 0
                        for pos, ridx in enumerate(idx_list):
                            rr = raw_rows[ridx]
                            cells = rr["cells"]
                            is_title = (
                                pos == 0
                                and len(cells) >= 1
                                and (
                                    (len(cells) == 1 and cells[0].get("cs", 1) >= max(2, eff_col_count - 1))
                                    or (rr["non_empty_count"] == 1 and eff_col_count >= 3 and rr["num_count"] == 0)
                                )
                            )
                            if is_title:
                                row_meta[ridx] = {
                                    "block_id": b_id,
                                    "is_title": True,
                                    "is_header": False,
                                    "is_total": False,
                                }
                                continue

                            if header_phase and header_rows_in_block < 4 and rr["num_count"] == 0 and rr["text_count"] > 0:
                                header_rows_in_block += 1
                                row_meta[ridx] = {
                                    "block_id": b_id,
                                    "is_title": False,
                                    "is_header": True,
                                    "is_total": False,
                                }
                                continue
                            else:
                                header_phase = False

                            label = rr["row_label"]
                            is_total = bool(total_keywords) and any(k in label for k in total_keywords)
                            row_meta[ridx] = {
                                "block_id": b_id,
                                "is_title": False,
                                "is_header": False,
                                "is_total": is_total,
                            }

                    rows_out: List[Dict[str, Any]] = []
                    for idx, rr in enumerate(raw_rows):
                        if rr["is_blank"]:
                            rows_out.append({
                                "r": rr["r"],
                                "block_id": -1,
                                "is_blank": True,
                                "is_title": False,
                                "is_header": False,
                                "is_total": False,
                                "row_label": "",
                                "cells": [],
                            })
                        else:
                            m = row_meta[idx]
                            if m["is_header"]:
                                for cobj in rr["cells"]:
                                    if cobj["align"] == "left":
                                        cobj["align"] = "center"
                            rows_out.append({
                                "r": rr["r"],
                                "block_id": m["block_id"],
                                "is_blank": False,
                                "is_title": m["is_title"],
                                "is_header": m["is_header"],
                                "is_total": m["is_total"],
                                "row_label": rr["row_label"],
                                "cells": rr["cells"],
                            })

                    result = {
                        "rel_path": rel_path,
                        "file_name": fp.name,
                        "sheet_name": actual_sheet,
                        "rows": rows_out,
                        "row_count": len(eff_rows),
                        "col_count": eff_col_count,
                        "block_count": len(blocks),
                        "has_multi_blocks": len(blocks) > 1,
                        "skipped_hidden_rows": scan_max_row - len(visible_rows),
                        "skipped_hidden_cols": scan_max_col - len(visible_cols),
                    }
        finally:
            wb.close()

        self._sheet_data_cache[cache_key] = result
        while len(self._sheet_data_cache) > self._max_sheet_cache:
            self._sheet_data_cache.popitem(last=False)
        return result

    @staticmethod
    def _empty_sheet_result(rel_path: str, file_name: str, sheet_name: str) -> Dict[str, Any]:
        return {
            "rel_path": rel_path,
            "file_name": file_name,
            "sheet_name": sheet_name,
            "rows": [],
            "row_count": 0,
            "col_count": 0,
            "block_count": 0,
            "has_multi_blocks": False,
            "skipped_hidden_rows": 0,
            "skipped_hidden_cols": 0,
        }

    def search_in_targets(
        self,
        keyword: str,
        targets: List[Dict[str, str]],
        limit: int = 80,
    ) -> List[Dict[str, Any]]:
        kw = keyword.strip().lower()
        if not kw:
            return []
        hits: List[Dict[str, Any]] = []
        for t in targets:
            rel_path = t.get("rel_path", "")
            sheet_name = t.get("sheet_name")
            if not rel_path:
                continue
            try:
                sheet_data = self.parse_sheet(rel_path, sheet_name)
            except Exception:
                continue
            for row in sheet_data["rows"]:
                if row.get("is_blank"):
                    continue
                for cell in row["cells"]:
                    text = cell.get("v", "")
                    if kw in text.lower():
                        hits.append({
                            "rel_path": rel_path,
                            "file_name": sheet_data["file_name"],
                            "sheet_name": sheet_data["sheet_name"],
                            "category": t.get("category", ""),
                            "ym": t.get("ym", ""),
                            "row": row["r"],
                            "col": cell["c"],
                            "coord": f"{cell['col_letter']}{row['r']}",
                            "row_label": row.get("row_label", ""),
                            "value": text,
                        })
                        if len(hits) >= limit:
                            return hits
        return hits

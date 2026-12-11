# SheetBench

> **纯本地、零数据库的多 Excel 报表分屏对照与即时计算工作台**  
> A local-first, zero-database multi-Excel workbench for side-by-side comparison and instant YoY / growth calculations.

日常处理按月归档的 Excel 报表时，频繁在文件夹间翻找、反复打开多个窗口、来回切换 Sheet，再手动抄数字算同比、增速和百分点，既琐碎又容易出错。

**SheetBench** 为这类高频查表场景而生：只需一份轻量 `config.json` 配置，它就能自动按分类与时间整理你的本地 `.xlsx` 目录，在浏览器中实现**多期跨年对比、同月跨表联动、自由拖动分屏、Excel 风格框选求和/复制**，以及**双击数字即算合计、同比、增速与百分点 (BP)**。

---

## 核心特性

* **极致轻量，离线可用**：后端仅依赖 Python 标准库与 `openpyxl`，前端为纯原生 HTML/CSS/JS，无需数据库、无需构建、无任何外部网络请求，数据全程不离本机，原生兼容 **麒麟 Linux / 通用 Linux、macOS 与 Windows**。
* **完全配置驱动（零业务硬编码）**：文件路径、白名单、递归子目录、文件名日期正则、4 种通用 Sheet 读取策略、排除附表/底稿及单文件特例规则全部外部配置，内置 **「可视化表单 + 高级 JSON」** 双模式配置中心。
* **双维度快捷检索**：
  * **按表查**：支持以本月 `m` 为基准的去重常用月（`m-1`、`m-2`、`3/6/9/12月` + `连续` + 其他月）与 `近2期 / 近3期 / 近4期` 组合勾选，底部常驻已选期次条，随时增删。
  * **按月查**：一键展开同一月份下的多张不同分类报表。
* **自适应可调分屏 + 联动切页**：
  * 单表自动占满全局，多表可自由拖动分隔条调整每张表的宽/高比例（双击分隔条恢复均分），一键切换左右并排 / 上下堆叠；
  * 支持同类多页报表 **联动切页** 与多屏 **同步滚动**，并可一键唤起本地 WPS / Excel 打开原文件或定位所在目录。
* **专为复杂真实表格优化**：
  * 完整还原多级合并表头、千分位与百分比格式；
  * 自动跳过隐藏辅助行/列并精确重算合并单元格跨度；
  * 智能识别以文本格式存储的数字、百分比及会计括号负数，兼容单 Sheet 内含多张上下小表并独立排序筛选。
* **纯正 Excel 手感 + 即点即算**：
  * **单击选格 / 拖选矩形 / `Shift + 点击列头` 选中整列**：实时显示「选区计数 · 求和 · 均值」，按 `Ctrl/Cmd+C` 或右键直接复制（TSV 格式，可直接粘贴回 Excel/WPS）；
  * **双击（或 `Alt + 单击`）数字格加入计算**（再次双击取消）：自动计算 **合计、增减额、同比增速、占比、百分点 (pct) 与基点 (BP)**，支持卡片拖拽改序、**「合并为合计项」继续与他期算同比**，以及一键复制结论与备忘录暂存。

---

## 快速开始（5 秒体验演示数据）

确保本机已有 Python 3.9+ 及 `openpyxl`（Anaconda 用户已自带，无需额外安装；否则执行 `pip install openpyxl`）：

```bash
# 1. 生成脱敏演示报表（输出至 ./demo_data，已被 .gitignore 忽略）
python3 generate_demo_data.py

# 2. 启动本地服务（自动打开浏览器 http://127.0.0.1:8765）
python3 server.py
```

也可以直接双击或运行平台启动脚本：
* **麒麟 / Linux**：`./start_linux.sh`
* **macOS**：双击 `start_mac.command`

> 首次启动时若目录下没有 `config.json`，程序会自动从 `config.example.json` 复制生成一份本地配置。`config.json` 与 `demo_data/` 均已写入 `.gitignore`，不会在 `git push` 时泄露你的真实目录和配置。

---

## 配置文件手册（`config.json`）

所有路径、文件命名解析与特殊读取规则均可在 `config.json`（或网页右上角 **设置 → 高级 JSON**）中自由配置。规则按三级优先级生效：**全局默认 → `folder_rules`（文件夹级）→ `file_rules`（单文件特例级）**。

### 完整配置结构示例

```json
{
  "data_root": "./demo_data",
  "host": "127.0.0.1",
  "port": 8765,
  "allowed_folders": [],
  "parser": {
    "max_rows": 100,
    "max_cols": 50,
    "skip_hidden_rows": true,
    "skip_hidden_cols": true,
    "total_row_keywords": ["合计", "总计", "小计", "汇总", "Total", "TOTAL"]
  },
  "date_patterns": [
    "[（(]\\s*(?P<year>(?:19|20)\\d{2})\\s*年\\s*(?P<month>\\d{1,2})\\s*月末?\\s*[）)]",
    "[-_](?P<year>(?:19|20)\\d{2})(?P<month>0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])(?:\\D|$)",
    "(?P<year>(?:19|20)\\d{2})\\s*年\\s*(?P<month>\\d{1,2})\\s*月",
    "(?P<year>(?:19|20)\\d{2})[-._](?P<month>0[1-9]|1[0-2])(?:\\D|$)"
  ],
  "folder_rules": {
    "销售月报": {
      "strategy": "all_sheets",
      "recursive": false,
      "file_glob": "*.xlsx",
      "preferred_sheets": ["经营总览", "区域销售额", "订单与客户", "毛利率与单价"],
      "exclude_sheets": ["内部底稿", "辅助"]
    },
    "经营对标": {
      "strategy": "latest_file_multi_period",
      "group_by": "year",
      "period_sheet_pattern": "^\\s*(?P<year>(?:19|20)\\d{2})(?P<month>0[1-9]|1[0-2])\\s*$"
    },
    "产品明细": {
      "strategy": "first_sheet_only"
    }
  },
  "file_rules": [
    {
      "pattern": "*年度快报*.xlsx",
      "strategy": "first_sheet_only"
    }
  ]
}
```

### 字段说明

| 字段 | 说明 |
| :--- | :--- |
| `data_root` | 报表根目录，支持相对路径（相对于项目目录）或绝对路径（如 `/home/user/reports`） |
| `allowed_folders` | 仅扫描的子目录白名单；**留空 `[]` 时自动扫描根目录下所有可见子文件夹** |
| `parser.max_rows` / `max_cols` | 单工作表最大解析行列上限（默认 `100 × 50`），防止 Excel 末尾脏空格式拖慢渲染 |
| `parser.skip_hidden_rows` / `skip_hidden_cols` | 是否自动跳过 Excel 中已隐藏的行/列并重算合并单元格（默认 `true`） |
| `parser.total_row_keywords` | 用于高亮与排序固定合计行的行首关键词列表 |
| `date_patterns` | 从文件名提取年月的正则表达式列表，支持命名组 `(?P<year>...)` / `(?P<month>...)` 或普通第 1/2 分组 |
| `folder_rules.<目录名>.strategy` | 支持 4 种策略：`all_sheets`（全部工作表）、`first_sheet_only`（仅首表）、`selected_sheets`（仅匹配 `include_sheets` / `preferred_sheets`）、`latest_file_multi_period`（单文件多历史期 Sheet 聚合） |
| `folder_rules.<目录名>.recursive` | 设为 `true` 时递归扫描下级年份子文件夹（默认 `false`） |
| `folder_rules.<目录名>.exclude_sheets` | 按名称或正则排除无需展示的附表/底稿 |
| `folder_rules.<目录名>.group_by` | 仅 `latest_file_multi_period` 生效：`year`（每年取最新文件）或 `all`（全局仅取最新文件） |
| `file_rules` | 按文件名通配符（`pattern`，如 `*年度快报*.xlsx`）为单个特殊文件单独覆盖读取策略，优先级最高 |

---

## 安全与隐私

* HTTP 服务默认仅监听本机回环地址 `127.0.0.1`，不对外暴露端口；
* 所有文件读取与系统唤起接口严格限制在 `data_root` 目录范围内，防范路径穿越；
* 无遥测、无外部 CDN、无云端上传，适合内网与高敏数据环境长期离线使用。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。

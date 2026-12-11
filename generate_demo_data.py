#!/usr/bin/env python3
"""
SheetBench 通用脱敏演示数据生成脚本（输出至 ./demo_data，已被 .gitignore 忽略）
生成 3 类通用示例月报，完整覆盖 SheetBench 的所有核心配置策略与解析能力：
1. 销售月报（all_sheets + preferred_sheets + exclude_sheets + 隐藏行列 + 单文件特例 file_rules）
2. 经营对标（latest_file_multi_period 单文件多历史期 Sheet + 修订版/原始版切换）
3. 产品明细（first_sheet_only + 单 Sheet 上下双小表 + 文本格式数字/百分比/括号负数）
"""

import math
from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side
from openpyxl.utils import get_column_letter

DEMO_ROOT = Path(__file__).resolve().parent / "demo_data"

HEADER_FILL = PatternFill(start_color="E8EEF5", end_color="E8EEF5", fill_type="solid")
TOTAL_FILL = PatternFill(start_color="FFF8E7", end_color="FFF8E7", fill_type="solid")
TITLE_FONT = Font(name="Microsoft YaHei", size=13, bold=True, color="102033")
HEADER_FONT = Font(name="Microsoft YaHei", size=10, bold=True, color="102033")
BODY_FONT = Font(name="Microsoft YaHei", size=10, color="111827")
BOLD_FONT = Font(name="Microsoft YaHei", size=10, bold=True, color="111827")

THIN_SIDE = Side(style="thin", color="CBD5E1")
BORDER = Border(left=THIN_SIDE, right=THIN_SIDE, top=THIN_SIDE, bottom=THIN_SIDE)
CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
LEFT = Alignment(horizontal="left", vertical="center", wrap_text=True)
RIGHT = Alignment(horizontal="right", vertical="center")


def style_range(ws, min_row, max_row, min_col, max_col, font=None, fill=None, alignment=None, border=BORDER):
    for r in range(min_row, max_row + 1):
        for c in range(min_col, max_col + 1):
            cell = ws.cell(row=r, column=c)
            if font:
                cell.font = font
            if fill:
                cell.fill = fill
            if alignment:
                cell.alignment = alignment
            if border:
                cell.border = border


def auto_width(ws, widths):
    for col_idx, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(col_idx)].width = w


def growth_factor(year, month, salt=0):
    base = 1.0 + (year - 2023) * 0.12 + (month - 1) * 0.008
    wave = 1.0 + 0.02 * math.sin(year * 1.6 + month * 0.5 + salt)
    return base * wave


# 1. 销售月报（多 Sheet + 排除底稿 + 隐藏行列）
def create_sales_file(year, month, day, prefix="区域销售经营月报"):
    folder = DEMO_ROOT / "销售月报"
    folder.mkdir(parents=True, exist_ok=True)
    filepath = folder / f"{prefix}-{year}{month:02d}{day:02d}.xlsx"

    wb = Workbook()
    regions = ["华东区", "华南区", "华北区", "西南区", "华中区", "西北区"]

    ws1 = wb.active
    ws1.title = "经营总览"
    ws1.merge_cells("A1:I1")
    ws1["A1"] = f"各区域销售经营总览（{year}年{month}月末）"
    ws1["A1"].font = TITLE_FONT
    ws1["A1"].alignment = CENTER

    ws1.merge_cells("A2:A3")
    ws1["A2"] = "区域"
    ws1.merge_cells("B2:D2")
    ws1["B2"] = "销售额（万元）"
    ws1.merge_cells("E2:G2")
    ws1["E2"] = "订单与客户"
    ws1.merge_cells("H2:I2")
    ws1["H2"] = "效率指标"
    for col, text in [(2, "当期累计"), (3, "较年初新增"), (4, "同比增长"), (5, "成交客户数"),
                      (6, "新增客户数"), (7, "目标达成率"), (8, "综合毛利率"), (9, "退货率")]:
        ws1.cell(row=3, column=col, value=text)
    style_range(ws1, 2, 3, 1, 9, font=HEADER_FONT, fill=HEADER_FILL, alignment=CENTER)

    rows_data = []
    for idx, reg in enumerate(regions, start=1):
        f = growth_factor(year, month, idx)
        rev = round((280.0 + idx * 65.0) * f, 2)
        rev_inc = round(rev * (0.05 + month * 0.008), 2)
        rev_rate = rev_inc / (rev - rev_inc)
        cust = int(round((450 + idx * 110) * f))
        cust_inc = int(round(cust * (0.04 + month * 0.006)))
        prog = min(1.28, (month / 12.0) * (0.94 + idx * 0.025))
        margin = round(0.325 + (idx % 3) * 0.018 + (year - 2023) * 0.004, 4)
        ret_rate = round(0.018 - (year - 2023) * 0.0008 + (idx % 4) * 0.0012, 4)
        rows_data.append((reg, rev, rev_inc, rev_rate, cust, cust_inc, prog, margin, ret_rate))

    tot_rev = round(sum(r[1] for r in rows_data), 2)
    tot_inc = round(sum(r[2] for r in rows_data), 2)
    tot_cust = sum(r[4] for r in rows_data)
    tot_row = (
        "合计",
        tot_rev,
        tot_inc,
        tot_inc / (tot_rev - tot_inc),
        tot_cust,
        sum(r[5] for r in rows_data),
        round(sum(r[6] for r in rows_data) / len(rows_data), 4),
        round(sum(r[1] * r[7] for r in rows_data) / tot_rev, 4),
        round(sum(r[1] * r[8] for r in rows_data) / tot_rev, 4),
    )

    for i, r in enumerate([tot_row] + rows_data, start=4):
        is_tot = (i == 4)
        for c, val in enumerate(r, start=1):
            cell = ws1.cell(row=i, column=c, value=val)
            cell.font = BOLD_FONT if is_tot else BODY_FONT
            cell.border = BORDER
            if is_tot:
                cell.fill = TOTAL_FILL
            cell.alignment = LEFT if c == 1 else RIGHT
            if c in (2, 3):
                cell.number_format = "#,##0.00"
            elif c in (5, 6):
                cell.number_format = "#,##0"
            elif c in (4, 7, 8, 9):
                cell.number_format = "0.00%"

    # 隐藏校验行与隐藏辅助列（演示 skip_hidden_rows / skip_hidden_cols）
    h_row = 4 + len(rows_data) + 1
    ws1.cell(row=h_row, column=1, value="隐藏校验行")
    ws1.cell(row=h_row, column=2, value=99999.99)
    ws1.row_dimensions[h_row].hidden = True
    ws1.cell(row=2, column=10, value="隐藏辅助列")
    ws1.cell(row=4, column=10, value=88888.88)
    ws1.column_dimensions["J"].hidden = True
    auto_width(ws1, [12, 13, 13, 11, 12, 12, 12, 12, 10])

    # Sheet 2: 区域销售额
    ws2 = wb.create_sheet("区域销售额")
    ws2.merge_cells("A1:F1")
    ws2["A1"] = f"区域渠道销售额拆分（{year}年{month}月末，单位：万元）"
    ws2["A1"].font = TITLE_FONT
    ws2["A1"].alignment = CENTER
    for c, h in enumerate(["区域", "线上自营", "线下直营", "经销商渠道", "大客户定制", "合计"], start=1):
        ws2.cell(row=2, column=c, value=h)
    style_range(ws2, 2, 2, 1, 6, font=HEADER_FONT, fill=HEADER_FILL, alignment=CENTER)
    ch_rows = []
    for r in rows_data:
        v = r[1]
        c1, c2, c3 = round(v * 0.36, 2), round(v * 0.25, 2), round(v * 0.24, 2)
        c4 = round(v - c1 - c2 - c3, 2)
        ch_rows.append((r[0], c1, c2, c3, c4, v))
    ch_tot = tuple(["合计"] + [round(sum(x[i] for x in ch_rows), 2) for i in range(1, 6)])
    for i, rv in enumerate([ch_tot] + ch_rows, start=3):
        for c, val in enumerate(rv, start=1):
            cell = ws2.cell(row=i, column=c, value=val)
            cell.font = BOLD_FONT if i == 3 else BODY_FONT
            cell.border = BORDER
            if i == 3:
                cell.fill = TOTAL_FILL
            cell.alignment = LEFT if c == 1 else RIGHT
            if c > 1:
                cell.number_format = "#,##0.00"
    auto_width(ws2, [12, 13, 13, 14, 14, 13])

    # Sheet 3: 订单与客户
    ws3 = wb.create_sheet("订单与客户")
    ws3.merge_cells("A1:E1")
    ws3["A1"] = f"客户与复购统计（{year}年{month}月末）"
    ws3["A1"].font = TITLE_FONT
    ws3["A1"].alignment = CENTER
    for c, h in enumerate(["区域", "成交客户数", "新增客户数", "客单价(元)", "复购率"], start=1):
        ws3.cell(row=2, column=c, value=h)
    style_range(ws3, 2, 2, 1, 5, font=HEADER_FONT, fill=HEADER_FILL, alignment=CENTER)
    for idx, r in enumerate(rows_data, start=3):
        avg_order = round((r[1] * 10000) / r[4], 2)
        repeat_r = round(0.42 + (idx % 4) * 0.035, 4)
        for c, val in enumerate([r[0], r[4], r[5], avg_order, repeat_r], start=1):
            cell = ws3.cell(row=idx, column=c, value=val)
            cell.font = BODY_FONT
            cell.border = BORDER
            cell.alignment = LEFT if c == 1 else RIGHT
            if c in (2, 3):
                cell.number_format = "#,##0"
            elif c == 4:
                cell.number_format = "#,##0.00"
            elif c == 5:
                cell.number_format = "0.00%"
    auto_width(ws3, [12, 13, 13, 13, 12])

    # Sheet 4: 毛利率与单价
    ws4 = wb.create_sheet("毛利率与单价")
    ws4.merge_cells("A1:E1")
    ws4["A1"] = f"毛利率与均价监测（{year}年{month}月末）"
    ws4["A1"].font = TITLE_FONT
    ws4["A1"].alignment = CENTER
    for c, h in enumerate(["区域", "综合毛利率", "退货率", "净利率", "平均单价(元)"], start=1):
        ws4.cell(row=2, column=c, value=h)
    style_range(ws4, 2, 2, 1, 5, font=HEADER_FONT, fill=HEADER_FILL, alignment=CENTER)
    for idx, r in enumerate(rows_data, start=3):
        net_m = round(r[7] - 0.145, 4)
        unit_p = round(185.0 + idx * 12.5, 2)
        for c, val in enumerate([r[0], r[7], r[8], net_m, unit_p], start=1):
            cell = ws4.cell(row=idx, column=c, value=val)
            cell.font = BODY_FONT
            cell.border = BORDER
            cell.alignment = LEFT if c == 1 else RIGHT
            cell.number_format = "0.00%" if c in (2, 3, 4) else ("#,##0.00" if c == 5 else "@")
    auto_width(ws4, [12, 13, 12, 12, 14])

    # Sheet 5: 内部底稿（将被 config.example.json 中的 exclude_sheets 自动过滤）
    ws5 = wb.create_sheet("内部底稿")
    ws5["A1"] = "本页为内部校验底稿，配置 exclude_sheets 后自动隐藏"

    wb.save(filepath)
    return filepath


# 2. 经营对标（单文件包含当年至去年12月所有 YYYYMM Sheet）
def populate_benchmark_sheet(ws, sy, sm, revision_delta=0.0):
    ws.merge_cells("A1:G1")
    note = "（修订版）" if revision_delta != 0 else ""
    ws["A1"] = f"行业竞品经营指标对标表（{sy}年{sm:02d}月末）{note}"
    ws["A1"].font = TITLE_FONT
    ws["A1"].alignment = CENTER

    ws.merge_cells("A2:A3")
    ws["A2"] = "企业名称"
    ws.merge_cells("B2:D2")
    ws["B2"] = "营收与规模（亿元）"
    ws.merge_cells("E2:G2")
    ws["E2"] = "份额与盈利"
    for col, txt in [(2, "累计营收"), (3, "核心品类收入"), (4, "活跃用户(万)"),
                     (5, "市场份额"), (6, "同比增速"), (7, "净利率")]:
        ws.cell(row=3, column=col, value=txt)
    style_range(ws, 2, 3, 1, 7, font=HEADER_FONT, fill=HEADER_FILL, alignment=CENTER)

    peers = [
        ("本公司", 42.5, 28.0, 310.0, 0.1620, 0.1450, 0.1280),
        ("竞品甲", 68.0, 44.5, 480.0, 0.2580, 0.1120, 0.1190),
        ("竞品乙", 54.2, 36.0, 390.0, 0.2050, 0.1260, 0.1240),
        ("竞品丙", 38.6, 24.8, 275.0, 0.1460, 0.0980, 0.1320),
        ("竞品丁", 31.4, 19.5, 220.0, 0.1190, 0.1050, 0.1110),
    ]
    for i, (name, rev, core, users, share, gr, net_m) in enumerate(peers, start=4):
        f = growth_factor(sy, sm, i * 2)
        d = revision_delta if i == 4 else 0.0
        vals = [
            name,
            round(rev * f + d, 2),
            round(core * f + d * 0.6, 2),
            round(users * f, 2),
            round(share + (sm - 6) * 0.0005, 4),
            round(gr + (sm % 4) * 0.006, 4),
            round(net_m + (sy - 2023) * 0.003, 4),
        ]
        is_self = (i == 4)
        for c, val in enumerate(vals, start=1):
            cell = ws.cell(row=i, column=c, value=val)
            cell.font = BOLD_FONT if is_self else BODY_FONT
            cell.border = BORDER
            if is_self:
                cell.fill = TOTAL_FILL
            cell.alignment = LEFT if c == 1 else RIGHT
            cell.number_format = "#,##0.00" if c in (2, 3, 4) else ("0.00%" if c >= 5 else "@")
    auto_width(ws, [12, 13, 15, 14, 12, 12, 12])


def create_benchmark_file(year, month, revised_prev_month=False):
    folder = DEMO_ROOT / "经营对标"
    folder.mkdir(parents=True, exist_ok=True)
    filepath = folder / f"行业经营对标监测表（{year}年{month}月末）.xlsx"

    wb = Workbook()
    months_list = [(year, m) for m in range(month, 0, -1)] + [(year - 1, 12)]
    for idx, (sy, sm) in enumerate(months_list):
        sname = f"{sy}{sm:02d}"
        ws = wb.active if idx == 0 else wb.create_sheet(sname)
        ws.title = sname
        rev = 3.50 if (revised_prev_month and sy == year and sm == month - 1) else 0.0
        populate_benchmark_sheet(ws, sy, sm, revision_delta=rev)
    wb.save(filepath)
    return filepath


# 3. 产品明细（仅读首表 + 单 Sheet 上下两张小表 + 文本格式数字/百分比/括号负数）
def create_product_file(year, month):
    folder = DEMO_ROOT / "产品明细"
    folder.mkdir(parents=True, exist_ok=True)
    filepath = folder / f"核心产品线运营月报（{year}年{month}月末）.xlsx"

    wb = Workbook()
    ws = wb.active
    ws.title = "产品线运营汇总"
    ws.merge_cells("A1:G1")
    ws["A1"] = f"核心产品线运营汇总表（{year}年{month}月末）"
    ws["A1"].font = TITLE_FONT
    ws["A1"].alignment = CENTER

    ws.merge_cells("A2:A3")
    ws["A2"] = "产品线"
    ws.merge_cells("B2:D2")
    ws["B2"] = "销售表现"
    ws.merge_cells("E2:G2")
    ws["E2"] = "盈利与库存"
    for col, txt in [(2, "销售额(万元)"), (3, "占比"), (4, "销量(千件)"), (5, "毛利率"), (6, "退换率"), (7, "周转天数")]:
        ws.cell(row=3, column=col, value=txt)
    style_range(ws, 2, 3, 1, 7, font=HEADER_FONT, fill=HEADER_FILL, alignment=CENTER)

    prods = [
        ("旗舰硬件系列", 520.0, 26.5, 0.365, 0.011, 34),
        ("智能家居系列", 380.0, 41.2, 0.312, 0.016, 42),
        ("云端订阅服务", 245.0, 88.0, 0.685, 0.004, 0),
        ("企业级解决方案", 310.0, 12.4, 0.448, 0.008, 28),
        ("配件与耗材", 165.0, 95.0, 0.285, 0.021, 51),
    ]
    rows = []
    for idx, (name, base_s, qty, gm, rr, days) in enumerate(prods, start=1):
        f = growth_factor(year, month, idx * 4)
        s = round(base_s * f, 2)
        q = round(qty * f, 2)
        rows.append([name, s, 0.0, q, round(gm + (year - 2023) * 0.004, 4), round(rr, 4), days])
    tot_s = round(sum(r[1] for r in rows), 2)
    for r in rows:
        r[2] = round(r[1] / tot_s, 4)
    tot_row = [
        "合计",
        tot_s,
        1.0,
        round(sum(r[3] for r in rows), 2),
        round(sum(r[1] * r[4] for r in rows) / tot_s, 4),
        round(sum(r[1] * r[5] for r in rows) / tot_s, 4),
        round(sum(r[6] for r in rows) / len(rows), 1),
    ]
    for i, rv in enumerate([tot_row] + rows, start=4):
        is_tot = (i == 4)
        for c, val in enumerate(rv, start=1):
            cell = ws.cell(row=i, column=c, value=val)
            cell.font = BOLD_FONT if is_tot else BODY_FONT
            cell.border = BORDER
            if is_tot:
                cell.fill = TOTAL_FILL
            cell.alignment = LEFT if c == 1 else RIGHT
            if c in (2, 4, 7):
                cell.number_format = "#,##0.00"
            elif c in (3, 5, 6):
                cell.number_format = "0.00%"

    # 表二：空一行后放第二张小表，含文本格式存储的数字、百分比和括号负数
    b2 = 4 + len(rows) + 2
    ws.merge_cells(start_row=b2, start_column=1, end_row=b2, end_column=6)
    ws.cell(row=b2, column=1, value=f"表二：重点渠道运营监测（{year}年{month}月末，含文本格式数值）")
    ws.cell(row=b2, column=1).font = TITLE_FONT
    ws.cell(row=b2, column=1).alignment = CENTER

    for c, h in enumerate(["序号", "渠道名称", "销售额(文本)", "订单数", "转化率(文本)", "环比变动(文本)"], start=1):
        ws.cell(row=b2 + 1, column=c, value=h)
    style_range(ws, b2 + 1, b2 + 1, 1, 6, font=HEADER_FONT, fill=HEADER_FILL, alignment=CENTER)

    ch_data = [
        ("1", "官方商城", 312.4, 8420, 0.0425, "+12.50"),
        ("2", "旗舰店A", 268.9, 7150, 0.0380, "(4.80)"),
        ("3", "企业直采", 195.2, 1240, 0.0615, "+8.30"),
        ("4", "线下体验店", 148.6, 3890, 0.0510, "-2.15"),
    ]
    for idx_c, (seq, cname, cval, ccnt, crate, cdiff) in enumerate(ch_data, start=1):
        r_idx = b2 + 1 + idx_c
        fc = growth_factor(year, month, idx_c * 6)
        v_s = round(cval * fc, 2)
        v_r = round(crate + (year - 2023) * 0.001, 4)
        items = [seq, cname, f"{v_s:,.2f}", int(round(ccnt * fc)), f"{v_r * 100:.2f}%", cdiff]
        for c, val in enumerate(items, start=1):
            cell = ws.cell(row=r_idx, column=c, value=val)
            cell.font = BODY_FONT
            cell.border = BORDER
            cell.alignment = CENTER if c == 1 else (LEFT if c == 2 else RIGHT)
            if c == 4:
                cell.number_format = "#,##0"

    auto_width(ws, [18, 14, 12, 13, 13, 14, 12])

    # 额外附表（由 first_sheet_only 自动跳过）
    wb.create_sheet("明细附表")["A1"] = "附表内容，first_sheet_only 策略下不展示"
    wb.create_sheet("原始底稿")["A1"] = "底稿内容，first_sheet_only 策略下不展示"
    wb.save(filepath)
    return filepath


def main():
    created = []
    for y, m, d in [(2023, 12, 31), (2024, 12, 31), (2025, 9, 30), (2025, 11, 30), (2025, 12, 31), (2026, 9, 30), (2026, 10, 31), (2026, 11, 30)]:
        created.append(create_sales_file(y, m, d))
    # 额外生成 1 份命中 file_rules (*年度快报*.xlsx -> first_sheet_only) 的特例文件
    created.append(create_sales_file(2026, 12, 31, prefix="销售年度快报"))

    for y, m, rev in [(2023, 12, False), (2024, 12, False), (2025, 9, False), (2025, 12, False), (2026, 9, False), (2026, 10, True)]:
        created.append(create_benchmark_file(y, m, revised_prev_month=rev))

    for y, m in [(2023, 12), (2024, 12), (2025, 9), (2025, 12), (2026, 9), (2026, 10)]:
        created.append(create_product_file(y, m))

    print(f"成功生成 {len(created)} 份脱敏演示报表至 {DEMO_ROOT}")


if __name__ == "__main__":
    main()

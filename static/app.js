(() => {
  "use strict";

  const state = {
    catalog: null,
    config: null,
    settingsTab: "visual", // 'visual' | 'json'
    settingsDraft: null,
    detectedSubfolders: [],
    navMode: "by-category",
    activeCategory: null,
    quickMonth: null,
    quickLimit: 3,
    selectedEntryIds: new Set(),
    activeMonthYm: null,
    direction: "row",
    syncSheet: true,
    syncScroll: false,
    panes: [],
    calcItems: [],
    memoItems: [],
    selection: {
      paneUid: null,
      startR: -1,
      startC: -1,
      endR: -1,
      endC: -1,
      dragging: false,
      stats: null,
    },
    resizer: {
      active: false,
      index: -1,
      startPos: 0,
      sizeA: 0,
      sizeB: 0,
      totalWeight: 2,
      resizerEl: null,
    },
    pillDragId: null,
    isSyncingScroll: false,
  };

  let paneSeq = 1;
  let calcSeq = 1;

  const ICON_OPEN = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6.5 3.5H3.8A1.3 1.3 0 0 0 2.5 4.8v7.4a1.3 1.3 0 0 0 1.3 1.3h7.4a1.3 1.3 0 0 0 1.3-1.3V9.5M9.5 2.5h4v4M13.5 2.5L7.5 8.5" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const ICON_FOLDER = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 4.3A1.3 1.3 0 0 1 3.3 3h3l1.4 1.5h5A1.3 1.3 0 0 1 14 5.8v6a1.3 1.3 0 0 1-1.3 1.3H3.3A1.3 1.3 0 0 1 2 11.8v-7.5z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>`;
  const ICON_CLOSE = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  const ICON_TRASH = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3.2c0-.4.3-.7.7-.7h2.6c.4 0 .7.3.7.7v1.3M4.5 4.5l.6 8.2c0 .4.4.8.8.8h4.2c.4 0 .8-.4.8-.8l.6-8.2" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const ICON_ARROW_RIGHT = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4.5 11.5l7-7M6 4.5h5.5V10" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  const $ = (id) => document.getElementById(id);

  function showToast(msg, duration = 2000) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), duration);
  }

  async function apiGet(url) {
    const res = await fetch(url);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "请求失败");
    return data;
  }

  async function apiPost(url, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "请求失败");
    return data;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatNumber(val, isPercent = false) {
    if (!Number.isFinite(val)) return "-";
    if (isPercent) return `${(val * 100).toFixed(2)}%`;
    if (Math.abs(val) >= 1000) {
      return val.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    return Number.isInteger(val) ? String(val) : val.toFixed(2);
  }

  function signed(val, isPercent = false) {
    const prefix = val > 0 ? "+" : "";
    return prefix + formatNumber(val, isPercent);
  }

  // ============================================================
  // 常用快捷月份：本月 m 的 (m-1)、(m-2)、3、6、9、12，自动去重
  // ============================================================
  function getPreferredQuickMonths() {
    const curMonth = new Date().getMonth() + 1;
    const m1 = ((curMonth - 2 + 12) % 12) + 1;
    const m2 = ((curMonth - 3 + 12) % 12) + 1;
    const rawOrder = [m1, m2, 3, 6, 9, 12];
    const seen = new Set();
    const deduped = [];
    for (const mo of rawOrder) {
      if (!seen.has(mo)) {
        seen.add(mo);
        deduped.push(mo);
      }
    }
    return deduped;
  }

  // ============================================================
  // 目录加载与左侧导航渲染
  // ============================================================
  async function loadCatalog(force = false) {
    try {
      const data = await apiGet(`/api/catalog${force ? "?refresh=1" : ""}`);
      state.catalog = data.catalog;

      const catNames = (state.catalog.categories || []).map((c) => c.name);
      if (!state.activeCategory || !catNames.includes(state.activeCategory)) {
        state.activeCategory = catNames[0] || null;
      }
      if (!state.activeMonthYm || !state.catalog.all_yms.includes(state.activeMonthYm)) {
        state.activeMonthYm = state.catalog.all_yms[0] || null;
      }

      renderNavigation();
      renderQuickDemos();
      if (force) showToast("目录索引已刷新");
    } catch (err) {
      showToast(`加载目录失败: ${err.message}`, 3500);
    }
  }

  function getCategoryObj(name) {
    return (state.catalog?.categories || []).find((c) => c.name === name) || null;
  }

  function findEntryById(entryId) {
    for (const cat of state.catalog?.categories || []) {
      const found = cat.entries.find((e) => e.id === entryId);
      if (found) return found;
    }
    return null;
  }

  function renderNavigation() {
    renderCategoryPanel();
    renderMonthPanel();
  }

  function applyQuickComboSelection() {
    const catObj = getCategoryObj(state.activeCategory);
    if (!catObj || state.quickMonth === null) return;

    const pool =
      state.quickMonth === "all"
        ? catObj.entries
        : catObj.entries.filter((e) => e.month === Number(state.quickMonth));

    const picked = pool.slice(0, state.quickLimit);
    state.selectedEntryIds.clear();
    picked.forEach((e) => state.selectedEntryIds.add(e.id));
    renderCategoryQuickBars();
    renderCategoryEntries();
  }

  function renderCategoryQuickBars() {
    const catObj = getCategoryObj(state.activeCategory);
    const qbar = $("quickMonthBar");
    const availMonths = new Set(catObj ? catObj.months : []);
    const prefMonths = getPreferredQuickMonths();
    const otherMonths = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((m) => !prefMonths.includes(m));

    if (!catObj || catObj.entries.length === 0) {
      qbar.innerHTML = `<span class="section-meta">暂无可用期次</span>`;
    } else {
      const monthBtns = prefMonths
        .map((m) => {
          const hasData = availMonths.has(m);
          const active = state.quickMonth === m;
          return `<button class="qmonth-btn ${active ? "active" : ""}" data-m="${m}" ${
            hasData ? "" : 'disabled title="当前报表暂无该月文件"'
          }>${m}月</button>`;
        })
        .join("");

      const contActive = state.quickMonth === "all";
      const contBtn = `<button class="qmonth-btn ${contActive ? "active" : ""}" data-m="all" title="不限月份，按时间倒序取连续最新期">连续</button>`;

      const otherSelected = typeof state.quickMonth === "number" && otherMonths.includes(state.quickMonth);
      const otherOpts = otherMonths
        .map((m) => {
          const hasData = availMonths.has(m);
          return `<option value="${m}" ${state.quickMonth === m ? "selected" : ""} ${
            hasData ? "" : "disabled"
          }>${m}月${hasData ? "" : "(无)"}</option>`;
        })
        .join("");
      const otherSelect = `<select class="other-month-select ${otherSelected ? "active" : ""}" id="otherMonthSelect" title="选择其他月份">
        <option value="">其他月</option>${otherOpts}
      </select>`;

      qbar.innerHTML = monthBtns + contBtn + otherSelect;

      qbar.querySelectorAll(".qmonth-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const val = btn.dataset.m;
          state.quickMonth = val === "all" ? "all" : Number(val);
          applyQuickComboSelection();
        });
      });

      const sel = $("otherMonthSelect");
      if (sel) {
        sel.addEventListener("change", () => {
          if (!sel.value) return;
          state.quickMonth = Number(sel.value);
          applyQuickComboSelection();
        });
      }
    }

    document.querySelectorAll("#quickCountBar .qcount-btn").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.limit) === state.quickLimit);
    });
  }

  function renderCategoryPanel() {
    const catList = $("categoryList");
    const cats = state.catalog?.categories || [];
    if (cats.length === 0) {
      catList.innerHTML = `<div class="calc-empty-hint">未发现报表目录，请点击右上角设置配置根目录。</div>`;
    } else {
      catList.innerHTML = cats
        .map(
          (c) => `
        <button class="cat-row ${c.name === state.activeCategory ? "active" : ""}" data-cat="${escapeHtml(c.name)}">
          <span>${escapeHtml(c.name)}</span>
          <span class="cat-meta">${c.entries.length} 期</span>
        </button>`
        )
        .join("");

      catList.querySelectorAll(".cat-row").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.activeCategory = btn.dataset.cat;
          state.quickMonth = null;
          state.selectedEntryIds.clear();
          renderCategoryPanel();
        });
      });
    }

    const catObj = getCategoryObj(state.activeCategory);
    const metaEl = $("entryCountMeta");
    if (metaEl) {
      metaEl.textContent = catObj ? `共 ${catObj.entries.length} 期` : "";
    }

    renderCategoryQuickBars();
    renderCategoryEntries();
  }

  function renderCategoryEntries() {
    const catObj = getCategoryObj(state.activeCategory);
    const listEl = $("categoryEntries");
    if (!catObj || catObj.entries.length === 0) {
      listEl.innerHTML = `<div class="calc-empty-hint">暂无符合日期规则的 .xlsx 报表</div>`;
      renderSelectedSummaryStrip();
      updateOpenSelectedBtn();
      return;
    }

    listEl.innerHTML = catObj.entries
      .map((e) => {
        const checked = state.selectedEntryIds.has(e.id);
        return `
        <div class="entry-item ${checked ? "selected" : ""}" data-entry-id="${escapeHtml(e.id)}" title="${escapeHtml(e.file_name)}">
          <div class="entry-main">
            <input type="checkbox" ${checked ? "checked" : ""} />
            <span class="entry-title">${escapeHtml(e.label)}</span>
          </div>
          <button class="entry-open-btn" data-open-id="${escapeHtml(e.id)}" title="打开此表" aria-label="打开此表">${ICON_ARROW_RIGHT}</button>
        </div>`;
      })
      .join("");

    listEl.querySelectorAll(".entry-item").forEach((item) => {
      const eid = item.dataset.entryId;
      item.addEventListener("click", (ev) => {
        if (ev.target.closest(".entry-open-btn")) return;
        if (state.selectedEntryIds.has(eid)) state.selectedEntryIds.delete(eid);
        else state.selectedEntryIds.add(eid);
        renderCategoryEntries();
      });
    });

    listEl.querySelectorAll(".entry-open-btn").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const entry = findEntryById(btn.dataset.openId);
        if (entry) openEntryInPane(entry);
      });
    });

    renderSelectedSummaryStrip();
    updateOpenSelectedBtn();
  }

  function renderSelectedSummaryStrip() {
    const strip = $("selectedSummaryStrip");
    if (!strip) return;
    const entries = Array.from(state.selectedEntryIds)
      .map((id) => findEntryById(id))
      .filter(Boolean);

    if (entries.length === 0) {
      strip.innerHTML = "";
      strip.classList.add("hidden");
      return;
    }

    strip.classList.remove("hidden");
    strip.innerHTML = entries
      .map(
        (e) => `
      <span class="selected-chip" title="${escapeHtml(e.category)} ${escapeHtml(e.label)}">
        <span>${escapeHtml(e.label)}</span>
        <button class="selected-chip-del" data-unselect-id="${escapeHtml(e.id)}" aria-label="取消选择 ${escapeHtml(e.label)}">×</button>
      </span>`
      )
      .join("");

    strip.querySelectorAll(".selected-chip-del").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        state.selectedEntryIds.delete(btn.dataset.unselectId);
        renderCategoryEntries();
      });
    });
  }

  function updateOpenSelectedBtn() {
    const count = state.selectedEntryIds.size;
    const btn = $("btnOpenSelected");
    btn.textContent = `全部打开 (${count})`;
    btn.disabled = count === 0;
  }

  function renderMonthPanel() {
    const yms = state.catalog?.all_yms || [];
    const monthList = $("monthList");
    if (yms.length === 0) {
      monthList.innerHTML = `<div class="calc-empty-hint">暂无数据</div>`;
      $("monthEntries").innerHTML = "";
      return;
    }

    const ymCounts = {};
    for (const cat of state.catalog.categories) {
      for (const e of cat.entries) {
        ymCounts[e.ym] = (ymCounts[e.ym] || 0) + 1;
      }
    }

    monthList.innerHTML = yms
      .map((ym) => {
        const [y, m] = ym.split("-");
        const active = ym === state.activeMonthYm;
        return `
        <div class="entry-item ${active ? "selected" : ""}" data-ym="${ym}">
          <span class="entry-title">${y}年${m}月</span>
          <span class="cat-meta">${ymCounts[ym] || 0} 张表</span>
        </div>`;
      })
      .join("");

    monthList.querySelectorAll(".entry-item").forEach((el) => {
      el.addEventListener("click", () => {
        state.activeMonthYm = el.dataset.ym;
        renderMonthPanel();
      });
    });

    renderMonthEntries();
  }

  function getEntriesForMonth(ym) {
    const res = [];
    for (const cat of state.catalog?.categories || []) {
      const found = cat.entries.find((e) => e.ym === ym);
      if (found) res.push(found);
    }
    return res;
  }

  function renderMonthEntries() {
    const entries = getEntriesForMonth(state.activeMonthYm);
    const box = $("monthEntries");
    if (entries.length === 0) {
      box.innerHTML = `<div class="calc-empty-hint">该月暂无报表</div>`;
      return;
    }
    box.innerHTML = entries
      .map(
        (e) => `
      <div class="entry-item" data-open-id="${escapeHtml(e.id)}" title="${escapeHtml(e.file_name)}">
        <span class="entry-title">${escapeHtml(e.category)}</span>
        <button class="entry-open-btn" data-open-id="${escapeHtml(e.id)}" title="打开此表" aria-label="打开此表">${ICON_ARROW_RIGHT}</button>
      </div>`
      )
      .join("");

    box.querySelectorAll(".entry-item").forEach((el) => {
      el.addEventListener("click", () => {
        const entry = findEntryById(el.dataset.openId);
        if (entry) openEntryInPane(entry);
      });
    });
  }

  // 完全动态生成空态快捷入口，零业务硬编码
  function renderQuickDemos() {
    const wrap = $("quickDemoActions");
    if (!wrap || !state.catalog) return;

    const actions = [];
    const nonEmptyCats = (state.catalog.categories || []).filter((c) => c.entries.length > 0);

    // 1. 第一个分类的跨年同月对比（优先找 12 月，否则取最近连续 3 期）
    if (nonEmptyCats.length > 0) {
      const c0 = nonEmptyCats[0];
      const decEntries = c0.entries.filter((e) => e.month === 12).slice(0, 3);
      if (decEntries.length >= 2) {
        actions.push({
          label: `对比 12 月近 ${decEntries.length} 期「${c0.name}」`,
          entries: decEntries,
        });
      } else {
        const latest = c0.entries.slice(0, Math.min(3, c0.entries.length));
        actions.push({
          label: `对比最近 ${latest.length} 期「${c0.name}」`,
          entries: latest,
        });
      }
    }

    // 2. 同月跨表查看（找包含分类最多的最新月份）
    if (state.catalog.all_yms.length > 0 && nonEmptyCats.length >= 2) {
      let bestYm = state.catalog.all_yms[0];
      let bestEntries = getEntriesForMonth(bestYm);
      for (const ym of state.catalog.all_yms) {
        const list = getEntriesForMonth(ym);
        if (list.length > bestEntries.length) {
          bestYm = ym;
          bestEntries = list;
        }
        if (bestEntries.length === nonEmptyCats.length) break;
      }
      if (bestEntries.length >= 2) {
        const [y, m] = bestYm.split("-");
        actions.push({
          label: `同屏查看 ${y} 年 ${Number(m)} 月全部 ${bestEntries.length} 张报表`,
          entries: bestEntries,
        });
      }
    }

    // 3. 第二个分类的最近 2 期对比
    if (nonEmptyCats.length >= 2) {
      const c1 = nonEmptyCats[1];
      const sameMo = c1.entries.filter((e) => e.month === 9).slice(0, 2);
      const targets = sameMo.length >= 2 ? sameMo : c1.entries.slice(0, Math.min(2, c1.entries.length));
      if (targets.length >= 2) {
        const desc = sameMo.length >= 2 ? `9 月近 2 期` : `最近 ${targets.length} 期`;
        actions.push({
          label: `对比 ${desc}「${c1.name}」`,
          entries: targets,
        });
      }
    }

    if (actions.length === 0) {
      wrap.innerHTML = `<button class="demo-row-btn" id="btnOpenSettingsFromEmpty"><span>打开配置中心设置报表根目录</span><span class="demo-row-arrow">→</span></button>`;
      $("btnOpenSettingsFromEmpty")?.addEventListener("click", openSettingsModal);
      return;
    }

    wrap.innerHTML = actions
      .map(
        (a, idx) => `
      <button class="demo-row-btn" data-demo-idx="${idx}">
        <span>${escapeHtml(a.label)}</span>
        <span class="demo-row-arrow" aria-hidden="true">→</span>
      </button>`
      )
      .join("");

    wrap.querySelectorAll(".demo-row-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = actions[Number(btn.dataset.demoIdx)];
        if (act) openMultipleEntries(act.entries);
      });
    });
  }

  // ============================================================
  // 自适应 Flexbox 分屏 & 拖动分隔条调整每表尺寸
  // ============================================================
  function setDirection(dir) {
    state.direction = dir === "col" ? "col" : "row";
    const container = $("panesContainer");
    container.className = `panes-flex dir-${state.direction}`;
    document.querySelectorAll(".seg-icon-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.dir === state.direction);
    });
  }

  function openMultipleEntries(entries) {
    if (!entries || entries.length === 0) return;
    clearSelection();
    state.panes = [];
    for (const entry of entries) {
      addPaneForEntry(entry);
    }
    renderPanes();
    state.panes.forEach((p) => fetchPaneSheet(p));
  }

  function openEntryInPane(entry) {
    const existing = state.panes.find((p) => p.entry.id === entry.id);
    if (existing) {
      showToast(`「${entry.category} ${entry.label}」已在工作区打开`);
      return;
    }
    const pane = addPaneForEntry(entry);
    renderPanes();
    fetchPaneSheet(pane);
  }

  function addPaneForEntry(entry) {
    const pane = {
      uid: `pane_${paneSeq++}`,
      entry,
      relPath: entry.rel_path,
      sheetName: entry.default_sheet,
      sheetData: null,
      loading: true,
      error: null,
      filterText: "",
      filterOnlyMatch: false,
      highlightCoord: null,
      sortState: null,
      pinnedRows: new Set(),
      weight: 1,
    };
    state.panes.push(pane);
    return pane;
  }

  async function fetchPaneSheet(pane) {
    pane.loading = true;
    pane.error = null;
    pane.sortState = null;
    pane.pinnedRows.clear();
    if (state.selection.paneUid === pane.uid) clearSelection();
    updatePaneContentDOM(pane);
    try {
      const url = `/api/sheet?path=${encodeURIComponent(pane.relPath)}&sheet=${encodeURIComponent(pane.sheetName)}`;
      const data = await apiGet(url);
      pane.sheetData = data.sheet;
      pane.sheetName = data.sheet.sheet_name;
      pane.loading = false;
    } catch (err) {
      pane.loading = false;
      pane.error = err.message;
    }
    updatePaneContentDOM(pane);
  }

  function renderPanes() {
    const container = $("panesContainer");
    container.className = `panes-flex dir-${state.direction}`;

    if (state.panes.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <svg class="empty-mark" width="44" height="44" viewBox="0 0 44 44" fill="none" aria-hidden="true">
            <rect x="4" y="8" width="16" height="28" rx="3" stroke="currentColor" stroke-width="1.75"/>
            <rect x="24" y="8" width="16" height="28" rx="3" stroke="currentColor" stroke-width="1.75" opacity="0.55"/>
            <path d="M8 15h8M8 21h8M8 27h5M28 15h8M28 21h8M28 27h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
          </svg>
          <h2>从左侧选择报表开始多期或跨表对照</h2>
          <p>单表自动铺满全屏，多表可自由拖动分隔条调整大小；单击选格 Ctrl+C 复制，拖选区域看求和与均值，双击数字加入即点即算。</p>
          <div class="quick-demo-actions" id="quickDemoActions"></div>
        </div>`;
      renderQuickDemos();
      return;
    }

    const parts = [];
    state.panes.forEach((p, idx) => {
      const hasMultiVersions = p.entry.versions && p.entry.versions.length > 1;
      const sheetTabsHtml =
        p.entry.sheets.length > 1
          ? p.entry.sheets
              .map(
                (sh) =>
                  `<button class="sheet-tab ${sh === p.sheetName ? "active" : ""}" data-sheet="${escapeHtml(sh)}">${escapeHtml(sh)}</button>`
              )
              .join("")
          : `<span class="sheet-tab active">${escapeHtml(p.sheetName)}</span>`;

      const versionSelectHtml = hasMultiVersions
        ? `<select class="version-select" title="切换历史版本">
            ${p.entry.versions
              .map(
                (v) =>
                  `<option value="${escapeHtml(v.rel_path)}|||${escapeHtml(v.sheet)}" ${
                    v.rel_path === p.relPath && v.sheet === p.sheetName ? "selected" : ""
                  }>${escapeHtml(v.label)}</option>`
              )
              .join("")}
          </select>`
        : "";

      parts.push(`
      <div class="pane-card" data-pane-uid="${p.uid}" style="flex: ${p.weight} 1 0">
        <div class="pane-header">
          <div class="pane-title-wrap">
            <span class="pane-cat-title">${escapeHtml(p.entry.category)}</span>
            <span class="pane-ym-title">${escapeHtml(p.entry.label)}</span>
            <span class="pane-filename" title="${escapeHtml(p.relPath)}">${escapeHtml(p.relPath.split("/").pop())}</span>
          </div>
          <div class="pane-actions">
            <button class="icon-btn-sm btn-open-os" title="用本地表格软件打开原文件" aria-label="打开原表">${ICON_OPEN}</button>
            <button class="icon-btn-sm btn-reveal-os" title="在文件管理器中定位" aria-label="打开所在目录">${ICON_FOLDER}</button>
            <button class="icon-btn-sm btn-close-pane" title="关闭此表" aria-label="关闭此表">${ICON_CLOSE}</button>
          </div>
        </div>
        <div class="pane-subbar">
          <div class="sheet-tabs">
            ${sheetTabsHtml}
            ${versionSelectHtml}
          </div>
          <div class="pane-filter-group">
            <input class="pane-filter-input" type="text" placeholder="筛选或高亮" value="${escapeHtml(p.filterText)}" />
            <label class="filter-only-toggle" title="仅显示包含关键词的数据行">
              <input type="checkbox" class="chk-only-match" ${p.filterOnlyMatch ? "checked" : ""} />
              <span>只看匹配</span>
            </label>
          </div>
        </div>
        <div class="pane-table-wrap" id="wrap_${p.uid}">
          <div class="pane-loading">正在解析工作表...</div>
        </div>
      </div>`);

      if (idx < state.panes.length - 1) {
        parts.push(`<div class="pane-resizer" data-resizer-idx="${idx}" title="拖动调整两表比例，双击恢复均分"></div>`);
      }
    });

    container.innerHTML = parts.join("");

    container.querySelectorAll(".pane-resizer").forEach((bar) => {
      bar.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        const idx = Number(bar.dataset.resizerIdx);
        const paneA = state.panes[idx];
        const paneB = state.panes[idx + 1];
        if (!paneA || !paneB) return;
        const cardA = container.querySelector(`.pane-card[data-pane-uid="${paneA.uid}"]`);
        const cardB = container.querySelector(`.pane-card[data-pane-uid="${paneB.uid}"]`);
        if (!cardA || !cardB) return;

        const rectA = cardA.getBoundingClientRect();
        const rectB = cardB.getBoundingClientRect();
        state.resizer = {
          active: true,
          index: idx,
          startPos: state.direction === "row" ? ev.clientX : ev.clientY,
          sizeA: state.direction === "row" ? rectA.width : rectA.height,
          sizeB: state.direction === "row" ? rectB.width : rectB.height,
          totalWeight: paneA.weight + paneB.weight,
          resizerEl: bar,
        };
        bar.classList.add("dragging");
      });

      bar.addEventListener("dblclick", () => {
        state.panes.forEach((p) => {
          p.weight = 1;
          const card = container.querySelector(`.pane-card[data-pane-uid="${p.uid}"]`);
          if (card) card.style.flex = "1 1 0";
        });
      });
    });

    state.panes.forEach((p) => {
      const card = container.querySelector(`.pane-card[data-pane-uid="${p.uid}"]`);
      if (!card) return;

      card.querySelector(".btn-close-pane").addEventListener("click", () => {
        if (state.selection.paneUid === p.uid) clearSelection();
        state.panes = state.panes.filter((x) => x.uid !== p.uid);
        if (state.panes.length === 1) state.panes[0].weight = 1;
        renderPanes();
      });

      card.querySelector(".btn-open-os").addEventListener("click", () => openInOS(p.relPath, false));
      card.querySelector(".btn-reveal-os").addEventListener("click", () => openInOS(p.relPath, true));

      card.querySelectorAll(".sheet-tab[data-sheet]").forEach((btn) => {
        btn.addEventListener("click", () => {
          switchPaneSheet(p, btn.dataset.sheet, true);
        });
      });

      const verSel = card.querySelector(".version-select");
      if (verSel) {
        verSel.addEventListener("change", () => {
          const [rel, sh] = verSel.value.split("|||");
          p.relPath = rel;
          p.sheetName = sh;
          card.querySelector(".pane-filename").textContent = rel.split("/").pop();
          card.querySelector(".pane-filename").title = rel;
          fetchPaneSheet(p);
        });
      }

      const filterInput = card.querySelector(".pane-filter-input");
      filterInput.addEventListener("input", () => {
        p.filterText = filterInput.value.trim();
        p.highlightCoord = null;
        updatePaneContentDOM(p);
      });

      const onlyChk = card.querySelector(".chk-only-match");
      onlyChk.addEventListener("change", () => {
        p.filterOnlyMatch = onlyChk.checked;
        updatePaneContentDOM(p);
      });

      const wrapEl = $(`wrap_${p.uid}`);
      wrapEl.addEventListener("scroll", () => {
        if (!state.syncScroll || state.isSyncingScroll) return;
        state.isSyncingScroll = true;
        const top = wrapEl.scrollTop;
        const left = wrapEl.scrollLeft;
        state.panes.forEach((other) => {
          if (other.uid !== p.uid) {
            const ow = $(`wrap_${other.uid}`);
            if (ow) {
              ow.scrollTop = top;
              ow.scrollLeft = left;
            }
          }
        });
        requestAnimationFrame(() => {
          state.isSyncingScroll = false;
        });
      });

      if (!p.loading) {
        updatePaneContentDOM(p);
      }
    });
  }

  window.addEventListener("mousemove", (ev) => {
    if (!state.resizer.active) return;
    const { index, startPos, sizeA, sizeB, totalWeight } = state.resizer;
    const paneA = state.panes[index];
    const paneB = state.panes[index + 1];
    if (!paneA || !paneB) return;

    const totalSize = sizeA + sizeB;
    if (totalSize <= 0) return;

    const curPos = state.direction === "row" ? ev.clientX : ev.clientY;
    const delta = curPos - startPos;
    const minPx = state.direction === "row" ? 190 : 160;
    const nextA = Math.max(minPx, Math.min(totalSize - minPx, sizeA + delta));
    const nextB = totalSize - nextA;

    paneA.weight = Number(((nextA / totalSize) * totalWeight).toFixed(4));
    paneB.weight = Number(((nextB / totalSize) * totalWeight).toFixed(4));

    const container = $("panesContainer");
    const cardA = container.querySelector(`.pane-card[data-pane-uid="${paneA.uid}"]`);
    const cardB = container.querySelector(`.pane-card[data-pane-uid="${paneB.uid}"]`);
    if (cardA) cardA.style.flex = `${paneA.weight} 1 0`;
    if (cardB) cardB.style.flex = `${paneB.weight} 1 0`;
  });

  window.addEventListener("mouseup", () => {
    if (state.resizer.active) {
      state.resizer.resizerEl?.classList.remove("dragging");
      state.resizer.active = false;
      state.resizer.resizerEl = null;
    }
    if (state.selection.dragging) {
      state.selection.dragging = false;
    }
  });

  function switchPaneSheet(pane, nextSheet, allowSync) {
    if (pane.sheetName === nextSheet) return;
    pane.sheetName = nextSheet;
    pane.highlightCoord = null;
    updateSheetTabActiveDOM(pane);
    fetchPaneSheet(pane);

    if (allowSync && state.syncSheet) {
      state.panes.forEach((other) => {
        if (
          other.uid !== pane.uid &&
          other.entry.category === pane.entry.category &&
          other.entry.sheets.includes(nextSheet) &&
          other.sheetName !== nextSheet
        ) {
          other.sheetName = nextSheet;
          other.highlightCoord = null;
          updateSheetTabActiveDOM(other);
          fetchPaneSheet(other);
        }
      });
    }
  }

  function updateSheetTabActiveDOM(pane) {
    const card = document.querySelector(`.pane-card[data-pane-uid="${pane.uid}"]`);
    if (!card) return;
    card.querySelectorAll(".sheet-tab[data-sheet]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.sheet === pane.sheetName);
    });
  }

  // ============================================================
  // 表格渲染、分块排序与按行筛选
  // ============================================================
  function buildRenderRows(pane) {
    const allRows = pane.sheetData.rows || [];
    const blockInfo = new Map();

    for (const row of allRows) {
      if (row.is_blank) continue;
      const bid = row.block_id;
      if (!blockInfo.has(bid)) {
        blockInfo.set(bid, { lastHeaderRowR: -1, canSort: true, dataRowCount: 0 });
      }
      const info = blockInfo.get(bid);
      if (row.is_header) {
        info.lastHeaderRowR = Math.max(info.lastHeaderRowR, row.r);
      } else if (!row.is_title && !row.is_total) {
        info.dataRowCount += 1;
        if (row.cells.some((c) => (c.rs || 1) > 1)) {
          info.canSort = false;
        }
      }
    }

    let processed = allRows.slice();
    const st = pane.sortState;
    if (st && blockInfo.get(st.blockId)?.canSort) {
      const targetBlock = st.blockId;
      const dataIndices = [];
      for (let i = 0; i < processed.length; i++) {
        const r = processed[i];
        if (!r.is_blank && r.block_id === targetBlock && !r.is_title && !r.is_header && !r.is_total) {
          dataIndices.push(i);
        }
      }
      const dataRows = dataIndices.map((i) => processed[i]);
      const getVal = (row) => {
        const cell = row.cells.find((c) => c.vc === st.vc);
        if (!cell) return { hasNum: false, num: 0, text: "" };
        if (typeof cell.raw === "number") return { hasNum: true, num: cell.raw, text: cell.v || "" };
        return { hasNum: false, num: 0, text: cell.v || "" };
      };
      dataRows.sort((a, b) => {
        const va = getVal(a);
        const vb = getVal(b);
        const cmp = va.hasNum && vb.hasNum ? va.num - vb.num : va.text.localeCompare(vb.text, "zh-CN");
        return st.dir === "asc" ? cmp : -cmp;
      });
      dataIndices.forEach((origIdx, k) => {
        processed[origIdx] = dataRows[k];
      });
    }

    const filterKw = (pane.filterText || "").toLowerCase();
    if (pane.filterOnlyMatch && filterKw) {
      processed = processed.filter((row) => {
        if (row.is_blank || row.is_title || row.is_header) return true;
        return row.cells.some((c) => (c.v || "").toLowerCase().includes(filterKw));
      });
    }

    return { rows: processed, blockInfo };
  }

  function updatePaneContentDOM(pane) {
    const wrap = $(`wrap_${pane.uid}`);
    if (!wrap) return;
    if (pane.loading) {
      wrap.innerHTML = `<div class="pane-loading">正在读取 ${escapeHtml(pane.sheetName)} ...</div>`;
      return;
    }
    if (pane.error) {
      wrap.innerHTML = `<div class="pane-loading" style="color:#b92b27">解析失败：${escapeHtml(pane.error)}</div>`;
      return;
    }
    if (!pane.sheetData || pane.sheetData.rows.length === 0) {
      wrap.innerHTML = `<div class="pane-loading">该工作表为空</div>`;
      return;
    }

    const pickedSet = new Set(
      state.calcItems
        .filter((it) => !it.isSum && it.paneUid === pane.uid)
        .map((it) => it.coord)
    );
    const filterKw = (pane.filterText || "").toLowerCase();
    const { rows, blockInfo } = buildRenderRows(pane);
    const colCount = pane.sheetData.col_count || 1;
    const isMultiBlock = Boolean(pane.sheetData.has_multi_blocks);

    let html = `<table class="excel-table ${isMultiBlock ? "multi-block-table" : ""}"><tbody>`;
    rows.forEach((row, ridx) => {
      if (row.is_blank) {
        html += `<tr class="row-blank" data-ridx="${ridx}"><td colspan="${colCount}"></td></tr>`;
        return;
      }

      const rowCls = [
        row.is_title
          ? "row-title"
          : row.is_header
          ? "row-header"
          : row.is_total
          ? "row-total"
          : "row-data",
      ];
      if (pane.pinnedRows.has(row.r)) rowCls.push("row-pinned");

      html += `<tr class="${rowCls.join(" ")}" data-r="${row.r}" data-ridx="${ridx}" data-block-id="${row.block_id}">`;

      const bInfo = blockInfo.get(row.block_id);
      const isSortableHeaderRow = row.is_header && bInfo && bInfo.canSort && bInfo.dataRowCount >= 2;
      const isBodyRow = !row.is_header && !row.is_title;

      for (const cell of row.cells) {
        const coord = `${cell.col_letter}${row.r}`;
        const isNum = typeof cell.raw === "number" && isBodyRow;
        const cls = [`align-${cell.align || "left"}`];
        if (cell.b) cls.push("font-bold");
        if (isNum) cls.push("cell-num");
        if (pickedSet.has(coord)) cls.push("cell-picked");
        if (
          (pane.highlightCoord && pane.highlightCoord === coord) ||
          (filterKw && cell.v && cell.v.toLowerCase().includes(filterKw))
        ) {
          cls.push("cell-match");
        }

        let sortHtml = "";
        let sortAttrs = "";
        const isLeafColHeader =
          isSortableHeaderRow &&
          (cell.cs || 1) === 1 &&
          (row.r === bInfo.lastHeaderRowR || row.r + (cell.rs || 1) - 1 >= bInfo.lastHeaderRowR);

        if (isLeafColHeader && cell.v) {
          cls.push("sortable-header");
          const isSorted =
            pane.sortState &&
            pane.sortState.blockId === row.block_id &&
            pane.sortState.vc === cell.vc;
          const icon = isSorted ? (pane.sortState.dir === "desc" ? "▼" : "▲") : "⇅";
          sortHtml = `<span class="sort-ind ${isSorted ? "active" : ""}">${icon}</span>`;
          sortAttrs = ` data-sort-block="${row.block_id}" data-sort-vc="${cell.vc}" title="点击按此列排序；按住 Shift 点击选中整列看求和与均值"`;
        }

        const rs = cell.rs ? ` rowspan="${cell.rs}"` : "";
        const cs = cell.cs ? ` colspan="${cell.cs}"` : "";
        const bodyAttrs = isBodyRow
          ? ` data-selectable="1" data-ridx="${ridx}" data-vc="${cell.vc}" data-block-id="${row.block_id}" data-is-total="${row.is_total ? "1" : "0"}" data-row-label="${escapeHtml(
              row.row_label || ""
            )}"`
          : "";
        const numAttrs = isNum ? ` data-raw="${cell.raw}" data-pct="${cell.pct ? "1" : "0"}"` : "";

        html += `<td class="${cls.join(" ")}" data-coord="${coord}"${rs}${cs}${bodyAttrs}${numAttrs}${sortAttrs}>${escapeHtml(
          cell.v
        )}${sortHtml}</td>`;
      }
      html += `</tr>`;
    });
    html += `</tbody></table>`;
    wrap.innerHTML = html;

    if (!isMultiBlock) {
      const headerRows = wrap.querySelectorAll("tr.row-header");
      let offset = 0;
      headerRows.forEach((tr) => {
        tr.querySelectorAll("td").forEach((td) => {
          td.style.top = `${offset}px`;
        });
        offset += tr.getBoundingClientRect().height || 30;
      });
    }

    wrap.querySelectorAll("td.sortable-header").forEach((td) => {
      td.addEventListener("click", (ev) => {
        const blockId = Number(td.dataset.sortBlock);
        const vc = Number(td.dataset.sortVc);
        if (ev.shiftKey) {
          ev.preventDefault();
          selectEntireColumn(pane, blockId, vc);
          return;
        }
        if (pane.sortState && pane.sortState.blockId === blockId && pane.sortState.vc === vc) {
          if (pane.sortState.dir === "desc") pane.sortState.dir = "asc";
          else pane.sortState = null;
        } else {
          pane.sortState = { blockId, vc, dir: "desc" };
        }
        updatePaneContentDOM(pane);
      });
    });

    bindExcelTableInteractions(wrap, pane);

    if (state.selection.paneUid === pane.uid) {
      refreshSelectionVisuals();
    }

    if (pane.highlightCoord) {
      const targetTd = wrap.querySelector(`td[data-coord="${pane.highlightCoord}"]`);
      if (targetTd) {
        targetTd.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
      }
    }
  }

  // ============================================================
  // Excel 风格交互：单击选格、拖选矩形/整列求和均值、Ctrl+C/右键复制、双击/Alt+单击取数
  // ============================================================
  function bindExcelTableInteractions(wrap, pane) {
    wrap.onmousedown = (ev) => {
      if (ev.button !== 0) return;
      const td = ev.target.closest('td[data-selectable="1"]');
      if (!td) return;

      if (ev.altKey && td.classList.contains("cell-num")) {
        ev.preventDefault();
        toggleCellInCalc(pane, td);
        return;
      }

      const ridx = Number(td.dataset.ridx);
      const vc = Number(td.dataset.vc);

      if (ev.shiftKey && state.selection.paneUid === pane.uid && state.selection.startR >= 0) {
        state.selection.endR = ridx;
        state.selection.endC = vc;
        state.selection.dragging = false;
      } else {
        state.selection = {
          paneUid: pane.uid,
          startR: ridx,
          startC: vc,
          endR: ridx,
          endC: vc,
          dragging: true,
          stats: null,
        };
      }
      refreshSelectionVisuals();
    };

    wrap.onmouseover = (ev) => {
      if (!state.selection.dragging || state.selection.paneUid !== pane.uid) return;
      const td = ev.target.closest('td[data-selectable="1"]');
      if (!td) return;
      const ridx = Number(td.dataset.ridx);
      const vc = Number(td.dataset.vc);
      if (ridx !== state.selection.endR || vc !== state.selection.endC) {
        state.selection.endR = ridx;
        state.selection.endC = vc;
        refreshSelectionVisuals();
      }
    };

    wrap.ondblclick = (ev) => {
      const td = ev.target.closest('td[data-selectable="1"]');
      if (!td) return;
      if (td.classList.contains("cell-num")) {
        toggleCellInCalc(pane, td);
      } else {
        const tr = td.closest("tr");
        if (!tr) return;
        const rNum = Number(tr.dataset.r);
        if (pane.pinnedRows.has(rNum)) pane.pinnedRows.delete(rNum);
        else pane.pinnedRows.add(rNum);
        tr.classList.toggle("row-pinned", pane.pinnedRows.has(rNum));
      }
    };

    wrap.oncontextmenu = (ev) => {
      const td = ev.target.closest('td[data-selectable="1"]');
      if (!td) return;
      ev.preventDefault();
      const ridx = Number(td.dataset.ridx);
      const vc = Number(td.dataset.vc);
      const inCurSel =
        state.selection.paneUid === pane.uid &&
        ridx >= Math.min(state.selection.startR, state.selection.endR) &&
        ridx <= Math.max(state.selection.startR, state.selection.endR) &&
        vc >= Math.min(state.selection.startC, state.selection.endC) &&
        vc <= Math.max(state.selection.startC, state.selection.endC);

      if (!inCurSel) {
        state.selection = {
          paneUid: pane.uid,
          startR: ridx,
          startC: vc,
          endR: ridx,
          endC: vc,
          dragging: false,
          stats: null,
        };
        refreshSelectionVisuals();
      }
      copyCurrentSelection();
    };
  }

  function selectEntireColumn(pane, blockId, vc) {
    const wrap = $(`wrap_${pane.uid}`);
    if (!wrap) return;
    const tds = Array.from(
      wrap.querySelectorAll(
        `td[data-selectable="1"][data-block-id="${blockId}"][data-vc="${vc}"][data-is-total="0"]`
      )
    );
    if (tds.length === 0) return;
    const ridxs = tds.map((t) => Number(t.dataset.ridx));
    state.selection = {
      paneUid: pane.uid,
      startR: Math.min(...ridxs),
      startC: vc,
      endR: Math.max(...ridxs),
      endC: vc,
      dragging: false,
      stats: null,
    };
    refreshSelectionVisuals();
  }

  function clearSelection() {
    state.selection = {
      paneUid: null,
      startR: -1,
      startC: -1,
      endR: -1,
      endC: -1,
      dragging: false,
      stats: null,
    };
    document.querySelectorAll(".cell-in-selection, .cell-focused").forEach((el) => {
      el.classList.remove("cell-in-selection", "cell-focused");
    });
    renderSelectionStatsBar();
  }

  function refreshSelectionVisuals() {
    document.querySelectorAll(".cell-in-selection, .cell-focused").forEach((el) => {
      el.classList.remove("cell-in-selection", "cell-focused");
    });

    const sel = state.selection;
    if (!sel.paneUid || sel.startR < 0) {
      sel.stats = null;
      renderSelectionStatsBar();
      return;
    }

    const wrap = $(`wrap_${sel.paneUid}`);
    if (!wrap) return;

    const rMin = Math.min(sel.startR, sel.endR);
    const rMax = Math.max(sel.startR, sel.endR);
    const cMin = Math.min(sel.startC, sel.endC);
    const cMax = Math.max(sel.startC, sel.endC);

    let numCount = 0;
    let sum = 0;
    let allPct = true;
    let cellCount = 0;

    wrap.querySelectorAll('td[data-selectable="1"]').forEach((td) => {
      const r = Number(td.dataset.ridx);
      const c = Number(td.dataset.vc);
      if (r >= rMin && r <= rMax && c >= cMin && c <= cMax) {
        cellCount += 1;
        if (r === sel.startR && c === sel.startC) {
          td.classList.add("cell-focused");
        } else {
          td.classList.add("cell-in-selection");
        }
        if (td.classList.contains("cell-num")) {
          numCount += 1;
          sum += Number(td.dataset.raw);
          if (td.dataset.pct !== "1") allPct = false;
        }
      }
    });

    if (numCount >= 2) {
      const pane = state.panes.find((p) => p.uid === sel.paneUid);
      sel.stats = {
        count: numCount,
        cellCount,
        sum,
        avg: sum / numCount,
        allPct,
        paneUid: sel.paneUid,
        desc: pane ? `${pane.entry.category} ${pane.entry.label} · ${pane.sheetName}` : "选区",
      };
    } else {
      sel.stats = null;
    }
    renderSelectionStatsBar();
  }

  function renderSelectionStatsBar() {
    const bar = $("selectionStatsBar");
    const txt = $("selectionStatsText");
    const st = state.selection.stats;
    if (!st) {
      bar.classList.add("hidden");
      return;
    }
    txt.textContent = `选区 ${st.count} 格 · 求和 ${formatNumber(st.sum, st.allPct)} · 均值 ${formatNumber(
      st.avg,
      st.allPct
    )}`;
    bar.classList.remove("hidden");
  }

  function copyCurrentSelection() {
    const sel = state.selection;
    if (!sel.paneUid || sel.startR < 0) return false;
    const wrap = $(`wrap_${sel.paneUid}`);
    if (!wrap) return false;

    const rMin = Math.min(sel.startR, sel.endR);
    const rMax = Math.max(sel.startR, sel.endR);
    const cMin = Math.min(sel.startC, sel.endC);
    const cMax = Math.max(sel.startC, sel.endC);

    const rowMap = new Map();
    wrap.querySelectorAll('td[data-selectable="1"]').forEach((td) => {
      const r = Number(td.dataset.ridx);
      const c = Number(td.dataset.vc);
      if (r >= rMin && r <= rMax && c >= cMin && c <= cMax) {
        if (!rowMap.has(r)) rowMap.set(r, []);
        rowMap.get(r).push({ c, text: td.textContent.trim() });
      }
    });

    if (rowMap.size === 0) return false;
    const lines = Array.from(rowMap.keys())
      .sort((a, b) => a - b)
      .map((r) =>
        rowMap
          .get(r)
          .sort((a, b) => a.c - b.c)
          .map((x) => x.text)
          .join("\t")
      );
    const tsv = lines.join("\n");
    const totalCells = Array.from(rowMap.values()).reduce((acc, arr) => acc + arr.length, 0);
    copyText(tsv, totalCells === 1 ? `已复制「${tsv}」` : `已复制选区（共 ${totalCells} 格，可直接粘贴到表格）`);
    return true;
  }

  window.addEventListener("keydown", (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.key.toLowerCase() !== "c") return;
    const activeTag = (document.activeElement?.tagName || "").toLowerCase();
    if (activeTag === "input" || activeTag === "textarea") return;
    if (window.getSelection && window.getSelection().toString()) return;
    if (state.selection.paneUid && state.selection.startR >= 0) {
      ev.preventDefault();
      copyCurrentSelection();
    }
  });

  // ============================================================
  // 即点即算：双击加入/取消 + 拖拽重排 + 常驻合计 + 合并为合计项
  // ============================================================
  function toggleCellInCalc(pane, td) {
    const coord = td.dataset.coord;
    const existingIdx = state.calcItems.findIndex(
      (it) => !it.isSum && it.paneUid === pane.uid && it.coord === coord
    );

    if (existingIdx !== -1) {
      state.calcItems.splice(existingIdx, 1);
      td.classList.remove("cell-picked");
      renderCalcDock();
      return;
    }

    const raw = Number(td.dataset.raw);
    const isPercent = td.dataset.pct === "1";
    const display = td.textContent.trim();
    const rowLabel = td.dataset.rowLabel || "";
    const srcLabel = `${pane.entry.category} ${pane.entry.label} · ${pane.sheetName}${
      rowLabel ? ` · ${rowLabel}` : ""
    } (${coord})`;

    state.calcItems.push({
      id: `c_${calcSeq++}`,
      raw,
      display,
      isPercent,
      isSum: false,
      source: srcLabel,
      shortLabel: `${pane.entry.label}${rowLabel ? ` ${rowLabel}` : ""}`,
      paneUid: pane.uid,
      coord,
    });
    td.classList.add("cell-picked");
    $("calcDock").classList.remove("collapsed");
    renderCalcDock();
  }

  function pushSelectionStatToCalc(mode) {
    const st = state.selection.stats;
    if (!st) return;
    const val = mode === "avg" ? st.avg : st.sum;
    const tag = mode === "avg" ? `${st.count}格均值` : `${st.count}格求和`;
    state.calcItems.push({
      id: `c_${calcSeq++}`,
      raw: val,
      display: formatNumber(val, st.allPct),
      isPercent: st.allPct,
      isSum: true,
      source: `${st.desc} (${tag})`,
      shortLabel: tag,
      paneUid: st.paneUid,
      coord: "",
    });
    $("calcDock").classList.remove("collapsed");
    renderCalcDock();
  }

  function collapseItemsIntoSingleSum() {
    if (state.calcItems.length < 2) return;
    const items = state.calcItems;
    const sum = items.reduce((acc, x) => acc + x.raw, 0);
    const allPct = items.every((x) => x.isPercent);
    const detail = items.map((x) => `${x.shortLabel}(${x.display})`).join(" + ");
    state.calcItems = [
      {
        id: `c_${calcSeq++}`,
        raw: sum,
        display: formatNumber(sum, allPct),
        isPercent: allPct,
        isSum: true,
        source: `合并合计: ${detail}`,
        shortLabel: `${items.length}项合计`,
        paneUid: "",
        coord: "",
      },
    ];
    document.querySelectorAll("td.cell-picked").forEach((el) => el.classList.remove("cell-picked"));
    renderCalcDock();
  }

  function syncPickedCellsDOM() {
    document.querySelectorAll("td.cell-picked").forEach((el) => el.classList.remove("cell-picked"));
    for (const it of state.calcItems) {
      if (it.isSum || !it.paneUid || !it.coord) continue;
      const wrap = $(`wrap_${it.paneUid}`);
      const td = wrap?.querySelector(`td[data-coord="${it.coord}"]`);
      if (td) td.classList.add("cell-picked");
    }
  }

  function renderCalcDock() {
    const listEl = $("calcItemsList");
    const resEl = $("calcResultsArea");
    const items = state.calcItems;

    $("btnCollapseSum").classList.toggle("hidden", items.length < 2);

    if (items.length === 0) {
      listEl.innerHTML = `<div class="calc-empty-hint">双击（或 Alt+单击）表格数字加入计算，再次双击取消；下方卡片支持鼠标拖拽调整先后顺序。</div>`;
      resEl.innerHTML = `<div class="calc-empty-hint">选 2 个数字同步计算合计、增减额、同比增速、占比与百分点 (BP)；可点击「合并为合计项」继续与他期算同比。</div>`;
      return;
    }

    listEl.innerHTML = items
      .map(
        (it, idx) => `
      <div class="calc-pill" draggable="true" data-calc-id="${it.id}" title="拖动可调整顺序｜${escapeHtml(it.source)}">
        <span class="calc-drag-handle" aria-hidden="true">⋮⋮</span>
        <span class="calc-pill-idx">${idx + 1}</span>
        <span class="calc-pill-val">${escapeHtml(it.display)}</span>
        <span class="calc-pill-src">${escapeHtml(it.source)}</span>
        <button class="calc-pill-del" data-del-id="${it.id}" title="移除">✕</button>
      </div>`
      )
      .join("");

    listEl.querySelectorAll(".calc-pill-del").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        state.calcItems = state.calcItems.filter((x) => x.id !== btn.dataset.delId);
        renderCalcDock();
        syncPickedCellsDOM();
      });
    });

    listEl.querySelectorAll(".calc-pill").forEach((pill) => {
      pill.addEventListener("dragstart", (ev) => {
        state.pillDragId = pill.dataset.calcId;
        pill.classList.add("dragging");
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", state.pillDragId);
      });
      pill.addEventListener("dragover", (ev) => {
        ev.preventDefault();
        if (pill.dataset.calcId !== state.pillDragId) pill.classList.add("drag-over");
      });
      pill.addEventListener("dragleave", () => pill.classList.remove("drag-over"));
      pill.addEventListener("drop", (ev) => {
        ev.preventDefault();
        pill.classList.remove("drag-over");
        const fromId = state.pillDragId || ev.dataTransfer.getData("text/plain");
        const toId = pill.dataset.calcId;
        if (!fromId || !toId || fromId === toId) return;
        const fromIdx = state.calcItems.findIndex((x) => x.id === fromId);
        const toIdx = state.calcItems.findIndex((x) => x.id === toId);
        if (fromIdx === -1 || toIdx === -1) return;
        const [moved] = state.calcItems.splice(fromIdx, 1);
        state.calcItems.splice(toIdx, 0, moved);
        renderCalcDock();
      });
      pill.addEventListener("dragend", () => {
        state.pillDragId = null;
        pill.classList.remove("dragging");
        listEl.querySelectorAll(".calc-pill.drag-over").forEach((el) => el.classList.remove("drag-over"));
      });
    });

    if (items.length === 1) {
      resEl.innerHTML = `<div class="calc-empty-hint">已选第 1 项 <strong>${escapeHtml(
        items[0].display
      )}</strong>，再双击 1 个数字即可算出合计、增减额、同比增速与百分点 (BP)。</div>`;
      return;
    }

    if (items.length === 2) {
      const [a, b] = items;
      const sum = a.raw + b.raw;
      const diff = a.raw - b.raw;
      const isPctPair = a.isPercent || b.isPercent;
      const growth = b.raw !== 0 ? (diff / Math.abs(b.raw)) * 100 : null;
      const ratio = b.raw !== 0 ? (a.raw / b.raw) * 100 : null;
      const pctPoints = diff * 100;
      const bps = diff * 10000;
      const dirCls = diff > 0 ? "up" : diff < 0 ? "down" : "";

      let conclusion = "";
      if (isPctPair) {
        const dirWord = diff >= 0 ? "上升" : "下降";
        conclusion = `${a.shortLabel}(${a.display}) 较 ${b.shortLabel}(${b.display}) ${dirWord} ${Math.abs(
          pctPoints
        ).toFixed(2)} 个百分点（${signed(bps)} BP）`;
      } else {
        const dirWord = diff >= 0 ? "增长" : "下降";
        const gText = growth !== null ? `，增速 ${growth >= 0 ? "+" : ""}${growth.toFixed(2)}%` : "";
        conclusion = `${a.shortLabel}(${a.display}) 较 ${b.shortLabel}(${b.display}) ${dirWord} ${formatNumber(
          Math.abs(diff)
        )}${gText}；两项合计 ${formatNumber(sum)}`;
      }

      const cards = [
        `<div class="metric-cell">
          <div class="metric-label">合计 (1 + 2)</div>
          <div class="metric-value">${formatNumber(sum, isPctPair)}</div>
        </div>`,
      ];

      if (isPctPair) {
        cards.push(`
          <div class="metric-cell">
            <div class="metric-label">百分点变化 (1 - 2)</div>
            <div class="metric-value ${dirCls}">${pctPoints >= 0 ? "+" : ""}${pctPoints.toFixed(2)} pct</div>
          </div>
          <div class="metric-cell">
            <div class="metric-label">基点变化 (BP)</div>
            <div class="metric-value ${dirCls}">${bps >= 0 ? "+" : ""}${bps.toFixed(1)} BP</div>
          </div>`);
      } else {
        cards.push(`
          <div class="metric-cell">
            <div class="metric-label">增减额 (1 - 2)</div>
            <div class="metric-value ${dirCls}">${signed(diff)}</div>
          </div>`);
      }

      cards.push(`
        <div class="metric-cell">
          <div class="metric-label">同比 / 相对增速</div>
          <div class="metric-value ${dirCls}">${growth !== null ? `${growth >= 0 ? "+" : ""}${growth.toFixed(2)}%` : "-"}</div>
        </div>
        <div class="metric-cell">
          <div class="metric-label">比值 / 占比 (1 ÷ 2)</div>
          <div class="metric-value">${ratio !== null ? `${ratio.toFixed(2)}%` : "-"}</div>
        </div>`);

      resEl.innerHTML = `
        <div class="metric-strip">${cards.join("")}</div>
        <div class="calc-conclusion-row">
          <span class="calc-conclusion-text" title="${escapeHtml(conclusion)}">${escapeHtml(conclusion)}</span>
          <div class="calc-conclusion-actions">
            <button class="text-action-btn" id="btnCopyConclusion">复制结论</button>
            <button class="text-action-btn" id="btnSaveMemo">存入备忘录</button>
          </div>
        </div>`;

      $("btnCopyConclusion").addEventListener("click", () => copyText(conclusion));
      $("btnSaveMemo").addEventListener("click", () => addMemo(conclusion));
      return;
    }

    const vals = items.map((x) => x.raw);
    const anyPct = items.some((x) => x.isPercent);
    const sum = vals.reduce((a, b) => a + b, 0);
    const avg = sum / vals.length;
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);

    const first = items[0];
    const last = items[items.length - 1];
    const periods = items.length - 1;
    let cagrText = "-";
    if (first.raw > 0 && last.raw > 0) {
      const cagr = (Math.pow(last.raw / first.raw, 1 / periods) - 1) * 100;
      cagrText = `${cagr >= 0 ? "+" : ""}${cagr.toFixed(2)}%`;
    }

    const stepsHtml = [];
    const stepsText = [];
    for (let i = 1; i < items.length; i++) {
      const prev = items[i - 1];
      const cur = items[i];
      const d = cur.raw - prev.raw;
      if (anyPct) {
        const pp = d * 100;
        const txt = `${i}→${i + 1}: ${pp >= 0 ? "+" : ""}${pp.toFixed(2)}pct`;
        stepsHtml.push(`<span>${txt}</span>`);
        stepsText.push(txt);
      } else {
        const g = prev.raw !== 0 ? ((d / Math.abs(prev.raw)) * 100).toFixed(2) + "%" : "-";
        const txt = `${i}→${i + 1}: ${signed(d)} (${d >= 0 ? "+" : ""}${g})`;
        stepsHtml.push(`<span>${txt}</span>`);
        stepsText.push(txt);
      }
    }

    const conclusion = `共 ${items.length} 项：合计 ${formatNumber(sum, anyPct)}，均值 ${formatNumber(
      avg,
      anyPct
    )}，复合增速 ${cagrText}；逐期变动：${stepsText.join("；")}`;

    resEl.innerHTML = `
      <div class="metric-strip">
        <div class="metric-cell">
          <div class="metric-label">合计 (${items.length}项)</div>
          <div class="metric-value">${formatNumber(sum, anyPct)}</div>
        </div>
        <div class="metric-cell">
          <div class="metric-label">平均值</div>
          <div class="metric-value">${formatNumber(avg, anyPct)}</div>
        </div>
        <div class="metric-cell">
          <div class="metric-label">最小 / 最大</div>
          <div class="metric-value">${formatNumber(minV, anyPct)} / ${formatNumber(maxV, anyPct)}</div>
        </div>
        <div class="metric-cell">
          <div class="metric-label">期均复合增速</div>
          <div class="metric-value">${cagrText}</div>
        </div>
      </div>
      <div class="series-steps">${stepsHtml.join("")}</div>
      <div class="calc-conclusion-row">
        <span class="calc-conclusion-text" title="${escapeHtml(conclusion)}">${escapeHtml(conclusion)}</span>
        <div class="calc-conclusion-actions">
          <button class="text-action-btn" id="btnCopyConclusion">复制结论</button>
          <button class="text-action-btn" id="btnSaveMemo">存入备忘录</button>
        </div>
      </div>`;

    $("btnCopyConclusion").addEventListener("click", () => copyText(conclusion));
    $("btnSaveMemo").addEventListener("click", () => addMemo(conclusion));
  }

  function addMemo(text) {
    const timeStr = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    state.memoItems.unshift({ id: Date.now(), time: timeStr, text });
    renderMemo();
    showToast("已存入计算备忘录");
  }

  function renderMemo() {
    $("memoCount").textContent = String(state.memoItems.length);
    const list = $("memoList");
    if (state.memoItems.length === 0) {
      list.innerHTML = `<div class="calc-empty-hint">暂无暂存记录</div>`;
      return;
    }
    list.innerHTML = state.memoItems
      .map(
        (m) => `
      <div class="memo-item">
        <span><small style="color:#64748b">[${m.time}]</small> ${escapeHtml(m.text)}</span>
        <div style="display:flex;gap:4px;flex-shrink:0">
          <button class="text-action-btn" data-copy-memo="${m.id}">复制</button>
          <button class="icon-btn-sm" data-del-memo="${m.id}" title="删除" aria-label="删除">${ICON_TRASH}</button>
        </div>
      </div>`
      )
      .join("");

    list.querySelectorAll("[data-copy-memo]").forEach((b) => {
      b.addEventListener("click", () => {
        const item = state.memoItems.find((x) => String(x.id) === b.dataset.copyMemo);
        if (item) copyText(item.text);
      });
    });
    list.querySelectorAll("[data-del-memo]").forEach((b) => {
      b.addEventListener("click", () => {
        state.memoItems = state.memoItems.filter((x) => String(x.id) !== b.dataset.delMemo);
        renderMemo();
      });
    });
  }

  async function copyText(text, msg = "已复制到剪贴板") {
    try {
      await navigator.clipboard.writeText(text);
      showToast(msg);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      showToast(msg);
    }
  }

  async function openInOS(relPath, reveal) {
    try {
      await apiPost("/api/open-file", { path: relPath, reveal });
      showToast(reveal ? "已在文件管理器中定位" : "已唤起本地表格软件打开原文件");
    } catch (err) {
      showToast(`打开失败: ${err.message}`, 3200);
    }
  }

  // ============================================================
  // 跨表关键词搜索
  // ============================================================
  async function runGlobalSearch() {
    const kw = $("globalSearchInput").value.trim();
    if (!kw) {
      $("searchResultBar").classList.add("hidden");
      return;
    }
    if (state.panes.length === 0) {
      showToast("请先打开至少一张报表再搜索");
      return;
    }

    const targets = [];
    for (const p of state.panes) {
      for (const sh of p.entry.sheets) {
        targets.push({
          rel_path: p.relPath,
          sheet_name: sh,
          category: p.entry.category,
          ym: p.entry.ym,
        });
      }
    }

    try {
      const data = await apiPost("/api/search", { keyword: kw, targets });
      const bar = $("searchResultBar");
      const summary = $("searchResultSummary");
      const list = $("searchResultList");
      bar.classList.remove("hidden");
      summary.textContent = `关键词「${kw}」在当前已开报表中找到 ${data.count} 处匹配：`;

      if (data.hits.length === 0) {
        list.innerHTML = `<span class="section-meta">未找到匹配项</span>`;
        return;
      }

      list.innerHTML = data.hits
        .map(
          (h, idx) => `
        <button class="search-hit-chip" data-hit-idx="${idx}">
          ${escapeHtml(h.category)} ${escapeHtml(h.ym)} · ${escapeHtml(h.sheet_name)} [${h.coord}]：${escapeHtml(h.value)}
        </button>`
        )
        .join("");

      list.querySelectorAll(".search-hit-chip").forEach((btn) => {
        btn.addEventListener("click", () => {
          const hit = data.hits[Number(btn.dataset.hitIdx)];
          const pane = state.panes.find((p) => p.relPath === hit.rel_path);
          if (!pane) return;
          pane.highlightCoord = hit.coord;
          if (pane.sheetName !== hit.sheet_name) {
            switchPaneSheet(pane, hit.sheet_name, false);
          } else {
            updatePaneContentDOM(pane);
          }
        });
      });
    } catch (err) {
      showToast(`搜索失败: ${err.message}`, 3000);
    }
  }

  // ============================================================
  // 双模式配置弹窗（可视化表单 <-> 高级 JSON 双向同步）
  // ============================================================
  function showSettingsError(msg) {
    const el = $("settingsErrorBanner");
    if (!msg) {
      el.classList.add("hidden");
      el.textContent = "";
    } else {
      el.textContent = msg;
      el.classList.remove("hidden");
    }
  }

  function populateVisualFromDraft() {
    const cfg = state.settingsDraft;
    if (!cfg) return;
    $("inputDataRoot").value = cfg.data_root || "";
    $("inputAllowedFolders").value = (cfg.allowed_folders || []).join("\n");
    const parser = cfg.parser || {};
    $("inputMaxRows").value = parser.max_rows ?? 100;
    $("inputMaxCols").value = parser.max_cols ?? 50;
    $("chkSkipHiddenRows").checked = parser.skip_hidden_rows !== false;
    $("chkSkipHiddenCols").checked = parser.skip_hidden_cols !== false;
    renderFolderRulesEditor();
  }

  function collectVisualIntoDraft() {
    const cfg = state.settingsDraft ? JSON.parse(JSON.stringify(state.settingsDraft)) : {};
    cfg.data_root = $("inputDataRoot").value.trim();
    cfg.allowed_folders = $("inputAllowedFolders")
      .value.split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    cfg.parser = Object.assign({}, cfg.parser || {}, {
      max_rows: Number($("inputMaxRows").value) || 100,
      max_cols: Number($("inputMaxCols").value) || 50,
      skip_hidden_rows: $("chkSkipHiddenRows").checked,
      skip_hidden_cols: $("chkSkipHiddenCols").checked,
    });

    const folderRules = Object.assign({}, cfg.folder_rules || {});
    document.querySelectorAll("#folderRulesEditor .rule-row").forEach((row) => {
      const fname = row.dataset.folderName;
      if (!fname) return;
      const existing = Object.assign({}, folderRules[fname] || {});
      existing.strategy = row.querySelector(".rule-strategy").value;
      existing.recursive = row.querySelector(".rule-recursive").checked;
      const excl = row
        .querySelector(".rule-exclude")
        .value.split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (excl.length > 0) existing.exclude_sheets = excl;
      else delete existing.exclude_sheets;
      folderRules[fname] = existing;
    });
    cfg.folder_rules = folderRules;
    state.settingsDraft = cfg;
    return cfg;
  }

  function renderFolderRulesEditor() {
    const box = $("folderRulesEditor");
    const cfg = state.settingsDraft || {};
    const rules = cfg.folder_rules || {};

    const typedAllowed = $("inputAllowedFolders")
      .value.split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    const folderSet = new Set([
      ...(typedAllowed.length > 0 ? typedAllowed : state.detectedSubfolders),
      ...Object.keys(rules),
    ]);
    const folderNames = Array.from(folderSet);

    if (folderNames.length === 0) {
      box.innerHTML = `<div class="form-hint">当前目录暂无子文件夹，可先保存根目录路径或切换到「高级 JSON」预设规则。</div>`;
      return;
    }

    box.innerHTML = folderNames
      .map((fname) => {
        const r = rules[fname] || {};
        const strat = r.strategy || "all_sheets";
        const rec = Boolean(r.recursive);
        const excl = (r.exclude_sheets || []).join(", ");
        return `
        <div class="rule-row" data-folder-name="${escapeHtml(fname)}">
          <span class="rule-folder-name" title="${escapeHtml(fname)}">${escapeHtml(fname)}</span>
          <select class="rule-strategy" title="读取策略">
            <option value="all_sheets" ${strat === "all_sheets" ? "selected" : ""}>读取全部工作表</option>
            <option value="first_sheet_only" ${strat === "first_sheet_only" ? "selected" : ""}>仅读第一张工作表</option>
            <option value="selected_sheets" ${strat === "selected_sheets" ? "selected" : ""}>仅读指定工作表</option>
            <option value="latest_file_multi_period" ${strat === "latest_file_multi_period" ? "selected" : ""}>单文件多期Sheet聚合</option>
          </select>
          <label class="switch-inline" title="是否递归扫描子文件夹（如按年份建目录）">
            <input type="checkbox" class="rule-recursive" ${rec ? "checked" : ""} />
            <span>递归子目录</span>
          </label>
          <input type="text" class="rule-exclude" placeholder="排除Sheet(逗号分隔)" value="${escapeHtml(excl)}" />
        </div>`;
      })
      .join("");
  }

  function switchSettingsTab(nextTab) {
    if (state.settingsTab === nextTab) return;
    showSettingsError("");

    if (state.settingsTab === "visual" && nextTab === "json") {
      const draft = collectVisualIntoDraft();
      $("inputRawJson").value = JSON.stringify(draft, null, 2);
    } else if (state.settingsTab === "json" && nextTab === "visual") {
      try {
        state.settingsDraft = JSON.parse($("inputRawJson").value);
        populateVisualFromDraft();
      } catch (err) {
        showSettingsError(`JSON 语法有误，无法切回可视化视图：${err.message}`);
        return;
      }
    }

    state.settingsTab = nextTab;
    document.querySelectorAll(".modal-tab").forEach((t) => {
      const active = t.dataset.settingsTab === nextTab;
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", active ? "true" : "false");
    });
    $("settingsTabVisual").classList.toggle("hidden", nextTab !== "visual");
    $("settingsTabJson").classList.toggle("hidden", nextTab !== "json");
  }

  async function openSettingsModal() {
    try {
      const data = await apiGet("/api/config");
      state.config = data.config;
      state.settingsDraft = JSON.parse(JSON.stringify(data.config));
      state.detectedSubfolders = data.all_subfolders || [];
      showSettingsError("");

      $("resolvedRootPreview").textContent = `当前解析绝对路径：${data.resolved_data_root}`;

      const det = $("detectedSubfolders");
      if (state.detectedSubfolders.length > 0) {
        det.innerHTML =
          `<span class="form-hint" style="width:100%">当前目录下检测到的子文件夹（点击可加入白名单）：</span>` +
          state.detectedSubfolders
            .map((f) => `<span class="folder-tag" data-folder="${escapeHtml(f)}">+ ${escapeHtml(f)}</span>`)
            .join("");
        det.querySelectorAll(".folder-tag").forEach((tag) => {
          tag.addEventListener("click", () => {
            const fname = tag.dataset.folder;
            const lines = $("inputAllowedFolders")
              .value.split("\n")
              .map((s) => s.trim())
              .filter(Boolean);
            if (!lines.includes(fname)) {
              lines.push(fname);
              $("inputAllowedFolders").value = lines.join("\n");
              renderFolderRulesEditor();
            }
          });
        });
      } else {
        det.innerHTML = "";
      }

      // 默认打开可视化页签
      state.settingsTab = "visual";
      document.querySelectorAll(".modal-tab").forEach((t) => {
        const active = t.dataset.settingsTab === "visual";
        t.classList.toggle("active", active);
        t.setAttribute("aria-selected", active ? "true" : "false");
      });
      $("settingsTabVisual").classList.remove("hidden");
      $("settingsTabJson").classList.add("hidden");

      populateVisualFromDraft();
      $("inputRawJson").value = JSON.stringify(state.settingsDraft, null, 2);
      $("settingsModal").classList.remove("hidden");
    } catch (err) {
      showToast(`读取配置失败: ${err.message}`, 3000);
    }
  }

  async function saveSettings() {
    showSettingsError("");
    let payload;
    if (state.settingsTab === "json") {
      try {
        payload = JSON.parse($("inputRawJson").value);
      } catch (err) {
        showSettingsError(`JSON 格式错误：${err.message}`);
        return;
      }
    } else {
      payload = collectVisualIntoDraft();
    }

    try {
      const data = await apiPost("/api/config", Object.assign({ _replace_all: true }, payload));
      state.config = data.config;
      state.catalog = data.catalog;
      state.activeCategory = state.catalog.categories[0]?.name || null;
      state.activeMonthYm = state.catalog.all_yms[0] || null;
      state.quickMonth = null;
      state.selectedEntryIds.clear();
      renderNavigation();
      renderQuickDemos();
      $("settingsModal").classList.add("hidden");
      showToast("配置已保存并重新索引");
    } catch (err) {
      showSettingsError(err.message);
    }
  }

  // ============================================================
  // 初始化事件绑定
  // ============================================================
  function bindGlobalEvents() {
    $("btnToggleSidebar").addEventListener("click", () => {
      $("sidebar").classList.toggle("collapsed");
    });

    document.querySelectorAll(".seg-icon-btn").forEach((btn) => {
      btn.addEventListener("click", () => setDirection(btn.dataset.dir));
    });

    $("chkSyncSheet").addEventListener("change", (e) => {
      state.syncSheet = e.target.checked;
    });
    $("chkSyncScroll").addEventListener("change", (e) => {
      state.syncScroll = e.target.checked;
    });

    document.querySelectorAll(".mode-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        state.navMode = tab.dataset.mode;
        document.querySelectorAll(".mode-tab").forEach((t) => {
          const active = t === tab;
          t.classList.toggle("active", active);
          t.setAttribute("aria-selected", active ? "true" : "false");
        });
        $("panelByCategory").classList.toggle("hidden", state.navMode !== "by-category");
        $("panelByMonth").classList.toggle("hidden", state.navMode !== "by-month");
      });
    });

    document.querySelectorAll("#quickCountBar .qcount-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.quickLimit = Number(btn.dataset.limit);
        document.querySelectorAll("#quickCountBar .qcount-btn").forEach((b) => {
          b.classList.toggle("active", b === btn);
        });
        if (state.quickMonth !== null) {
          applyQuickComboSelection();
        }
      });
    });

    $("btnClearSelection").addEventListener("click", () => {
      state.quickMonth = null;
      state.selectedEntryIds.clear();
      renderCategoryQuickBars();
      renderCategoryEntries();
    });

    $("btnOpenSelected").addEventListener("click", () => {
      const entries = Array.from(state.selectedEntryIds)
        .map((id) => findEntryById(id))
        .filter(Boolean);
      openMultipleEntries(entries);
    });

    $("btnOpenAllInMonth").addEventListener("click", () => {
      const entries = getEntriesForMonth(state.activeMonthYm);
      openMultipleEntries(entries);
    });

    $("btnRefresh").addEventListener("click", () => loadCatalog(true));
    $("btnSettings").addEventListener("click", openSettingsModal);
    $("btnCloseSettings").addEventListener("click", () => $("settingsModal").classList.add("hidden"));
    $("btnCancelSettings").addEventListener("click", () => $("settingsModal").classList.add("hidden"));
    $("btnSaveSettings").addEventListener("click", saveSettings);

    document.querySelectorAll(".modal-tab").forEach((tab) => {
      tab.addEventListener("click", () => switchSettingsTab(tab.dataset.settingsTab));
    });

    $("btnSyncRulesFromFolders").addEventListener("click", () => {
      collectVisualIntoDraft();
      renderFolderRulesEditor();
    });

    $("btnFormatJson").addEventListener("click", () => {
      showSettingsError("");
      try {
        const parsed = JSON.parse($("inputRawJson").value);
        $("inputRawJson").value = JSON.stringify(parsed, null, 2);
      } catch (err) {
        showSettingsError(`JSON 格式错误：${err.message}`);
      }
    });

    $("btnLoadExampleJson").addEventListener("click", async () => {
      showSettingsError("");
      try {
        const data = await apiGet("/api/config/example");
        $("inputRawJson").value = JSON.stringify(data.example, null, 2);
        showToast("已载入默认示例模板（点击保存生效）");
      } catch (err) {
        showSettingsError(`读取示例失败：${err.message}`);
      }
    });

    $("btnGlobalSearch").addEventListener("click", runGlobalSearch);
    $("globalSearchInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") runGlobalSearch();
    });
    $("btnCloseSearch").addEventListener("click", () => $("searchResultBar").classList.add("hidden"));

    $("btnToggleCalc").addEventListener("click", () => {
      const dock = $("calcDock");
      dock.classList.toggle("collapsed");
      $("btnToggleCalc").textContent = dock.classList.contains("collapsed") ? "▸" : "▾";
    });

    $("btnAddSelSum").addEventListener("click", () => pushSelectionStatToCalc("sum"));
    $("btnAddSelAvg").addEventListener("click", () => pushSelectionStatToCalc("avg"));
    $("btnCollapseSum").addEventListener("click", collapseItemsIntoSingleSum);

    $("btnSwapItems").addEventListener("click", () => {
      if (state.calcItems.length < 2) return;
      [state.calcItems[0], state.calcItems[1]] = [state.calcItems[1], state.calcItems[0]];
      renderCalcDock();
    });

    $("btnClearCalc").addEventListener("click", () => {
      state.calcItems = [];
      renderCalcDock();
      syncPickedCellsDOM();
    });

    $("btnToggleMemo").addEventListener("click", () => {
      $("calcDock").classList.remove("collapsed");
      $("memoDrawer").classList.toggle("hidden");
    });
    $("btnCloseMemo").addEventListener("click", () => $("memoDrawer").classList.add("hidden"));
    $("btnClearMemo").addEventListener("click", () => {
      state.memoItems = [];
      renderMemo();
    });
    $("btnCopyAllMemo").addEventListener("click", () => {
      if (state.memoItems.length === 0) return;
      const all = state.memoItems.map((m, i) => `${i + 1}. ${m.text}`).join("\n");
      copyText(all);
    });
  }

  bindGlobalEvents();
  renderMemo();
  loadCatalog(false);
})();

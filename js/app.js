import {
  auth,
  db,
  googleProvider,
  OWNER_EMAIL,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch
} from "./firebase-config.js";

import {
  ALL_CONDITION_TAGS,
  CUSTOM_COLOR_PRESETS,
  PROXY_SERVICES,
  LIFECYCLE_STATUSES,
  SALES_CHANNELS,
  getTagColor,
  hexToRgba,
  formatHKD,
  formatForeign,
  formatDateDisplay,
  computeWatchCosts,
  round2,
  round5,
  parseBatchSortKey,
  APP_VERSION,
  APP_BUILD_DATE,
  LIGHT_THEME_PRESETS,
  DARK_THEME_PRESETS,
  FONT_PRESETS,
  FONT_SIZE_PRESETS,
  isColorDark,
  buildCustomModLabel,
  inferCustomModFromWatch,
  getSupersededConditionReason
} from "./constants.js";

import {
  uploadWatchPhoto,
  uploadPhotoFromUrl,
  syncPhotosListToCloudinary,
  isCloudinaryConfigured,
  getPhotoUrl,
  getWatchPhotos,
  isExternalPhotoUrl,
  isGithubPhotoUrl,
  upgradeYahooPhotoUrl,
  computeCloudinaryUsageStats,
  extractCloudinaryPublicId,
  findUnsharedCloudinaryPublicIds
} from "./cloudinary.js";
import {
  parseOrderText,
  runBrowserOCR,
  runGeminiVisionOCR,
  parseBulkPastedTableWithMeta,
  runBulkFileExtract,
  splitEqualExact,
  splitProportionalExact,
  applyFunbidSharedOrderSplits
} from "./ocr.js";
import {
  APPS_SCRIPT_FETCHER_CODE,
  extractModelFromTitle,
  extractModelsFromTitle,
  isPlaceholderModel,
  parseLetaoEndDate,
  fetchListingDetails,
  fetchLiveCloudinaryUsage,
  fetchCloudinaryResources,
  deleteCloudinaryPublicIds,
  extractPhotosFromClipboard,
  extractAuctionIdFromInput,
  buildBookmarkletHref
} from "./fetcher.js";
import {
  createUndoRedoManager,
  buildDiffSummary,
  applyDocSnapshots,
  loadChangeLogs,
  recordChangeLog,
  buildFullBackupPayload,
  validateBackupPayload,
  restoreBackupToFirestore
} from "./history.js";
import {
  importWatchListZip,
  importCellNotesFromXlsx,
  importCellNotesFromJson,
  exportToCSV,
  exportToJSON
} from "./importer.js";
import { renderA4PagesHTML } from "./labels.js";

const fsApi = { db, collection, doc, getDocs, setDoc, deleteDoc, writeBatch };
const undoManager = createUndoRedoManager(40);

const NOTE_EDIT_SVG = `<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>`;

const DEFAULT_THEME_PALETTE = {
  lightPreset: "gshock-navy",
  lightTopbar: "",
  lightThead: "",
  lightSurface: "",
  lightRowAlt: "",
  lightBtn: "",
  lightAccent: "",
  darkPreset: "gshock-black-red",
  darkTopbar: "",
  darkThead: "",
  darkSurface: "",
  darkRowAlt: "",
  darkBtn: "",
  darkAccent: "",
  fontFamily: "jakarta",
  fontSize: "m"
};

function loadSavedColWidths() {
  try {
    const parsed = JSON.parse(localStorage.getItem("wl_col_widths_v1") || "{}");
    return {
      compact: parsed && typeof parsed.compact === "object" ? parsed.compact : {},
      detailed: parsed && typeof parsed.detailed === "object" ? parsed.detailed : {}
    };
  } catch {
    return { compact: {}, detailed: {} };
  }
}

function loadSavedThemePalette() {
  try {
    const parsed = JSON.parse(localStorage.getItem("wl_theme_palette_v1") || "{}");
    return { ...DEFAULT_THEME_PALETTE, ...(parsed && typeof parsed === "object" ? parsed : {}) };
  } catch {
    return { ...DEFAULT_THEME_PALETTE };
  }
}

// ==================== STATE ====================
const state = {
  user: null,
  activeTab: "watches",
  activeDrawer: null, // null | 'analytics' | 'history'
  bulkJobRunning: false,
  viewMode: "table", // 'table' | 'grid'
  columnsMode: localStorage.getItem("wl_cols_mode") || "compact", // 'compact' | 'detailed'
  rowDensity: localStorage.getItem("wl_row_density") || "normal", // 'compact' | 'normal' | 'expand'
  scrollBoxMode: localStorage.getItem("wl_scroll_box") === "1",
  colWidths: loadSavedColWidths(),
  themePalette: loadSavedThemePalette(),
  watchModalTab: "core",
  wfModState: { part: "", colorHex: "", colorName: "", transparent: false, extraNote: "" },
  npModState: { part: "", colorHex: "", colorName: "", transparent: false, extraNote: "" },
  tagManageMode: false,
  cloudCleanupScan: null,
  cloudinaryLiveUsage: null,
  cloudinaryLiveLoading: false,
  cloudinaryLiveError: "",
  groupByBatch: true,
  collapsedBatches: new Set(),
  watches: [],
  parts: [],
  changeLogs: [],
  settings: {
    cloudinaryCloudName: "",
    cloudinaryUploadPreset: "",
    cloudinaryFolder: "watch-list",
    listingFetcherUrl: "",
    autoDeleteCloudinaryPhotos: true,
    customConditionTags: null,
    customColorPresets: []
  },
  filters: {
    search: "",
    batch: "",
    status: "",
    proxy: "",
    condition: "",
    color: "",
    sort: "batch-desc",
    page: 1,
    batchesPerPage: 5, // 'all' or number when grouped by batch
    itemsPerPage: 50   // 'all' or number when ungrouped
  },
  partFilters: {
    search: "",
    status: "",
    proxy: ""
  },
  logFilters: {
    type: "",
    search: ""
  },
  selectedWatchIds: new Set(),
  lastCheckedWatchId: null,
  beSelectedConditions: new Set(),
  beSelectedColor: "",
  pendingRestorePayload: null,
  labelQueue: [],
  selectedConditions: new Set(),
  selectedCustomColor: "",
  watchFormDirty: false,
  watchModalPhotos: [],
  watchModalPhotoBytes: {},
  lightboxState: { watchId: null, photos: [], index: 0, title: "", sub: "" },
  popoverWatchId: null,
  popoverConditions: new Set(),
  notePopoverWatchId: null,
  costPopoverWatchId: null,
  bkSplitPopoverIdx: null,
  bulkRows: []
};

// ==================== HELPERS ====================
const $ = (id) => document.getElementById(id);

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toast(msg, type = "info") {
  const stack = $("toast-stack");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s";
    setTimeout(() => el.remove(), 260);
  }, 3400);
}

function openModal(id) {
  $(id).classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeModal(id, force = false) {
  if (!force && id === "watch-modal" && state.watchFormDirty) {
    if (!confirm("You have unsaved changes. Discard and close?")) return;
  }
  if (id === "watch-modal") state.watchFormDirty = false;
  if (id === "bulk-modal") $("bk-split-popover").classList.add("hidden");
  $(id).classList.add("hidden");
  if (!document.querySelector(".modal-backdrop:not(.hidden)")) {
    document.body.style.overflow = "";
  }
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function statusChipHTML(status) {
  const found = LIFECYCLE_STATUSES.find((s) => s.value === status);
  const color = found ? found.color : status === "Sold" ? "sold" : "neutral";
  return `<span class="chip chip-${color}">${escHtml(status || "In Stock")}</span>`;
}

function fmtShortMoney(val, currency = "HKD") {
  const n = Number(val) || 0;
  if (n === 0) return "—";
  if (currency === "JPY") return `¥${Math.round(n).toLocaleString("en-US")}`;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function clearAutofilledSearchInputs() {
  ["wl-search", "parts-search", "log-search"].forEach((id) => {
    const el = $(id);
    if (el && document.activeElement !== el) {
      el.value = "";
      el.setAttribute("readonly", "readonly");
    }
  });
  state.filters.search = "";
  state.partFilters.search = "";
}

// ==================== DARK / LIGHT THEME & COLOR STUDIO ====================
function initTheme() {
  const saved = localStorage.getItem("wl_theme");
  const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  applyTheme(saved || (prefersDark ? "dark" : "light"));
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("wl_theme", theme);
  const btn = $("btn-theme-toggle");
  if (btn) btn.textContent = theme === "dark" ? "☀️" : "🌙";
  applyThemePalette();
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme") || "light";
  applyTheme(cur === "dark" ? "light" : "dark");
}

function resolveActivePaletteColors(mode) {
  const pal = state.themePalette || DEFAULT_THEME_PALETTE;
  if (mode === "dark") {
    const preset = DARK_THEME_PRESETS.find((p) => p.id === pal.darkPreset) || DARK_THEME_PRESETS[0];
    const topbarStart = pal.darkTopbar || preset.topbar;
    const topbarEnd = pal.darkTopbar ? pal.darkTopbar : (preset.topbarEnd || preset.topbar);
    const thead = pal.darkThead || preset.thead;
    const surface = pal.darkSurface || preset.surface || "#121318";
    const rowAlt = pal.darkRowAlt || preset.rowAlt || "#171920";
    const btn = pal.darkBtn || preset.btn || "#e11d2e";
    const accent = pal.darkAccent || preset.accent || "#fbbf24";
    return { preset, topbarStart, topbarEnd, thead, surface, rowAlt, btn, accent };
  }
  const preset = LIGHT_THEME_PRESETS.find((p) => p.id === pal.lightPreset) || LIGHT_THEME_PRESETS[0];
  const topbarStart = pal.lightTopbar || preset.topbar;
  const topbarEnd = pal.lightTopbar ? pal.lightTopbar : (preset.topbarEnd || preset.topbar);
  const thead = pal.lightThead || preset.thead;
  const surface = pal.lightSurface || preset.surface || "#ffffff";
  const rowAlt = pal.lightRowAlt || preset.rowAlt || "#f8fafc";
  const btn = pal.lightBtn || preset.btn || "#2563eb";
  const accent = pal.lightAccent || preset.accent || "#b45309";
  return { preset, topbarStart, topbarEnd, thead, surface, rowAlt, btn, accent };
}

function applyThemePalette() {
  const root = document.documentElement;
  const mode = root.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const pal = state.themePalette || DEFAULT_THEME_PALETTE;
  const { preset, topbarStart, topbarEnd, thead, surface, rowAlt, btn, accent } = resolveActivePaletteColors(mode);

  if (mode === "dark") {
    root.setAttribute("data-dark-scheme", preset.darkScheme || "midnight");
  } else {
    root.removeAttribute("data-dark-scheme");
  }

  const topbarDark = isColorDark(topbarStart);
  const theadDark = isColorDark(thead);
  const btnDark = isColorDark(btn);

  const bgCss = topbarStart.toLowerCase() === topbarEnd.toLowerCase()
    ? topbarStart
    : `linear-gradient(120deg, ${topbarStart} 0%, ${topbarEnd} 100%)`;

  root.style.setProperty("--topbar-bg", bgCss);
  root.style.setProperty("--topbar-ink", topbarDark ? "#f8fafc" : "#0f172a");
  root.style.setProperty("--topbar-ink-muted", topbarDark ? "rgba(248, 250, 252, 0.80)" : "#475569");
  root.style.setProperty("--topbar-border", topbarDark ? "rgba(255, 255, 255, 0.16)" : "#dfe5ee");
  root.style.setProperty("--topbar-tab-hover", topbarDark ? "rgba(255, 255, 255, 0.12)" : "#eef2f7");
  root.style.setProperty("--topbar-tab-active-bg", btn);
  root.style.setProperty("--topbar-tab-active-ink", btnDark ? "#ffffff" : "#0f172a");
  root.style.setProperty("--topbar-btn-bg", topbarDark ? "rgba(255, 255, 255, 0.12)" : "#f1f5f9");
  root.style.setProperty("--topbar-btn-hover", topbarDark ? "rgba(255, 255, 255, 0.22)" : "#e2e8f0");
  root.style.setProperty("--topbar-btn-border", topbarDark ? "rgba(255, 255, 255, 0.24)" : "#cbd5e1");
  root.style.setProperty("--topbar-btn-ink", topbarDark ? "#f8fafc" : "#0f172a");
  root.style.setProperty("--topbar-badge-bg", topbarDark ? "rgba(255, 255, 255, 0.16)" : "var(--accent-soft)");
  root.style.setProperty("--topbar-badge-ink", topbarDark ? "#fde68a" : "var(--accent-ink)");
  root.style.setProperty("--topbar-badge-border", topbarDark ? "rgba(255, 255, 255, 0.28)" : "rgba(217, 119, 6, 0.35)");

  root.style.setProperty("--thead-bg", thead);
  root.style.setProperty("--thead-ink", theadDark ? "#f8fafc" : "#0f2952");
  root.style.setProperty("--thead-border", theadDark ? "rgba(255, 255, 255, 0.22)" : "rgba(15, 41, 82, 0.24)");
  root.style.setProperty("--thead-divider", theadDark ? "rgba(255, 255, 255, 0.24)" : "rgba(15, 41, 82, 0.26)");
  root.style.setProperty("--col-divider", mode === "dark" ? "rgba(148, 163, 184, 0.16)" : "rgba(100, 116, 139, 0.26)");

  root.style.setProperty("--table-surface", surface);
  root.style.setProperty("--table-row-alt", rowAlt);
  root.style.setProperty("--btn-primary-bg", btn);
  root.style.setProperty("--btn-primary-ink", btnDark ? "#ffffff" : "#0f172a");
  root.style.setProperty("--total-cost-ink", accent);

  const fontObj = FONT_PRESETS.find((f) => f.id === pal.fontFamily) || FONT_PRESETS[0];
  const sizeObj = FONT_SIZE_PRESETS.find((s) => s.id === pal.fontSize) || FONT_SIZE_PRESETS[1];
  root.style.setProperty("--table-font-family", fontObj.css);
  root.style.setProperty("--table-font-size", sizeObj.px);

  if (!$("theme-popover")?.classList.contains("hidden")) {
    renderThemePopover();
  }
}

function renderThemePopover() {
  const mode = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const pal = state.themePalette || DEFAULT_THEME_PALETTE;
  const lightBox = $("tp-light-presets");
  const darkBox = $("tp-dark-presets");
  if (!lightBox || !darkBox) return;

  const hasLightCustom = Boolean(pal.lightTopbar || pal.lightThead || pal.lightSurface || pal.lightRowAlt || pal.lightBtn || pal.lightAccent);
  const hasDarkCustom = Boolean(pal.darkTopbar || pal.darkThead || pal.darkSurface || pal.darkRowAlt || pal.darkBtn || pal.darkAccent);

  lightBox.innerHTML = LIGHT_THEME_PRESETS.map((p) => {
    const sel = pal.lightPreset === p.id && !hasLightCustom;
    return `
      <button type="button" class="tp-preset-btn ${sel ? "selected" : ""}" data-tp-light="${escHtml(p.id)}">
        <span class="tp-swatch-pair"><i style="background:${p.topbar};"></i><i style="background:${p.thead};"></i><i style="background:${p.btn}; width:7px;"></i></span>
        <span>${escHtml(p.name)}</span>
      </button>
    `;
  }).join("");

  darkBox.innerHTML = DARK_THEME_PRESETS.map((p) => {
    const sel = pal.darkPreset === p.id && !hasDarkCustom;
    return `
      <button type="button" class="tp-preset-btn ${sel ? "selected" : ""}" data-tp-dark="${escHtml(p.id)}">
        <span class="tp-swatch-pair"><i style="background:${p.topbar};"></i><i style="background:${p.thead};"></i><i style="background:${p.btn}; width:7px;"></i></span>
        <span>${escHtml(p.name)}</span>
      </button>
    `;
  }).join("");

  const active = resolveActivePaletteColors(mode);
  const badge = $("tp-mode-badge");
  if (badge) {
    badge.textContent = mode === "dark" ? "Night Mode" : "Light Mode";
    badge.className = mode === "dark" ? "chip chip-red" : "chip chip-blue";
  }
  if ($("tp-topbar-color")) $("tp-topbar-color").value = active.topbarStart;
  if ($("tp-thead-color")) $("tp-thead-color").value = active.thead;
  if ($("tp-surface-color")) $("tp-surface-color").value = active.surface;
  if ($("tp-rowalt-color")) $("tp-rowalt-color").value = active.rowAlt;
  if ($("tp-btn-color")) $("tp-btn-color").value = active.btn;
  if ($("tp-accent-color")) $("tp-accent-color").value = active.accent;

  const fontSel = $("tp-font-family");
  if (fontSel) fontSel.value = pal.fontFamily || "jakarta";
  document.querySelectorAll("#tp-font-size-group [data-font-size]").forEach((b) => {
    b.classList.toggle("active", b.dataset.fontSize === (pal.fontSize || "m"));
  });
}

function openThemePopover(anchorEl) {
  const pop = $("theme-popover");
  if (!pop) return;
  if (!pop.classList.contains("hidden")) {
    pop.classList.add("hidden");
    return;
  }
  renderThemePopover();
  pop.classList.remove("hidden");
  const rect = anchorEl.getBoundingClientRect();
  positionFloatingCard(pop, rect.left - 270, rect.bottom + 8, 354, 480);
}

function applyTableLayoutPreferences() {
  const shell = $("wl-table-shell");
  if (shell) {
    shell.classList.toggle("rows-compact", state.rowDensity === "compact");
    shell.classList.toggle("rows-expand", state.rowDensity === "expand");
    shell.classList.toggle("scroll-box-mode", Boolean(state.scrollBoxMode));
  }
  $("btn-rows-compact")?.classList.toggle("active", state.rowDensity === "compact");
  $("btn-rows-normal")?.classList.toggle("active", state.rowDensity === "normal");
  $("btn-rows-expand")?.classList.toggle("active", state.rowDensity === "expand");
  $("btn-toggle-scroll-rows")?.classList.toggle("is-active", Boolean(state.scrollBoxMode));

  const batchBtn = $("btn-toggle-all-batches");
  if (batchBtn) {
    const allBatches = getSortedBatchList();
    const allCollapsed = allBatches.length > 0 && allBatches.every((b) => state.collapsedBatches.has(b));
    batchBtn.textContent = allCollapsed ? "▾ Expand All" : "▸ Collapse All";
  }
}

// ==================== DYNAMIC CONDITION TAGS & CUSTOM COLOR PRESETS ====================
function getEffectiveConditionTags() {
  const saved = state.settings?.customConditionTags;
  if (Array.isArray(saved) && saved.length) {
    return saved
      .map((item) => ({ tag: String(item.tag || "").trim(), color: String(item.color || getTagColor(item.tag)) }))
      .filter((item) => item.tag);
  }
  return ALL_CONDITION_TAGS.map(({ tag, color }) => ({ tag, color }));
}

function getEffectiveColorPresets() {
  const base = CUSTOM_COLOR_PRESETS.map((p) => ({ ...p, custom: false }));
  const extras = Array.isArray(state.settings?.customColorPresets) ? state.settings.customColorPresets : [];
  const seen = new Set(base.map((p) => `${p.hex.toLowerCase()}|${p.label.toLowerCase()}`));
  for (const item of extras) {
    const hex = String(item?.hex || "").trim();
    const label = String(item?.label || "").trim();
    if (!hex || !label) continue;
    const key = `${hex.toLowerCase()}|${label.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      base.push({ hex, label, custom: true });
    }
  }
  return base;
}

function rebuildConditionPickers() {
  const tags = getEffectiveConditionTags();
  const filterCond = $("wl-filter-condition");
  const curFilter = filterCond ? filterCond.value : "";
  if (filterCond) {
    filterCond.innerHTML = `<option value="">All Conditions</option>` +
      tags.map(({ tag }) => `<option value="${escHtml(tag)}">${escHtml(tag)}</option>`).join("");
    filterCond.value = curFilter;
  }

  const picker = $("wf-condition-picker");
  const popList = $("chip-popover-list");
  const beCondPicker = $("be-cond-picker");

  // Also include any custom/legacy tags currently selected on the watch in Watch Modal or Chip Popover
  const wfExtra = [...state.selectedConditions].filter((t) => !tags.some((x) => x.tag === t)).map((t) => ({ tag: t, color: getTagColor(t), adhoc: true }));
  const wfAll = [...tags, ...wfExtra];
  const mockModWatch = {
    customPart: state.wfModState.part,
    modNote: buildCustomModLabel(state.wfModState)
  };

  if (picker) {
    picker.innerHTML = wfAll
      .map(({ tag, color, adhoc }) => {
        const isSel = state.selectedConditions.has(tag);
        const sup = isSel ? getSupersededConditionReason(tag, mockModWatch) : "";
        const delX = state.tagManageMode && !adhoc ? `<span class="tag-del-x" data-remove-tag="${escHtml(tag)}" title="Remove tag">✕</span>` : "";
        return `<button type="button" class="chip chip-${color} chip-toggle ${isSel ? "selected" : ""} ${sup ? "chip-superseded" : ""}" data-cond-tag="${escHtml(tag)}" title="${escHtml(sup || (state.tagManageMode ? "Double-click to rename · Click ✕ to remove" : "Click to toggle"))}">${escHtml(tag)}${delX}</button>`;
      })
      .join("");
  }

  if (popList) {
    const popExtra = [...state.popoverConditions].filter((t) => !tags.some((x) => x.tag === t)).map((t) => ({ tag: t, color: getTagColor(t) }));
    const popWatch = state.watches.find((w) => w.id === state.popoverWatchId);
    popList.innerHTML = [...tags, ...popExtra]
      .map(({ tag, color }) => {
        const isSel = state.popoverConditions.has(tag);
        const sup = isSel && popWatch ? getSupersededConditionReason(tag, popWatch) : "";
        return `<button type="button" class="chip chip-${color} chip-toggle ${isSel ? "selected" : ""} ${sup ? "chip-superseded" : ""}" data-cond-tag="${escHtml(tag)}" title="${escHtml(sup || "Click to toggle")}">${escHtml(tag)}</button>`;
      })
      .join("");
  }

  if (beCondPicker) {
    beCondPicker.innerHTML = tags
      .map(({ tag, color }) => `<button type="button" class="chip chip-${color} chip-toggle ${state.beSelectedConditions.has(tag) ? "selected" : ""}" data-cond-tag="${escHtml(tag)}">${escHtml(tag)}</button>`)
      .join("");
  }
}

function rebuildColorPickers() {
  const presets = getEffectiveColorPresets();
  const wfPicker = $("wf-color-picker");
  const bePicker = $("be-color-picker");
  const npPicker = $("np-color-picker");
  const colorFilter = $("wl-filter-color");

  const fullSwatchesHTML = (allowDelete) =>
    presets
      .map((p) => {
        const delHtml = allowDelete && p.custom ? `<span class="color-swatch-del" data-del-color-hex="${escHtml(p.hex)}" data-del-color-label="${escHtml(p.label)}" title="Delete custom color">✕</span>` : "";
        return `<button type="button" class="color-swatch-btn" data-color-hex="${escHtml(p.hex)}" data-color-label="${escHtml(p.label)}">
          ${p.hex ? `<span class="color-dot" style="background:${escHtml(p.hex)};"></span>` : ""}
          <span>${escHtml(p.label)}</span>${delHtml}
        </button>`;
      })
      .join("");

  if (wfPicker) wfPicker.innerHTML = fullSwatchesHTML(true);
  if (bePicker) bePicker.innerHTML = fullSwatchesHTML(false);

  if (npPicker) {
    npPicker.innerHTML = presets
      .map((p) => {
        if (!p.hex) {
          return `<button type="button" class="np-swatch-dot" data-np-color-hex="" data-np-color-label="" title="No Color">∅</button>`;
        }
        return `<button type="button" class="np-swatch-dot" data-np-color-hex="${escHtml(p.hex)}" data-np-color-label="${escHtml(p.label)}" title="${escHtml(p.label)}" style="background:${escHtml(p.hex)};"></button>`;
      })
      .join("");
  }

  if (colorFilter) {
    const curVal = colorFilter.value;
    colorFilter.innerHTML =
      `<option value="">All Colors</option><option value="ANY_CUSTOM">Custom Mod Only</option>` +
      presets.filter((p) => p.hex).map((p) => `<option value="${escHtml(p.hex)}">${escHtml(p.label)}</option>`).join("");
    colorFilter.value = curVal;
  }
}

// ==================== STATIC CONTROLS ====================
function initStaticControls() {
  const filterStatus = $("wl-filter-status");
  const wfStatus = $("wf-status");
  const bulkQuickStatus = $("bulk-quick-status");
  const beStatus = $("be-status");
  LIFECYCLE_STATUSES.forEach((s) => {
    filterStatus.insertAdjacentHTML("beforeend", `<option value="${escHtml(s.value)}">${escHtml(s.label)}</option>`);
    wfStatus.insertAdjacentHTML("beforeend", `<option value="${escHtml(s.value)}">${escHtml(s.label)}</option>`);
    bulkQuickStatus.insertAdjacentHTML("beforeend", `<option value="${escHtml(s.value)}">${escHtml(s.label)}</option>`);
    beStatus.insertAdjacentHTML("beforeend", `<option value="${escHtml(s.value)}">${escHtml(s.label)}</option>`);
  });
  bulkQuickStatus.value = "In Stock";

  const fontSel = $("tp-font-family");
  if (fontSel) {
    fontSel.innerHTML = FONT_PRESETS.map((f) => `<option value="${escHtml(f.id)}">${escHtml(f.label)}</option>`).join("");
  }

  rebuildConditionPickers();
  rebuildColorPickers();

  [$("wf-proxy"), $("pf-proxy"), $("bk-proxy"), $("be-proxy")].forEach((sel) => {
    sel.innerHTML = `<option value="">— Select —</option>`;
    PROXY_SERVICES.forEach((p) => {
      sel.insertAdjacentHTML("beforeend", `<option value="${escHtml(p.name)}">${escHtml(p.name)}</option>`);
    });
  });
  $("bk-proxy").value = "Funbid (Yahoo)";

  [$("wf-sales-channel"), $("sf-channel"), $("be-sales-channel")].forEach((sel) => {
    sel.innerHTML = `<option value="">— Select —</option>`;
    SALES_CHANNELS.forEach((c) => {
      sel.insertAdjacentHTML("beforeend", `<option value="${escHtml(c)}">${escHtml(c)}</option>`);
    });
  });

  // Populate Option 6B Apps Script Fetcher & Option 6A Bookmarklet
  $("fetcher-script-code").textContent = APPS_SCRIPT_FETCHER_CODE;
  $("bookmarklet-link").setAttribute("href", buildBookmarkletHref());

  // Sync columns density button state
  $("btn-cols-compact").classList.toggle("active", state.columnsMode === "compact");
  $("btn-cols-detailed").classList.toggle("active", state.columnsMode === "detailed");

  const savedGemini = localStorage.getItem("wl_gemini_api_key") || "";
  if (savedGemini) $("set-gemini-key").value = savedGemini;

  ["app-version-badge", "auth-version-badge"].forEach((id) => {
    const el = $(id);
    if (el) {
      el.textContent = APP_VERSION;
      el.title = `Watch List ${APP_VERSION} · Built ${APP_BUILD_DATE}`;
    }
  });
  syncUndoRedoButtons();
  applyTableLayoutPreferences();
}

// ==================== AUTH FLOW ====================
async function handleSignIn() {
  $("auth-error").classList.add("hidden");
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    if (err.code === "auth/popup-blocked" || err.code === "auth/cancelled-popup-request") {
      await signInWithRedirect(auth, googleProvider);
    } else {
      $("auth-error").textContent = err.message || "Google Sign-In failed.";
      $("auth-error").classList.remove("hidden");
    }
  }
}

getRedirectResult(auth).catch((err) => {
  if (err?.message) {
    $("auth-error").textContent = err.message;
    $("auth-error").classList.remove("hidden");
  }
});

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    state.user = null;
    $("auth-screen").classList.remove("hidden");
    $("app-shell").classList.add("hidden");
    return;
  }

  if (user.email?.toLowerCase() !== OWNER_EMAIL.toLowerCase()) {
    $("auth-error").textContent = `Access denied for ${user.email}. Restricted to ${OWNER_EMAIL}.`;
    $("auth-error").classList.remove("hidden");
    await signOut(auth);
    return;
  }

  state.user = user;
  $("auth-screen").classList.add("hidden");
  $("app-shell").classList.remove("hidden");
  $("user-avatar").src = user.photoURL || "";
  $("user-name").textContent = user.displayName || user.email;

  // Guard against browser password manager autofilling work email into search inputs
  clearAutofilledSearchInputs();
  setTimeout(clearAutofilledSearchInputs, 120);
  setTimeout(clearAutofilledSearchInputs, 500);

  await loadAllData();
  checkDeepLinkHash();
});

// ==================== FIRESTORE LOAD ====================
async function loadAllData() {
  try {
    const [watchSnap, partSnap, setSnap, logs] = await Promise.all([
      getDocs(collection(db, "watches")),
      getDocs(collection(db, "parts")),
      getDoc(doc(db, "settings", "app")),
      loadChangeLogs(fsApi, 500).catch(() => [])
    ]);

    state.watches = watchSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.parts = partSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.changeLogs = Array.isArray(logs) ? logs : [];
    if (setSnap.exists()) {
      state.settings = { ...state.settings, ...setSnap.data() };
      if (state.settings.uiThemeConfig && typeof state.settings.uiThemeConfig === "object") {
        state.themePalette = { ...DEFAULT_THEME_PALETTE, ...state.settings.uiThemeConfig };
        localStorage.setItem("wl_theme_palette_v1", JSON.stringify(state.themePalette));
        applyThemePalette();
      }
    }

    // Prune stale selections if IDs no longer exist
    const validIds = new Set(state.watches.map((w) => w.id));
    for (const id of [...state.selectedWatchIds]) {
      if (!validIds.has(id)) state.selectedWatchIds.delete(id);
    }

    clearAutofilledSearchInputs();
    rebuildConditionPickers();
    rebuildColorPickers();
    syncSettingsUI();
    refreshDynamicFilterOptions();
    renderAll();
  } catch (err) {
    console.error("Load error:", err);
    toast(`Could not load Firestore data: ${err.message}`, "error");
  }
}

function syncSettingsUI() {
  $("set-cloud-name").value = state.settings.cloudinaryCloudName || "";
  $("set-upload-preset").value = state.settings.cloudinaryUploadPreset || "";
  $("set-cloud-folder").value = state.settings.cloudinaryFolder || "watch-list";
  $("set-fetcher-url").value = state.settings.listingFetcherUrl || "";
  if ($("set-auto-delete-cloud")) {
    $("set-auto-delete-cloud").checked = state.settings.autoDeleteCloudinaryPhotos !== false;
  }

  const pill = $("cloudinary-status-pill");
  if (isCloudinaryConfigured(state.settings)) {
    pill.className = "chip chip-green";
    pill.textContent = `Connected: ${state.settings.cloudinaryCloudName}`;
  } else {
    pill.className = "chip chip-neutral";
    pill.textContent = "Not configured (using local WebP fallback)";
  }

  const fPill = $("fetcher-status-pill");
  if (state.settings.listingFetcherUrl) {
    fPill.className = "chip chip-green";
    fPill.textContent = "Configured (Option 6B Active)";
  } else {
    fPill.className = "chip chip-neutral";
    fPill.textContent = "Not configured";
  }

  renderCloudinaryUsageUI();
}

function formatBytesHuman(bytes) {
  const b = Number(bytes) || 0;
  if (b >= 1024 * 1024 * 1024) return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

async function refreshLiveCloudinaryUsage({ silent = false } = {}) {
  const fetcherUrl = (state.settings.listingFetcherUrl || "").trim();
  if (!fetcherUrl) {
    state.cloudinaryLiveError = "Set up Option 6B Apps Script URL in Section 6 to enable Live Usage.";
    renderCloudinaryUsageUI();
    if (!silent) toast(state.cloudinaryLiveError, "info");
    return;
  }
  state.cloudinaryLiveLoading = true;
  state.cloudinaryLiveError = "";
  renderCloudinaryUsageUI();
  try {
    const live = await fetchLiveCloudinaryUsage(fetcherUrl);
    state.cloudinaryLiveUsage = live;
    state.cloudinaryLiveError = "";
    if (!silent) toast("Fetched live Cloudinary usage!", "success");
  } catch (err) {
    state.cloudinaryLiveError = err.message || "Could not fetch live usage.";
    if (!silent) toast(state.cloudinaryLiveError, err.unconfigured ? "info" : "error");
  } finally {
    state.cloudinaryLiveLoading = false;
    renderCloudinaryUsageUI();
  }
}

function renderCloudinaryUsageUI() {
  const box = $("cloudinary-usage-box");
  if (!box) return;
  const stats = computeCloudinaryUsageStats(state.watches, state.parts, state.settings);
  const live = state.cloudinaryLiveUsage;
  const denom = Math.max(1, stats.totalPhotos);
  const cloudW = (stats.cloudinaryCount / denom) * 100;
  const ghW = (stats.githubCount / denom) * 100;
  const extW = (stats.externalCount / denom) * 100;
  const inlW = (stats.inlineCount / denom) * 100;

  let metersHTML = "";
  if (live) {
    const limit = Math.max(1, Number(live.credits.limit) || 25);
    const used = Number(live.credits.usage) || 0;
    const rem = Math.max(0, limit - used);
    const pct = Math.min(100, Math.round((Number(live.credits.usedPercent) || (used / limit) * 100) * 10) / 10);
    const creditBarCls = pct >= 85 ? "high" : pct >= 60 ? "warn" : "";
    const storageGB = (Number(live.storage.bytes) || 0) / (1024 * 1024 * 1024);
    const storagePct = Math.min(100, Math.round((storageGB / limit) * 1000) / 10);
    const storageBarCls = storagePct >= 85 ? "high" : storagePct >= 60 ? "warn" : "";

    metersHTML = `
      <div class="usage-meter">
        <div class="usage-meter-top">
          <span>Actual Monthly Credits (${escHtml(live.plan)})</span>
          <span class="mono"><strong>${used.toFixed(2)}</strong> / ${limit} (${rem.toFixed(2)} left · ${pct}%)</span>
        </div>
        <div class="usage-bar-track"><div class="usage-bar-fill ${creditBarCls}" style="width:${Math.max(used > 0 ? 1.5 : 0, pct)}%"></div></div>
      </div>
      <div class="usage-meter">
        <div class="usage-meter-top">
          <span>Actual Storage (${live.resources} assets)</span>
          <span class="mono"><strong>${formatBytesHuman(live.storage.bytes)}</strong> / 25 GB (${live.storage.creditsUsage.toFixed(2)} cr)</span>
        </div>
        <div class="usage-bar-track"><div class="usage-bar-fill ${storageBarCls}" style="width:${Math.max(live.storage.bytes > 0 ? 1 : 0, storagePct)}%"></div></div>
      </div>
      <div class="usage-stats-grid">
        <div class="usage-stat-chip"><span>Bandwidth (30d)</span><strong>${formatBytesHuman(live.bandwidth.bytes)}</strong></div>
        <div class="usage-stat-chip"><span>Transformations</span><strong>${live.transformations.usage.toLocaleString("en-US")}</strong></div>
        <div class="usage-stat-chip"><span>Derived Assets</span><strong>${live.derivedResources.toLocaleString("en-US")}</strong></div>
      </div>
    `;
  } else {
    const creditBarCls = stats.creditPct >= 85 ? "high" : stats.creditPct >= 60 ? "warn" : "";
    const storageBarCls = stats.storagePct >= 85 ? "high" : stats.storagePct >= 60 ? "warn" : "";
    metersHTML = `
      <div class="usage-meter">
        <div class="usage-meter-top">
          <span>Est. Monthly Credits</span>
          <span class="mono"><strong>${stats.estTotalCredits.toFixed(2)}</strong> / ${stats.creditLimit} (${stats.creditsRemaining.toFixed(2)} left · ${stats.creditPct}%)</span>
        </div>
        <div class="usage-bar-track"><div class="usage-bar-fill ${creditBarCls}" style="width:${Math.max(stats.estTotalCredits > 0 ? 1.5 : 0, stats.creditPct)}%"></div></div>
      </div>
      <div class="usage-meter">
        <div class="usage-meter-top">
          <span>Est. Cloudinary Storage</span>
          <span class="mono"><strong>${stats.storageMB.toFixed(2)} MB</strong> / 25 GB (${stats.cloudinaryCount} asset${stats.cloudinaryCount === 1 ? "" : "s"}${stats.estimatedCount > 0 ? ` · ${stats.estimatedCount} est.` : ""})</span>
        </div>
        <div class="usage-bar-track"><div class="usage-bar-fill ${storageBarCls}" style="width:${Math.max(stats.storageMB > 0 ? 1 : 0, stats.storagePct)}%"></div></div>
      </div>
    `;
  }

  const badgeHTML = live
    ? `<span class="usage-live-badge">● Live (Cloudinary API)</span>`
    : `<span class="usage-est-badge">Estimate</span>`;

  const footnote = live
    ? `Live server-side totals fetched via your Apps Script${live.lastUpdated ? ` · Updated ${escHtml(live.lastUpdated)}` : ""}.`
    : state.cloudinaryLiveError
      ? escHtml(state.cloudinaryLiveError)
      : `Client-side estimate from stored asset sizes (~130 KB fallback). To show actual Cloudinary credits/storage/bandwidth, add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY &amp; CLOUDINARY_API_SECRET to Apps Script → Script Properties (see Section 6).`;

  box.innerHTML = `
    <div class="usage-header">
      <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
        <strong style="font-size:12.5px;">Cloudinary Free Tier Usage</strong>
        ${badgeHTML}
      </div>
      <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
        <button id="btn-refresh-cloud-usage" class="btn btn-xs" type="button" ${state.cloudinaryLiveLoading ? "disabled" : ""}>${state.cloudinaryLiveLoading ? "⏳ Loading..." : "↻ Refresh Live Usage"}</button>
        <a href="https://console.cloudinary.com/app/settings/billing" target="_blank" rel="noopener" style="font-size:11.5px; font-weight:600;">Console ↗</a>
      </div>
    </div>
    ${metersHTML}
    <div style="font-size:11.5px; font-weight:700; color:var(--ink-secondary); margin-top:8px;">Photo Host Breakdown (${stats.totalPhotos} unique photos)</div>
    <div class="usage-host-strip" title="Cloudinary / GitHub WebP / External Proxy / Inline">
      <div class="usage-seg-cloud" style="width:${cloudW}%"></div>
      <div class="usage-seg-gh" style="width:${ghW}%"></div>
      <div class="usage-seg-ext" style="width:${extW}%"></div>
      <div class="usage-seg-inline" style="width:${inlW}%"></div>
    </div>
    <div class="usage-legend">
      <span><span class="usage-dot" style="background:#2563eb;"></span>Cloudinary: <strong>${stats.cloudinaryCount}</strong></span>
      <span><span class="usage-dot" style="background:#16a34a;"></span>GitHub WebP: <strong>${stats.githubCount}</strong></span>
      <span><span class="usage-dot" style="background:#d97706;"></span>External Proxy: <strong>${stats.externalCount}</strong></span>
      ${stats.inlineCount ? `<span><span class="usage-dot" style="background:#7c3aed;"></span>Inline: <strong>${stats.inlineCount}</strong></span>` : ""}
    </div>
    <div style="font-size:10.5px; color:${!live && state.cloudinaryLiveError ? "var(--accent-ink)" : "var(--ink-muted)"}; margin-top:6px;">
      ${footnote}
    </div>
  `;
}

// ==================== CLEAN NOTES + TRACKED MUTATION / UNDO / REDO ====================
function cloneDoc(obj) {
  if (!obj) return null;
  return JSON.parse(JSON.stringify(obj));
}

function getCleanNoteBody(w) {
  const explicit = String(w?.labelNotes || "").trim();
  const oid = String(w?.orderId || "").trim();
  if (explicit) {
    if (oid && explicit.toLowerCase() === oid.toLowerCase()) return "";
    return explicit;
  }
  const rawCell = String(w?.cellNote || "").trim();
  if (!rawCell) return "";
  if (oid && rawCell.toLowerCase() === oid.toLowerCase()) return "";
  const lines = rawCell.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (oid && lines[0] && lines[0].toLowerCase() === oid.toLowerCase()) {
    return lines.slice(1).join("\n");
  }
  return rawCell;
}

function syncUndoRedoButtons() {
  const btnUndo = $("btn-undo");
  const btnRedo = $("btn-redo");
  if (!btnUndo || !btnRedo) return;
  const u = undoManager.peekUndo();
  const r = undoManager.peekRedo();
  btnUndo.disabled = !u;
  btnRedo.disabled = !r;
  btnUndo.title = u ? `Undo: ${u.label} (Ctrl+Z)` : "Undo (Ctrl+Z)";
  btnRedo.title = r ? `Redo: ${r.label} (Ctrl+Y)` : "Redo (Ctrl+Y)";
}

function applySnapshotsToLocalState(snapshots) {
  let watchesDirty = false;
  let partsDirty = false;
  let settingsDirty = false;

  for (const s of snapshots || []) {
    if (s.col === "watches") {
      watchesDirty = true;
      const idx = state.watches.findIndex((w) => w.id === s.id);
      if (s.data === null) {
        if (idx >= 0) state.watches.splice(idx, 1);
        state.selectedWatchIds.delete(s.id);
        state.labelQueue = state.labelQueue.filter((id) => id !== s.id);
      } else if (idx >= 0) {
        state.watches[idx] = cloneDoc(s.data);
      } else {
        state.watches.push(cloneDoc(s.data));
      }
    } else if (s.col === "parts") {
      partsDirty = true;
      const idx = state.parts.findIndex((p) => p.id === s.id);
      if (s.data === null) {
        if (idx >= 0) state.parts.splice(idx, 1);
      } else if (idx >= 0) {
        state.parts[idx] = cloneDoc(s.data);
      } else {
        state.parts.push(cloneDoc(s.data));
      }
    } else if (s.col === "settings") {
      settingsDirty = true;
      state.settings = { ...state.settings, ...(s.data || {}) };
    }
  }

  if (settingsDirty) syncSettingsUI();
  if (watchesDirty || partsDirty) {
    refreshDynamicFilterOptions();
    renderAll();
  }
}

async function commitTrackedChange({
  actionType = "Edit",
  summary = "Updated records",
  watchChanges = [],
  partChanges = [],
  settingsChange = null,
  customDiffs = null,
  skipUndo = false
}) {
  const beforeDocs = [];
  const afterDocs = [];

  for (const ch of watchChanges) {
    beforeDocs.push({ col: "watches", id: ch.id, data: ch.before ? cloneDoc(ch.before) : null });
    afterDocs.push({ col: "watches", id: ch.id, data: ch.after ? cloneDoc(ch.after) : null });
  }
  for (const ch of partChanges) {
    beforeDocs.push({ col: "parts", id: ch.id, data: ch.before ? cloneDoc(ch.before) : null });
    afterDocs.push({ col: "parts", id: ch.id, data: ch.after ? cloneDoc(ch.after) : null });
  }
  if (settingsChange) {
    beforeDocs.push({ col: "settings", id: "app", data: cloneDoc(settingsChange.before) });
    afterDocs.push({ col: "settings", id: "app", data: cloneDoc(settingsChange.after) });
  }

  if (!afterDocs.length) return;

  await applyDocSnapshots(fsApi, afterDocs);
  applySnapshotsToLocalState(afterDocs);

  let diffs = customDiffs;
  if (!diffs) {
    diffs = [];
    if (afterDocs.length === 1) {
      diffs = buildDiffSummary(beforeDocs[0].data, afterDocs[0].data);
    } else if (afterDocs.length <= 5) {
      afterDocs.forEach((ad, i) => {
        const d = buildDiffSummary(beforeDocs[i].data, ad.data);
        if (d.length) diffs.push(...d.slice(0, 2));
      });
    } else {
      diffs = [{ field: "_bulk", label: "Affected", before: "—", after: `${afterDocs.length} record(s)` }];
    }
  }

  if (!skipUndo) {
    undoManager.push({ label: summary, actionType, beforeDocs, afterDocs });
    syncUndoRedoButtons();
  }

  try {
    const entry = await recordChangeLog(
      fsApi,
      { actionType, summary, diffs, beforeDocs, afterDocs, targetCount: afterDocs.length },
      state.changeLogs
    );
    state.changeLogs.unshift(entry);
    if (state.changeLogs.length > 500) state.changeLogs.length = 500;
    if (state.activeDrawer === "history") renderHistoryView();
  } catch (err) {
    console.warn("Change log write skipped:", err);
  }
}

async function performUndo() {
  const entry = undoManager.popUndo();
  if (!entry) return;
  syncUndoRedoButtons();
  try {
    await applyDocSnapshots(fsApi, entry.beforeDocs);
    applySnapshotsToLocalState(entry.beforeDocs);
    const log = await recordChangeLog(
      fsApi,
      {
        actionType: "Undo / Redo",
        summary: `Undo: ${entry.label}`,
        diffs: [{ field: "_undo", label: "Reverted", before: entry.label, after: "Restored previous state" }],
        beforeDocs: entry.afterDocs,
        afterDocs: entry.beforeDocs,
        targetCount: entry.beforeDocs.length
      },
      state.changeLogs
    );
    state.changeLogs.unshift(log);
    if (state.activeDrawer === "history") renderHistoryView();
    toast(`Undid: ${entry.label}`, "info");
  } catch (err) {
    toast(`Undo failed: ${err.message}`, "error");
  }
}

async function performRedo() {
  const entry = undoManager.popRedo();
  if (!entry) return;
  syncUndoRedoButtons();
  try {
    await applyDocSnapshots(fsApi, entry.afterDocs);
    applySnapshotsToLocalState(entry.afterDocs);
    const log = await recordChangeLog(
      fsApi,
      {
        actionType: "Undo / Redo",
        summary: `Redo: ${entry.label}`,
        diffs: [{ field: "_redo", label: "Reapplied", before: "Previous state", after: entry.label }],
        beforeDocs: entry.beforeDocs,
        afterDocs: entry.afterDocs,
        targetCount: entry.afterDocs.length
      },
      state.changeLogs
    );
    state.changeLogs.unshift(log);
    if (state.activeDrawer === "history") renderHistoryView();
    toast(`Redid: ${entry.label}`, "info");
  } catch (err) {
    toast(`Redo failed: ${err.message}`, "error");
  }
}

async function revertChangeLogEntry(logId) {
  const entry = state.changeLogs.find((l) => l.id === logId);
  if (!entry || !entry.canRevert || !Array.isArray(entry.beforeDocs) || !entry.beforeDocs.length) {
    return toast("This entry does not have revert snapshots.", "error");
  }
  if (!confirm(`Revert "${entry.summary}" back to its previous values?`)) return;
  try {
    await applyDocSnapshots(fsApi, entry.beforeDocs);
    applySnapshotsToLocalState(entry.beforeDocs);
    undoManager.push({
      label: `Revert: ${entry.summary}`,
      actionType: "Undo / Redo",
      beforeDocs: entry.afterDocs || [],
      afterDocs: entry.beforeDocs
    });
    syncUndoRedoButtons();
    const log = await recordChangeLog(
      fsApi,
      {
        actionType: "Undo / Redo",
        summary: `Reverted: ${entry.summary}`,
        diffs: [{ field: "_revert", label: "Action", before: entry.summary, after: "Reverted from History" }],
        beforeDocs: entry.afterDocs || [],
        afterDocs: entry.beforeDocs,
        targetCount: entry.beforeDocs.length
      },
      state.changeLogs
    );
    state.changeLogs.unshift(log);
    renderHistoryView();
    toast(`Reverted: ${entry.summary}`, "success");
  } catch (err) {
    toast(`Revert failed: ${err.message}`, "error");
  }
}

function getSortedBatchList() {
  return [...new Set(state.watches.map((w) => String(w.batchId || "").trim()).filter(Boolean))].sort(
    (a, b) => parseBatchSortKey(b) - parseBatchSortKey(a)
  );
}

function refreshDynamicFilterOptions() {
  const batches = getSortedBatchList();
  const latestBatch = batches[0] || "";
  $("hero-latest-batch").textContent = latestBatch ? `#${latestBatch}` : "—";

  const batchSel = $("wl-filter-batch");
  const curBatch = batchSel.value;
  batchSel.innerHTML = `<option value="">All Batches (${batches.length})</option>`;
  batches.forEach((b) => {
    const count = state.watches.filter((w) => String(w.batchId || "").trim() === b).length;
    batchSel.insertAdjacentHTML("beforeend", `<option value="${escHtml(b)}">#${escHtml(b)} (${count})</option>`);
  });
  batchSel.value = curBatch;

  const labelSel = $("label-batch-select");
  const bsSel = $("bs-batch");
  const curLabelBatch = labelSel.value;
  labelSel.innerHTML = `<option value="">— Pick Batch # —</option>`;
  bsSel.innerHTML = `<option value="">— Select Batch # —</option>`;
  batches.forEach((b) => {
    const count = state.watches.filter((w) => String(w.batchId || "").trim() === b).length;
    labelSel.insertAdjacentHTML("beforeend", `<option value="${escHtml(b)}">#${escHtml(b)} (${count} watches)</option>`);
    bsSel.insertAdjacentHTML("beforeend", `<option value="${escHtml(b)}">#${escHtml(b)} (${count} watches)</option>`);
  });
  if (curLabelBatch) labelSel.value = curLabelBatch;

  $("datalist-batches").innerHTML = batches.map((b) => `<option value="${escHtml(b)}"></option>`).join("");
  const models = [...new Set(state.watches.map((w) => (w.model || "").trim()).filter(Boolean))].sort();
  $("datalist-models").innerHTML = models.map((m) => `<option value="${escHtml(m)}"></option>`).join("");

  const proxies = [...new Set(state.watches.map((w) => (w.proxyService || "").trim()).filter(Boolean))].sort();
  const proxySel = $("wl-filter-proxy");
  const curProxy = proxySel.value;
  proxySel.innerHTML = `<option value="">All Proxies</option>`;
  proxies.forEach((p) => proxySel.insertAdjacentHTML("beforeend", `<option value="${escHtml(p)}">${escHtml(p)}</option>`));
  proxySel.value = curProxy;

  const partProxies = [...new Set(state.parts.map((p) => (p.proxyService || "").trim()).filter(Boolean))].sort();
  const ppSel = $("parts-filter-proxy");
  const curPP = ppSel.value;
  ppSel.innerHTML = `<option value="">All Sources</option>`;
  partProxies.forEach((p) => ppSel.insertAdjacentHTML("beforeend", `<option value="${escHtml(p)}">${escHtml(p)}</option>`));
  ppSel.value = curPP;

  $("badge-watches").textContent = state.watches.length;
  $("badge-parts").textContent = state.parts.length;
  $("badge-labels").textContent = state.labelQueue.length;
}

// ==================== WATCH FILTERING & SORTING ====================
function getFilteredWatches() {
  const { search, batch, status, proxy, condition, color, sort } = state.filters;
  const q = search.trim().toLowerCase();

  const list = state.watches.filter((w) => {
    if (batch && String(w.batchId || "").trim() !== batch) return false;
    if (status === "UNSOLD" && w.lifecycleStatus === "Sold") return false;
    if (status && status !== "UNSOLD" && w.lifecycleStatus !== status) return false;
    if (proxy && (w.proxyService || "") !== proxy) return false;
    if (condition && !(Array.isArray(w.conditions) && w.conditions.includes(condition))) return false;
    if (color === "ANY_CUSTOM" && !w.customColor) return false;
    if (color && color !== "ANY_CUSTOM" && (w.customColor || "").toLowerCase() !== color.toLowerCase()) return false;

    if (q) {
      const hay = [
        w.model,
        w.rawModel,
        w.orderId,
        w.cellNote,
        w.labelNotes,
        `#${w.batchId}`,
        w.batchId,
        w.proxyService,
        w.location,
        w.modNote,
        w.notes,
        w.itemGrade,
        w.lifecycleStatus,
        ...(w.conditions || [])
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  list.sort((a, b) => {
    switch (sort) {
      case "date-desc":
        return (b.purchaseDate || "").localeCompare(a.purchaseDate || "") || (b.sortOrder || 0) - (a.sortOrder || 0);
      case "date-asc":
        return (a.purchaseDate || "").localeCompare(b.purchaseDate || "") || (a.sortOrder || 0) - (b.sortOrder || 0);
      case "batch-desc":
        return parseBatchSortKey(b.batchId) - parseBatchSortKey(a.batchId) || (a.sortOrder || 0) - (b.sortOrder || 0);
      case "cost-desc":
        return (Number(b.totalCost) || 0) - (Number(a.totalCost) || 0);
      case "cost-asc":
        return (Number(a.totalCost) || 0) - (Number(b.totalCost) || 0);
      case "profit-desc":
        return (Number(b.netProfit) || -999999) - (Number(a.netProfit) || -999999);
      case "model-asc":
        return (a.model || "").localeCompare(b.model || "");
      case "newest":
      default:
        return (b.sortOrder || 0) - (a.sortOrder || 0);
    }
  });

  return list;
}

function renderWatchKPIs(filtered) {
  // Package member rows carry totalCost=0 so sum is exact with zero double-counting!
  const totalCost = filtered.reduce((s, w) => s + (Number(w.totalCost) || 0), 0);
  const sold = filtered.filter((w) => w.lifecycleStatus === "Sold");
  const unsold = filtered.filter((w) => w.lifecycleStatus !== "Sold");
  const soldCost = sold.reduce((s, w) => s + (Number(w.totalCost) || 0), 0);
  const salesRev = sold.reduce((s, w) => s + (Number(w.salesPrice) || 0), 0);
  const netProfit = sold.reduce((s, w) => s + (Number(w.netProfit) || (Number(w.salesPrice) || 0) - (Number(w.totalCost) || 0)), 0);
  const unsoldCost = totalCost - soldCost;
  const roi = soldCost > 0 ? (netProfit / soldCost) * 100 : 0;
  const needsRepair = unsold.filter((w) =>
    (w.conditions || []).some((c) => /No Bezel|Bezel Broken|Cannot Power On|Faded LCD/i.test(c))
  ).length;

  $("watch-kpis").innerHTML = `
    <div class="kpi-card">
      <div class="kpi-icon blue">⌚</div>
      <div class="kpi-content">
        <div class="kpi-label">Watches Shown</div>
        <div class="kpi-value">${filtered.length}</div>
        <div class="kpi-sub">${unsold.length} in stock · ${sold.length} sold</div>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-icon amber">💰</div>
      <div class="kpi-content">
        <div class="kpi-label">Total Invested</div>
        <div class="kpi-value">${formatHKD(totalCost)}</div>
        <div class="kpi-sub">Avg ${formatHKD(filtered.length ? totalCost / filtered.length : 0)} / watch</div>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-icon teal">📦</div>
      <div class="kpi-content">
        <div class="kpi-label">Unsold Inventory</div>
        <div class="kpi-value">${formatHKD(unsoldCost)}</div>
        <div class="kpi-sub">${unsold.length} watches held</div>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-icon green">📈</div>
      <div class="kpi-content">
        <div class="kpi-label">Sales &amp; Net Profit</div>
        <div class="kpi-value profit">${formatHKD(netProfit)}</div>
        <div class="kpi-sub">Rev ${formatHKD(salesRev)} · ${roi.toFixed(1)}% ROI</div>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-icon rose">🔧</div>
      <div class="kpi-content">
        <div class="kpi-label">Restoration Queue</div>
        <div class="kpi-value">${needsRepair}</div>
        <div class="kpi-sub">Need bezel / LCD / repair</div>
      </div>
    </div>
  `;
}

// ==================== TABLE HEADER & ROW RENDERING (COMPACT vs DETAILED + PACKAGES + COLORWAYS) ====================
function getColCount() {
  return state.columnsMode === "detailed" ? 18 : 11;
}

function saveColWidths() {
  localStorage.setItem("wl_col_widths_v1", JSON.stringify(state.colWidths));
}

function renderTableHeader() {
  const isDetailed = state.columnsMode === "detailed";
  const modeKey = isDetailed ? "detailed" : "compact";
  const savedWidths = state.colWidths[modeKey] || {};
  const hasCustom = Object.keys(savedWidths).length > 0;
  const tableEl = document.querySelector("#wl-table-shell table.data-table");
  if (tableEl) tableEl.classList.toggle("has-custom-widths", hasCustom);

  const cols = isDetailed
    ? [
        { key: "id", label: "#ID", cls: "", style: "width:68px;" },
        { key: "photo", label: "Photo", cls: "", style: "width:74px;" },
        { key: "model", label: "Model &amp; Colorway", cls: "", style: "min-width:160px;" },
        { key: "cond", label: "Grade &amp; Condition", cls: "", style: "min-width:205px;" },
        { key: "date", label: "Date &amp; Proxy", cls: "", style: "min-width:125px;" },
        { key: "jp", label: "JP Price", cls: "col-num", style: "" },
        { key: "unit", label: "Unit HK$", cls: "col-num", style: "" },
        { key: "fx", label: "Ex.Rate", cls: "col-num", style: "" },
        { key: "fee", label: "Fee", cls: "col-num", style: "" },
        { key: "tax", label: "Tax", cls: "col-num", style: "" },
        { key: "local", label: "Local", cls: "col-num", style: "" },
        { key: "intl", label: "Intl", cls: "col-num", style: "" },
        { key: "disc", label: "Disc", cls: "col-num", style: "" },
        { key: "total", label: "Total Cost", cls: "col-num col-total-cost", style: "" },
        { key: "status", label: "Status", cls: "", style: "min-width:105px;" },
        { key: "sales", label: "Sales / Profit", cls: "col-num", style: "" },
        { key: "actions", label: "Actions", cls: "", style: "text-align:right; width:90px;", noResize: true }
      ]
    : [
        { key: "id", label: "#ID", cls: "", style: "width:68px;" },
        { key: "photo", label: "Photo", cls: "", style: "width:74px;" },
        { key: "model", label: "Model &amp; Colorway", cls: "", style: "min-width:175px;" },
        { key: "cond", label: "Grade &amp; Condition", cls: "", style: "min-width:240px;" },
        { key: "date", label: "Date &amp; Proxy", cls: "", style: "min-width:140px;" },
        { key: "jp", label: "JP / Paid HK$", cls: "col-num", style: "min-width:130px;" },
        { key: "total", label: "Total Cost", cls: "col-num col-total-cost", style: "white-space:nowrap;" },
        { key: "status", label: "Status", cls: "", style: "min-width:110px;" },
        { key: "sales", label: "Sales / Profit", cls: "col-num", style: "min-width:115px;" },
        { key: "actions", label: "Actions", cls: "", style: "text-align:right; width:92px;", noResize: true }
      ];

  const checkTh = `<th class="col-check" data-col-key="check"><input id="wl-select-all" type="checkbox" aria-label="Select all on page" /></th>`;
  const ths = cols
    .map((c) => {
      const customW = Number(savedWidths[c.key]) || 0;
      const wStyle = customW ? `width:${customW}px; min-width:${customW}px; max-width:${customW}px;` : c.style;
      const resizer = c.noResize
        ? ""
        : `<span class="col-resizer" data-col-resize="${c.key}" title="Drag to resize · Double-click to reset column"></span>`;
      return `<th class="${c.cls}" data-col-key="${c.key}" style="${wStyle}">${c.label}${resizer}</th>`;
    })
    .join("");

  $("wl-thead").innerHTML = `<tr>${checkTh}${ths}</tr>`;
}

function initColumnResizing() {
  const thead = $("wl-thead");
  if (!thead) return;

  thead.addEventListener("dblclick", (e) => {
    const handle = e.target.closest("[data-col-resize]");
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();
    const key = handle.dataset.colResize;
    const modeKey = state.columnsMode === "detailed" ? "detailed" : "compact";
    if (state.colWidths[modeKey] && key in state.colWidths[modeKey]) {
      delete state.colWidths[modeKey][key];
      saveColWidths();
      renderTableHeader();
      toast("Reset column width.", "info");
    }
  });

  thead.addEventListener("mousedown", (e) => {
    const handle = e.target.closest("[data-col-resize]");
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();

    const th = handle.closest("th[data-col-key]");
    const tableEl = th?.closest("table.data-table");
    if (!th || !tableEl) return;

    const modeKey = state.columnsMode === "detailed" ? "detailed" : "compact";
    if (!state.colWidths[modeKey]) state.colWidths[modeKey] = {};

    // Snapshot current rendered widths before locking table-layout: fixed so no other column jumps
    thead.querySelectorAll("th[data-col-key]").forEach((el) => {
      const k = el.dataset.colKey;
      if (k === "check") return;
      if (!state.colWidths[modeKey][k]) {
        state.colWidths[modeKey][k] = Math.round(el.getBoundingClientRect().width);
      }
      const w = state.colWidths[modeKey][k];
      el.style.width = `${w}px`;
      el.style.minWidth = `${w}px`;
      el.style.maxWidth = `${w}px`;
    });
    tableEl.classList.add("has-custom-widths");

    const key = handle.dataset.colResize;
    const startX = e.clientX;
    const startW = th.getBoundingClientRect().width;
    handle.classList.add("is-resizing");
    document.body.classList.add("is-col-resizing");

    const onMove = (ev) => {
      const nextW = Math.max(46, Math.round(startW + (ev.clientX - startX)));
      th.style.width = `${nextW}px`;
      th.style.minWidth = `${nextW}px`;
      th.style.maxWidth = `${nextW}px`;
      state.colWidths[modeKey][key] = nextW;
    };

    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      handle.classList.remove("is-resizing");
      document.body.classList.remove("is-col-resizing");
      saveColWidths();
    };

    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  });
}

function buildCompactCostStackHTML(w) {
  const id = escHtml(w.id);
  const parts = [];
  if (Number(w.serviceFee) > 0) {
    parts.push(
      `<span class="inline-cell cost-sub-item" data-inline-edit="serviceFee" data-type="num" data-id="${id}" title="Click to edit Service Fee">Fee ${escHtml(fmtShortMoney(w.serviceFee, w.serviceFeeCurrency || "HKD"))}</span>`
    );
  }
  if (Number(w.tax) > 0) {
    parts.push(
      `<span class="inline-cell cost-sub-item" data-inline-edit="tax" data-type="num" data-id="${id}" title="Click to edit Tax">Tax ${escHtml(fmtShortMoney(w.tax, w.taxCurrency || "HKD"))}</span>`
    );
  }
  if (Number(w.localShipping) > 0) {
    parts.push(
      `<span class="inline-cell cost-sub-item" data-inline-edit="localShipping" data-type="num" data-id="${id}" title="Click to edit Local Shipping">Loc ${escHtml(fmtShortMoney(w.localShipping, w.localShippingCurrency || "HKD"))}</span>`
    );
  }
  if (Number(w.intlShipping) > 0) {
    parts.push(
      `<span class="inline-cell cost-sub-item" data-inline-edit="intlShipping" data-type="num" data-id="${id}" title="Click to edit Intl Shipping">Intl ${escHtml(fmtShortMoney(w.intlShipping))}</span>`
    );
  }
  const discVal = Math.abs(Number(w.discount) || 0);
  if (discVal > 0) {
    parts.push(
      `<span class="inline-cell cost-sub-item cost-sub-disc" data-inline-edit="discount" data-type="num" data-id="${id}" title="Click to edit Discount">-Disc ${escHtml(fmtShortMoney(discVal, w.discountCurrency || "HKD"))}</span>`
    );
  }
  return parts.join(`<span class="cost-sep"> · </span>`);
}

function renderWatchRowHTML(w, inQueueSet, pkgContext = { span: 1, skipMerged: false, leaderCost: 0 }, ogContext = null) {
  const isDetailed = state.columnsMode === "detailed";
  const isSold = w.lifecycleStatus === "Sold";
  const photos = getWatchPhotos(w);
  const thumb = photos[0] ? getPhotoUrl(photos[0], "thumb") : "";
  const full = photos[0] ? getPhotoUrl(photos[0], "full") : "";
  const displayName = (w.model || "").trim() || w.orderId || "Watch";
  const isSelected = state.selectedWatchIds.has(w.id);
  const condChips = (w.conditions || [])
    .map((c) => {
      const sup = getSupersededConditionReason(c, w);
      return `<span class="chip chip-${getTagColor(c)}${sup ? " chip-superseded" : ""}"${sup ? ` title="${escHtml(sup)}"` : ""}>${escHtml(c)}</span>`;
    })
    .join("");
  const proxyHTML = w.proxyUrl
    ? `<a href="${escHtml(w.proxyUrl)}" target="_blank" rel="noopener">${escHtml(w.proxyService || "Link")} ↗</a>`
    : escHtml(w.proxyService || "—");
  const profitVal = isSold
    ? w.netProfit != null
      ? Number(w.netProfit)
      : round2((Number(w.salesPrice) || 0) - (Number(w.totalCost) || 0))
    : null;
  const queued = inQueueSet.has(w.id);

  const hasNote = Boolean((w.orderId || "").trim() || getCleanNoteBody(w) || (w.listingTitle || "").trim());
  const statusOptions = LIFECYCLE_STATUSES.map(
    (s) => `<option value="${escHtml(s.value)}" ${w.lifecycleStatus === s.value ? "selected" : ""}>${escHtml(s.label)}</option>`
  ).join("");

  // Column C custom colorway bar + soft tint
  const colorStyle = w.customColor
    ? `style="--custom-color:${escHtml(w.customColor)}; --custom-tint:${hexToRgba(w.customColor, 0.11)};"`
    : "";
  const colorClass = w.customColor ? "model-td model-td-colored" : "model-td";

  // Package classes & merged attributes
  const rowClasses = [isSold ? "row-sold" : ""];
  if (isSelected) rowClasses.push("row-selected");
  if (w.packageId) rowClasses.push(w.packageRole === "leader" ? "row-pkg-leader" : "row-pkg-member");
  if (ogContext?.isGrouped) {
    rowClasses.push("og-row", `og-${ogContext.type}`, `og-${ogContext.pos}`);
    if (ogContext.cusp) rowClasses.push(`og-cusp-${ogContext.cusp}`);
  }
  const ogKeyAttr = ogContext?.isGrouped ? `data-og-key="${escHtml(ogContext.key)}"` : "";
  const rsAttr = pkgContext.span > 1 ? `rowspan="${pkgContext.span}"` : "";
  const mergedTdClass = pkgContext.span > 1 ? "pkg-merged-cell" : "";

  const isStandaloneMember = w.packageRole === "member" && !pkgContext.skipMerged;

  // Shared Date/Proxy + Financial cells (omitted on consecutive package member rows when rowspan merges them!)
  let financialCellsHTML = "";
  if (!pkgContext.skipMerged) {
    const dateProxyCell = `
      <td ${rsAttr} class="${mergedTdClass}">
        <div class="mono" style="font-size:11.5px;">${escHtml(formatDateDisplay(w.purchaseDate))}</div>
        <div style="font-size:11.5px; margin-top:2px;">${proxyHTML}</div>
        ${w.packageRole === "leader" && w.packageSize > 1 ? `<div style="margin-top:3px;"><span class="pkg-badge">📦 Pack of ${w.packageSize}</span></div>` : ""}
      </td>
    `;

    if (isStandaloneMember) {
      const spanCols = isDetailed ? 9 : 2;
      financialCellsHTML = `
        ${dateProxyCell}
        <td colspan="${spanCols}" style="text-align:center; color:var(--ink-muted); font-size:11.5px; font-style:italic;">
          ↳ Included in Package Lump Sum (${formatHKD(pkgContext.leaderCost)})
        </td>
      `;
    } else if (isDetailed) {
      financialCellsHTML = `
        ${dateProxyCell}
        <td ${rsAttr} class="col-num ${mergedTdClass}">
          <span class="inline-cell" data-inline-edit="foreignPrice" data-type="num" data-id="${escHtml(w.id)}" title="Click to edit Foreign Price">
            ${w.foreignPrice ? escHtml(formatForeign(w.foreignPrice, w.foreignCurrency || "JPY")) : w.weightGrams || "—"}
          </span>
        </td>
        <td ${rsAttr} class="col-num ${mergedTdClass}">
          <span class="inline-cell" data-inline-edit="unitPriceHKD" data-type="num" data-id="${escHtml(w.id)}" title="Click to edit Paid HK$ (auto Ex.Rate)">
            ${fmtShortMoney(w.unitPriceHKD)}
          </span>
        </td>
        <td ${rsAttr} class="col-num ${mergedTdClass}" style="font-size:11.5px; color:var(--ink-secondary);">
          ${w.fxRate ? Number(w.fxRate).toFixed(5) : "—"}
        </td>
        <td ${rsAttr} class="col-num ${mergedTdClass}" style="font-size:12px;">
          <span class="inline-cell" data-inline-edit="serviceFee" data-type="num" data-id="${escHtml(w.id)}">${fmtShortMoney(w.serviceFee, w.serviceFeeCurrency || "HKD")}</span>
        </td>
        <td ${rsAttr} class="col-num ${mergedTdClass}" style="font-size:12px;">
          <span class="inline-cell" data-inline-edit="tax" data-type="num" data-id="${escHtml(w.id)}">${fmtShortMoney(w.tax, w.taxCurrency || "HKD")}</span>
        </td>
        <td ${rsAttr} class="col-num ${mergedTdClass}" style="font-size:12px;">
          <span class="inline-cell" data-inline-edit="localShipping" data-type="num" data-id="${escHtml(w.id)}">${fmtShortMoney(w.localShipping, w.localShippingCurrency || "HKD")}</span>
        </td>
        <td ${rsAttr} class="col-num ${mergedTdClass}" style="font-size:12px;">
          <span class="inline-cell" data-inline-edit="intlShipping" data-type="num" data-id="${escHtml(w.id)}">${fmtShortMoney(w.intlShipping)}</span>
        </td>
        <td ${rsAttr} class="col-num ${mergedTdClass}" style="font-size:12px; color:var(--profit);">
          <span class="inline-cell" data-inline-edit="discount" data-type="num" data-id="${escHtml(w.id)}">${Number(w.discount) ? "-" + fmtShortMoney(w.discount, w.discountCurrency || "HKD") : "—"}</span>
        </td>
        <td ${rsAttr} class="col-num col-total-cost ${mergedTdClass}">${formatHKD(w.totalCost)}</td>
      `;
    } else {
      // Compact 3-column financial view (JP / Paid HK$ + Bold Gold Total Cost with single-line editable subline!)
      const costStackHTML = buildCompactCostStackHTML(w);
      financialCellsHTML = `
        ${dateProxyCell}
        <td ${rsAttr} class="col-num ${mergedTdClass}" data-cost-hover="${escHtml(w.id)}" style="cursor:help;">
          <div>
            <span class="inline-cell" data-inline-edit="foreignPrice" data-type="num" data-id="${escHtml(w.id)}" title="Click to edit Foreign Price">
              ${w.foreignPrice ? escHtml(formatForeign(w.foreignPrice, w.foreignCurrency || "JPY")) : w.weightGrams || "—"}
            </span>
          </div>
          <div style="font-size:11px; color:var(--ink-secondary); margin-top:1px;">
            <span class="inline-cell" data-inline-edit="unitPriceHKD" data-type="num" data-id="${escHtml(w.id)}" title="Click to edit Paid HK$">${fmtShortMoney(w.unitPriceHKD)}</span>
            ${w.fxRate ? `<span style="color:var(--ink-muted);"> · ${Number(w.fxRate).toFixed(5)}</span>` : ""}
          </div>
        </td>
        <td ${rsAttr} class="col-num col-total-cost ${mergedTdClass}" data-cost-hover="${escHtml(w.id)}">
          <div class="cost-total-head">
            <span class="cost-total-val">${formatHKD(w.totalCost)}</span>
            <button type="button" class="cost-add-btn" data-open-cost="${escHtml(w.id)}" title="Quick edit Fee / Tax / Local / Intl / Discount">+</button>
          </div>
          ${w.packageRole === "leader" && w.packageSize > 1 ? `<div style="font-size:10px; font-weight:600; opacity:0.85;">Lump Sum (${w.packageSize})</div>` : ""}
          ${costStackHTML ? `<div class="cost-subline">${costStackHTML}</div>` : ""}
        </td>
      `;
    }
  }

  const batchCellHTML = ogContext?.isGrouped
    ? `<td class="col-batch-id og-cell" title="${escHtml(`${ogContext.type === "lot" ? "Same Auction Lot" : "Same Funbid Order"}: ${ogContext.label} (${ogContext.size} watches · Combined Total ${formatHKD(ogContext.groupTotalCost)})`)}">
        <span class="batch-pill">${w.batchId ? "#" + escHtml(w.batchId) : "—"}</span>
        <div class="og-index-tag">${ogContext.index}/${ogContext.size}</div>
      </td>`
    : `<td class="col-batch-id"><span class="batch-pill">${w.batchId ? "#" + escHtml(w.batchId) : "—"}</span></td>`;

  const modelTrim = (w.model || "").trim();
  const modelSpanHTML = modelTrim
    ? `<span class="inline-cell model-cell-title" data-inline-edit="model" data-id="${escHtml(w.id)}" title="${escHtml(w.listingTitle || "Click to edit model inline")}">${escHtml(modelTrim)}</span>`
    : `<span class="inline-cell model-cell-title model-empty" data-inline-edit="model" data-id="${escHtml(w.id)}" title="${escHtml(w.listingTitle || "Click to enter Model No.")}">+ Enter Model No.</span>`;

  return `
    <tr class="${rowClasses.join(" ")}" data-watch-row="${escHtml(w.id)}" ${ogKeyAttr}>
      <td class="col-check"><input type="checkbox" class="row-select-cb" data-row-select="${escHtml(w.id)}" ${isSelected ? "checked" : ""} aria-label="Select watch" /></td>
      ${batchCellHTML}
      <td>
        ${
          thumb
            ? `<div class="thumb-wrap"${photos.length > 1 ? ` title="${photos.length} photos"` : ""}>
                <img class="watch-thumb" src="${escHtml(thumb)}" data-gallery-watch="${escHtml(w.id)}" data-full="${escHtml(full)}" data-caption="${escHtml(displayName)}" data-sub="#${escHtml(w.batchId || "—")} · ${escHtml(formatHKD(w.totalCost))}" alt="${escHtml(displayName)}" loading="lazy" />
                ${photos.length > 1 ? `<span class="thumb-count-badge">${photos.length}</span>` : ""}
              </div>`
            : `<div class="watch-thumb-empty" data-gallery-watch="${escHtml(w.id)}" style="cursor:pointer;" title="Click to add photos">No<br/>Img</div>`
        }
      </td>
      <td class="${colorClass}" ${colorStyle} data-note-hover="${escHtml(w.id)}">
        <div style="display:flex; align-items:center; flex-wrap:wrap; gap:3px;">
          ${modelSpanHTML}
          ${w.modelUrl ? `<a href="${escHtml(w.modelUrl)}" target="_blank" rel="noopener" style="font-size:11px;">↗</a>` : ""}
          <button type="button" class="note-btn ${hasNote ? "has-note" : ""}" data-open-note="${escHtml(w.id)}" data-note-hover="${escHtml(w.id)}" title="${hasNote ? "Hover to view · Click to edit Order ID, Remarks & Custom Mod" : "Add Order ID, Remarks & Custom Mod"}" aria-label="Edit details and custom mod">${NOTE_EDIT_SVG}</button>
        </div>
        <div class="model-cell-meta">
          ${w.location ? `<span class="loc-badge">@${escHtml(w.location)}</span>` : ""}
          ${
            w.modNote
              ? `<span class="mod-badge">${w.customColor ? `<span class="color-dot" style="background:${escHtml(w.customColor)};"></span>` : ""}${escHtml(w.modNote)}</span>`
              : w.customColor
                ? `<span class="mod-badge"><span class="color-dot" style="background:${escHtml(w.customColor)};"></span>Custom Color</span>`
                : ""
          }
          ${w.packageId && !state.groupByBatch ? `<span class="pkg-badge">📦 Pack of ${w.packageSize || 2}</span>` : ""}
        </div>
      </td>
      <td>
        <div style="font-size:10.5px; font-weight:700; color:var(--ink-secondary); margin-bottom:2px;">${escHtml(w.itemGrade || "Pre-Owned")}</div>
        <div class="chips-wrap inline-cell" data-open-chips="${escHtml(w.id)}" title="Click to toggle condition chips">
          ${condChips || `<span style="color:var(--ink-muted); font-size:11px;">+ Chips</span>`}
        </div>
      </td>
      ${financialCellsHTML}
      <td>
        <select class="inline-select chip chip-${LIFECYCLE_STATUSES.find((s) => s.value === w.lifecycleStatus)?.color || "green"}" data-inline-status="${escHtml(w.id)}">
          ${statusOptions}
        </select>
      </td>
      <td class="col-num ${isSold ? "col-sales-sold" : ""}">
        <span class="inline-cell" data-inline-edit="salesPrice" data-type="num" data-id="${escHtml(w.id)}" title="Click to enter/edit Sales Price">
          ${isSold ? formatHKD(w.salesPrice) : "—"}
        </span>
        ${
          isSold
            ? `<div class="${profitVal >= 0 ? "profit-pos" : "profit-neg"}" style="font-size:11.5px;">${profitVal >= 0 ? "+" : ""}${formatHKD(profitVal)}</div>`
            : ""
        }
      </td>
      <td>
        <div class="row-actions">
          ${!isSold ? `<button class="icon-btn" data-sell-watch="${escHtml(w.id)}" title="Mark as Sold" type="button">$</button>` : ""}
          <button class="icon-btn ${queued ? "in-queue" : ""}" data-toggle-label="${escHtml(w.id)}" title="${queued ? "Remove from Print Labels" : "Add to Print Labels"}" type="button">🖨</button>
          <button class="icon-btn" data-edit-watch="${escHtml(w.id)}" title="Full Edit Modal" type="button">✎</button>
        </div>
      </td>
    </tr>
  `;
}

// Compute consecutive package rowspan metadata for a list of watches inside a group
function computePackageSpans(items) {
  const leaderCostByPkg = new Map();
  state.watches.forEach((w) => {
    if (w.packageId && w.packageRole === "leader") leaderCostByPkg.set(w.packageId, Number(w.totalCost) || 0);
  });

  const contexts = items.map((w) => ({
    span: 1,
    skipMerged: false,
    leaderCost: w.packageId ? leaderCostByPkg.get(w.packageId) || 0 : 0
  }));

  if (!state.groupByBatch) return contexts;

  for (let i = 0; i < items.length; i++) {
    const w = items[i];
    if (w.packageId && w.packageRole === "leader") {
      let span = 1;
      while (i + span < items.length && items[i + span].packageId === w.packageId && items[i + span].packageRole === "member") {
        contexts[i + span].skipMerged = true;
        span++;
      }
      contexts[i].span = span;
      i += span - 1;
    }
  }
  return contexts;
}

// Compute consecutive order/lot curly-bracket ({) grouping for independent watches
function getOrderGroupMeta(w) {
  if (w.packageId) return null; // Lump-sum packages already use merged rowspan + Pack badge
  if (w.orderGroupId) {
    return {
      key: String(w.orderGroupId),
      type: w.orderGroupType === "order" ? "order" : "lot",
      label: String(w.orderGroupLabel || w.orderId || w.funbidOrderNo || "Order")
    };
  }
  const oid = String(w.orderId || "").trim();
  if (oid) {
    return {
      key: `aid_${w.batchId || ""}_${oid.toLowerCase()}`,
      type: "lot",
      label: oid
    };
  }
  return null;
}

function computeOrderGroupSpans(items) {
  const contexts = items.map(() => null);
  let i = 0;
  while (i < items.length) {
    const meta = getOrderGroupMeta(items[i]);
    if (!meta) {
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < items.length) {
      const next = getOrderGroupMeta(items[j]);
      if (!next || next.key !== meta.key) break;
      j += 1;
    }
    const len = j - i;
    if (len >= 2) {
      const groupTotalCost = round2(items.slice(i, j).reduce((s, w) => s + (Number(w.totalCost) || 0), 0));
      for (let k = 0; k < len; k++) {
        const pos = k === 0 ? "start" : k === len - 1 ? "end" : "mid";
        let cusp = "";
        if (len % 2 === 0 && k === len / 2 - 1) cusp = "bottom";
        else if (len % 2 === 1 && k === Math.floor(len / 2)) cusp = "mid";
        contexts[i + k] = {
          isGrouped: true,
          key: meta.key,
          type: meta.type,
          label: meta.label,
          size: len,
          index: k + 1,
          pos,
          cusp,
          groupTotalCost
        };
      }
    }
    i = j;
  }
  return contexts;
}

// ==================== PAGINATION (TOP + BOTTOM, BY BATCHES OR WATCHES + SHOW ALL) ====================
function buildPaginationHTML(totalItems, totalPages, isBatchPaging, totalBatches) {
  const curPage = state.filters.page;
  const pageSizeVal = isBatchPaging ? String(state.filters.batchesPerPage) : String(state.filters.itemsPerPage);

  const sizeOptions = isBatchPaging
    ? `
      <option value="3" ${pageSizeVal === "3" ? "selected" : ""}>3 Batches / page</option>
      <option value="5" ${pageSizeVal === "5" ? "selected" : ""}>5 Batches / page</option>
      <option value="10" ${pageSizeVal === "10" ? "selected" : ""}>10 Batches / page</option>
      <option value="20" ${pageSizeVal === "20" ? "selected" : ""}>20 Batches / page</option>
      <option value="all" ${pageSizeVal === "all" ? "selected" : ""}>Show All (${totalBatches} Batches)</option>
    `
    : `
      <option value="25" ${pageSizeVal === "25" ? "selected" : ""}>25 Watches / page</option>
      <option value="50" ${pageSizeVal === "50" ? "selected" : ""}>50 Watches / page</option>
      <option value="100" ${pageSizeVal === "100" ? "selected" : ""}>100 Watches / page</option>
      <option value="200" ${pageSizeVal === "200" ? "selected" : ""}>200 Watches / page</option>
      <option value="all" ${pageSizeVal === "all" ? "selected" : ""}>Show All (${totalItems} Watches)</option>
    `;

  // Build compact page number pills (1 ... cur-1 cur cur+1 ... total)
  const pageBtns = [];
  if (totalPages > 1) {
    const pagesToShow = new Set([1, totalPages, curPage - 1, curPage, curPage + 1].filter((p) => p >= 1 && p <= totalPages));
    const sorted = [...pagesToShow].sort((a, b) => a - b);
    let prev = 0;
    for (const p of sorted) {
      if (prev && p - prev > 1) pageBtns.push(`<span style="color:var(--ink-muted); padding:0 2px;">…</span>`);
      pageBtns.push(`<button class="page-num-btn ${p === curPage ? "active" : ""}" data-page-jump="${p}" type="button">${p}</button>`);
      prev = p;
    }
  }

  return `
    <div class="page-controls">
      <span>Page <strong>${curPage}</strong> of <strong>${totalPages}</strong> (${totalItems} watches${isBatchPaging ? ` · ${totalBatches} batches` : ""})</span>
      <select class="page-size-select" data-page-size-select="1" aria-label="Items per page">
        ${sizeOptions}
      </select>
    </div>
    <div class="page-controls">
      <button class="btn btn-xs" data-page-nav="prev" ${curPage <= 1 ? "disabled" : ""} type="button">← Prev</button>
      ${pageBtns.join("")}
      <button class="btn btn-xs" data-page-nav="next" ${curPage >= totalPages ? "disabled" : ""} type="button">Next →</button>
    </div>
  `;
}

function renderWatchesView() {
  const filtered = getFilteredWatches();
  renderWatchKPIs(filtered);
  renderTableHeader();

  const inQueueSet = new Set(state.labelQueue);
  const colSpan = getColCount();

  // Decide pagination mode: paginate by whole Batches when grouped in Table mode, or by Watches otherwise
  const isBatchPaging = state.viewMode === "table" && state.groupByBatch;
  let totalPages = 1;
  let pageGroups = [];
  let pageItems = [];
  let totalBatches = 0;

  if (isBatchPaging) {
    const allGroups = [];
    const byKey = new Map();
    for (const w of filtered) {
      const key = String(w.batchId || "Unassigned").trim() || "Unassigned";
      if (!byKey.has(key)) {
        const g = { batchId: key, items: [] };
        byKey.set(key, g);
        allGroups.push(g);
      }
      byKey.get(key).items.push(w);
    }
    totalBatches = allGroups.length;
    const bpp = state.filters.batchesPerPage;
    if (bpp === "all") {
      totalPages = 1;
      state.filters.page = 1;
      pageGroups = allGroups;
    } else {
      const size = Math.max(1, Number(bpp) || 5);
      totalPages = Math.max(1, Math.ceil(allGroups.length / size));
      if (state.filters.page > totalPages) state.filters.page = totalPages;
      const start = (state.filters.page - 1) * size;
      pageGroups = allGroups.slice(start, start + size);
    }
    pageItems = pageGroups.flatMap((g) => g.items);
  } else {
    const ipp = state.filters.itemsPerPage;
    if (ipp === "all") {
      totalPages = 1;
      state.filters.page = 1;
      pageItems = filtered;
    } else {
      const size = Math.max(1, Number(ipp) || 50);
      totalPages = Math.max(1, Math.ceil(filtered.length / size));
      if (state.filters.page > totalPages) state.filters.page = totalPages;
      const start = (state.filters.page - 1) * size;
      pageItems = filtered.slice(start, start + size);
    }
  }

  $("wl-result-meta").textContent =
    filtered.length === state.watches.length
      ? `Showing ${pageItems.length} of ${filtered.length} watches`
      : `Filtered: ${filtered.length} of ${state.watches.length} watches`;

  const paginationHTML = buildPaginationHTML(filtered.length, totalPages, isBatchPaging, totalBatches);

  if (state.viewMode === "table") {
    $("wl-table-shell").classList.remove("hidden");
    $("wl-grid-shell").classList.add("hidden");

    if (!pageItems.length) {
      $("wl-tbody").innerHTML = `<tr><td colspan="${colSpan}"><div class="empty-state" style="border:none;">No watches match your filters. Try clicking <strong>Reset Filters</strong> or importing <code>Watch List.zip</code>.</div></td></tr>`;
    } else if (isBatchPaging) {
      const htmlParts = [];
      for (const g of pageGroups) {
        const allInBatch = state.watches.filter((x) => (String(x.batchId || "Unassigned").trim() || "Unassigned") === g.batchId);
        const batchCost = allInBatch.reduce((s, x) => s + (Number(x.totalCost) || 0), 0);
        const batchSold = allInBatch.filter((x) => x.lifecycleStatus === "Sold").length;
        const primaryProxy = g.items[0]?.proxyService || "";
        const latestDate = g.items.map((x) => x.purchaseDate).filter(Boolean).sort().pop() || "";
        const isCollapsed = state.collapsedBatches.has(g.batchId);
        const batchIds = allInBatch.map((x) => x.id);
        const selInBatch = batchIds.filter((id) => state.selectedWatchIds.has(id)).length;
        const allBatchChecked = batchIds.length > 0 && selInBatch === batchIds.length;

        htmlParts.push(`
          <tr class="batch-group-row ${isCollapsed ? "collapsed" : ""}" data-batch-group="${escHtml(g.batchId)}">
            <td colspan="${colSpan}">
              <div class="batch-group-inner">
                <div class="batch-group-left">
                  <input type="checkbox" class="batch-select-cb" data-batch-select="${escHtml(g.batchId)}" ${allBatchChecked ? "checked" : ""} title="Select / deselect all watches in Batch #${escHtml(g.batchId)}" />
                  <div style="display:inline-flex; align-items:center; gap:8px;" data-toggle-batch="${escHtml(g.batchId)}">
                    <span class="batch-chevron">▼</span>
                    <span>📦 Batch #${escHtml(g.batchId)}${latestDate ? ` (${formatDateDisplay(latestDate)})` : ""}</span>
                    <span class="batch-count-pill">Total Watches: ${allInBatch.length}</span>
                    ${primaryProxy ? `<span class="batch-meta-pill">${escHtml(primaryProxy)}</span>` : ""}
                    <span class="batch-meta-pill">Cost: ${formatHKD(batchCost)}</span>
                    ${batchSold ? `<span class="batch-meta-pill" style="color:var(--profit);">Sold: ${batchSold}</span>` : ""}
                  </div>
                </div>
                <div class="batch-group-actions">
                  <button class="btn btn-xs" type="button" data-batch-print="${escHtml(g.batchId)}">🖨 Print #${escHtml(g.batchId)}</button>
                  <button class="btn btn-xs" type="button" data-batch-split="${escHtml(g.batchId)}">✈ Split Ship</button>
                  <button class="btn btn-xs" type="button" data-batch-add="${escHtml(g.batchId)}">+ Add to #${escHtml(g.batchId)}</button>
                </div>
              </div>
            </td>
          </tr>
        `);

        if (!isCollapsed) {
          const pkgContexts = computePackageSpans(g.items);
          const ogContexts = computeOrderGroupSpans(g.items);
          g.items.forEach((w, idx) => {
            htmlParts.push(renderWatchRowHTML(w, inQueueSet, pkgContexts[idx], ogContexts[idx]));
          });
        }
      }
      $("wl-tbody").innerHTML = htmlParts.join("");
    } else {
      const pkgContexts = computePackageSpans(pageItems);
      const ogContexts = computeOrderGroupSpans(pageItems);
      $("wl-tbody").innerHTML = pageItems.map((w, idx) => renderWatchRowHTML(w, inQueueSet, pkgContexts[idx], ogContexts[idx])).join("");
    }

    $("wl-pagination-top").innerHTML = paginationHTML;
    $("wl-pagination").innerHTML = paginationHTML;
  } else {
    $("wl-table-shell").classList.add("hidden");
    $("wl-grid-shell").classList.remove("hidden");

    if (!pageItems.length) {
      $("wl-grid").innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No watches match your filters.</div>`;
    } else {
      $("wl-grid").innerHTML = pageItems
        .map((w) => {
          const isSold = w.lifecycleStatus === "Sold";
          const photos = getWatchPhotos(w);
          const thumb = photos[0] ? getPhotoUrl(photos[0], "label") : "";
          const displayName = (w.model || "").trim() || w.orderId || "Watch";
          const condChips = (w.conditions || [])
            .slice(0, 4)
            .map((c) => {
              const sup = getSupersededConditionReason(c, w);
              return `<span class="chip chip-${getTagColor(c)}${sup ? " chip-superseded" : ""}"${sup ? ` title="${escHtml(sup)}"` : ""}>${escHtml(c)}</span>`;
            })
            .join("");
          const profitVal = isSold ? (w.netProfit != null ? Number(w.netProfit) : round2((Number(w.salesPrice) || 0) - (Number(w.totalCost) || 0))) : null;
          const queued = inQueueSet.has(w.id);
          const hasNote = Boolean((w.orderId || "").trim() || getCleanNoteBody(w) || (w.listingTitle || "").trim());

          return `
            <article class="watch-card" ${w.customColor ? `style="border-top: 4px solid ${escHtml(w.customColor)};"` : ""}>
              <div class="watch-card-media" data-gallery-watch="${escHtml(w.id)}">
                ${thumb ? `<img src="${escHtml(thumb)}" alt="${escHtml(displayName)}" loading="lazy" />` : `<span style="color:var(--ink-muted); font-size:12px;">No Photo</span>`}
                <div class="watch-card-badges">
                  <span class="batch-pill">${w.batchId ? "#" + escHtml(w.batchId) : "—"}</span>
                  ${statusChipHTML(w.lifecycleStatus)}
                </div>
                ${photos.length > 1 ? `<span class="thumb-count-badge" style="bottom:6px; right:6px; font-size:10.5px;">📷 ${photos.length}</span>` : ""}
              </div>
              <div class="watch-card-body">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:4px;">
                  <div class="model-cell-title ${w.model ? "" : "model-empty"}">${escHtml((w.model || "").trim() || "+ Enter Model No.")}</div>
                  <button type="button" class="note-btn ${hasNote ? "has-note" : ""}" data-open-note="${escHtml(w.id)}" data-note-hover="${escHtml(w.id)}" aria-label="Edit details and custom mod">${NOTE_EDIT_SVG}</button>
                </div>
                <div style="font-size:11.5px; color:var(--ink-secondary);">
                  ${escHtml(w.itemGrade || "Pre-Owned")} · ${escHtml(formatDateDisplay(w.purchaseDate))} · ${
            w.proxyUrl ? `<a href="${escHtml(w.proxyUrl)}" target="_blank" rel="noopener">${escHtml(w.proxyService || "Link")} ↗</a>` : escHtml(w.proxyService || "—")
          }
                </div>
                <div class="model-cell-meta">
                  ${w.location ? `<span class="loc-badge">@${escHtml(w.location)}</span>` : ""}
                  ${w.modNote ? `<span class="mod-badge">${w.customColor ? `<span class="color-dot" style="background:${escHtml(w.customColor)};"></span>` : ""}${escHtml(w.modNote)}</span>` : ""}
                  ${w.packageId ? `<span class="pkg-badge">📦 Pack of ${w.packageSize || 2}</span>` : ""}
                </div>
                <div class="chips-wrap">${condChips}</div>
              </div>
              <div class="watch-card-footer">
                <div class="mono">
                  <div style="font-weight:800; font-size:14px; color:var(--accent-dark);">${w.packageRole === "member" ? "Incl. in Pkg" : formatHKD(w.totalCost)}</div>
                  ${isSold ? `<div class="${profitVal >= 0 ? "profit-pos" : "profit-neg"}" style="font-size:11.5px;">Sold ${formatHKD(w.salesPrice)} (${profitVal >= 0 ? "+" : ""}${formatHKD(profitVal)})</div>` : ""}
                </div>
                <div class="row-actions">
                  ${!isSold ? `<button class="icon-btn" data-sell-watch="${escHtml(w.id)}" title="Mark Sold" type="button">$</button>` : ""}
                  <button class="icon-btn ${queued ? "in-queue" : ""}" data-toggle-label="${escHtml(w.id)}" title="Print Label" type="button">🖨</button>
                  <button class="icon-btn" data-edit-watch="${escHtml(w.id)}" title="Edit" type="button">✎</button>
                </div>
              </div>
            </article>
          `;
        })
        .join("");
    }
    $("wl-grid-pagination-top").innerHTML = paginationHTML;
    $("wl-grid-pagination").innerHTML = paginationHTML;
  }

  updateSelectionUI();
}

function updateSelectionUI() {
  const count = state.selectedWatchIds.size;
  const bar = $("bulk-action-bar");
  if (bar) {
    bar.classList.toggle("hidden", count === 0);
    $("bulk-sel-count").textContent = `${count} selected`;
  }

  // Sync row checkbox states & row-selected classes without full re-render
  document.querySelectorAll("#wl-tbody tr[data-watch-row]").forEach((tr) => {
    const id = tr.dataset.watchRow;
    const checked = state.selectedWatchIds.has(id);
    tr.classList.toggle("row-selected", checked);
    const cb = tr.querySelector(".row-select-cb");
    if (cb) cb.checked = checked;
  });

  // Sync header select-all checkbox (indeterminate when partial)
  const master = $("wl-select-all");
  if (master) {
    const pageRowIds = [...document.querySelectorAll("#wl-tbody .row-select-cb")].map((cb) => cb.dataset.rowSelect);
    const checkedCount = pageRowIds.filter((id) => state.selectedWatchIds.has(id)).length;
    master.checked = pageRowIds.length > 0 && checkedCount === pageRowIds.length;
    master.indeterminate = checkedCount > 0 && checkedCount < pageRowIds.length;
  }

  // Sync per-batch checkboxes (indeterminate when partial)
  document.querySelectorAll(".batch-select-cb").forEach((cb) => {
    const b = cb.dataset.batchSelect;
    const batchIds = state.watches.filter((w) => (String(w.batchId || "Unassigned").trim() || "Unassigned") === b).map((w) => w.id);
    const selCount = batchIds.filter((id) => state.selectedWatchIds.has(id)).length;
    cb.checked = batchIds.length > 0 && selCount === batchIds.length;
    cb.indeterminate = selCount > 0 && selCount < batchIds.length;
  });
}

// ==================== FLOATING HOVER NOTE CARD & COST BREAKDOWN CARD ====================
function positionFloatingCard(el, clientX, clientY, width = 310, heightEst = 180) {
  let left = clientX + 16;
  let top = clientY + 14;
  if (left + width > window.innerWidth - 10) left = clientX - width - 14;
  if (top + heightEst > window.innerHeight - 10) top = Math.max(10, clientY - heightEst - 10);
  el.style.left = `${Math.max(10, left)}px`;
  el.style.top = `${Math.max(10, top)}px`;
}

function showNoteHoverCard(watchId, clientX, clientY) {
  if (window.innerWidth < 768) return;
  const w = state.watches.find((x) => x.id === watchId);
  if (!w) return;
  const orderId = (w.orderId || "").trim();
  const body = getCleanNoteBody(w);
  const listingTitle = (w.listingTitle || "").trim();
  if (!orderId && !body && !listingTitle) {
    $("note-hover-card").classList.add("hidden");
    return;
  }
  const titleText = (w.model || "").trim() || orderId || "Watch";
  const card = $("note-hover-card");
  card.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
      <strong class="mono" style="font-size:12.5px;">${escHtml(titleText)}</strong>
      ${orderId ? `<span class="order-id-pill">${escHtml(orderId)}</span>` : ""}
    </div>
    ${
      listingTitle
        ? `<div style="margin-top:6px; font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:0.04em; color:var(--ink-muted);">Yahoo / Funbid Title</div><div style="margin-top:2px; font-size:11.5px; color:var(--ink-secondary); line-height:1.35;">${escHtml(listingTitle)}</div>`
        : ""
    }
    ${body ? `<div class="hover-note-body">${escHtml(body)}</div>` : ""}
    <div style="margin-top:6px; font-size:10.5px; color:var(--ink-muted);">Click 📝 to edit Order ID &amp; Remarks</div>
  `;
  card.classList.remove("hidden");
  positionFloatingCard(card, clientX, clientY, 320, 180);
}

function showCostHoverCard(watchId, clientX, clientY) {
  if (window.innerWidth < 768 || state.columnsMode === "detailed") return;
  const w = state.watches.find((x) => x.id === watchId);
  if (!w || w.packageRole === "member") return;
  const titleText = (w.model || "").trim() || w.orderId || "Watch";
  const card = $("cost-hover-card");
  card.innerHTML = `
    <div style="font-weight:800; font-size:12px; margin-bottom:5px;">Cost Breakdown · ${escHtml(titleText)}</div>
    <div class="cost-breakdown-row"><span>Foreign Price</span><span>${w.foreignPrice ? escHtml(formatForeign(w.foreignPrice, w.foreignCurrency || "JPY")) : "—"}</span></div>
    <div class="cost-breakdown-row"><span>Ex. Rate</span><span>${w.fxRate ? Number(w.fxRate).toFixed(5) : "—"}</span></div>
    <div class="cost-breakdown-row"><span>Unit Paid (HK$)</span><span>${fmtShortMoney(w.unitPriceHKD)}</span></div>
    <div class="cost-breakdown-row"><span>Service Fee</span><span>${fmtShortMoney(w.serviceFee, w.serviceFeeCurrency || "HKD")}</span></div>
    <div class="cost-breakdown-row"><span>Tax</span><span>${fmtShortMoney(w.tax, w.taxCurrency || "HKD")}</span></div>
    <div class="cost-breakdown-row"><span>Local Ship</span><span>${fmtShortMoney(w.localShipping, w.localShippingCurrency || "HKD")}</span></div>
    <div class="cost-breakdown-row"><span>Intl Ship</span><span>${fmtShortMoney(w.intlShipping)}</span></div>
    <div class="cost-breakdown-row" style="color:var(--profit);"><span>Discount</span><span>${Number(w.discount) ? "-" + fmtShortMoney(w.discount, w.discountCurrency || "HKD") : "—"}</span></div>
    <div class="cost-breakdown-row total"><span>Total Cost</span><span>${formatHKD(w.totalCost)}</span></div>
  `;
  card.classList.remove("hidden");
  positionFloatingCard(card, clientX, clientY, 255, 220);
}

// ==================== INLINE CELL EDITING & POPOVERS ====================
function startInlineEdit(cellEl) {
  if (cellEl.querySelector("input, textarea")) return;
  const watchId = cellEl.dataset.id;
  const field = cellEl.dataset.inlineEdit;
  const isNum = cellEl.dataset.type === "num";
  const w = state.watches.find((x) => x.id === watchId);
  if (!w) return;

  const currentVal = w[field] ?? "";
  const editor = document.createElement("input");
  editor.className = `inline-input ${isNum ? "num" : ""}`;
  editor.type = isNum ? "number" : "text";
  if (isNum) editor.step = "any";
  editor.value = isNum && Number(currentVal) === 0 ? "" : String(currentVal);

  const originalHTML = cellEl.innerHTML;
  cellEl.innerHTML = "";
  cellEl.appendChild(editor);
  editor.focus();
  editor.select();

  let finished = false;
  const cancel = () => {
    if (finished) return;
    finished = true;
    cellEl.innerHTML = originalHTML;
  };

  const commit = async () => {
    if (finished) return;
    finished = true;
    const rawVal = editor.value.trim();
    let newVal = isNum ? (rawVal === "" ? 0 : parseFloat(rawVal) || 0) : rawVal;
    if (field === "discount") newVal = Math.abs(newVal);

    const prevVal = isNum
      ? field === "discount"
        ? Math.abs(Number(currentVal) || 0)
        : Number(currentVal) || 0
      : String(currentVal);
    if (newVal === prevVal) {
      cellEl.innerHTML = originalHTML;
      return;
    }

    const before = cloneDoc(w);
    const updated = { ...cloneDoc(w), [field]: newVal };

    if (["foreignPrice", "unitPriceHKD", "serviceFee", "tax", "localShipping", "intlShipping", "discount", "salesPrice"].includes(field)) {
      updated.useManualTotal = false;
      if (field === "salesPrice" && newVal > 0 && updated.lifecycleStatus !== "Sold") {
        updated.lifecycleStatus = "Sold";
        if (!updated.soldDate) updated.soldDate = todayISO();
      }
      const calc = computeWatchCosts(updated);
      updated.fxRate = calc.fxRate;
      updated.unitPriceHKD = calc.unitPriceHKD;
      updated.totalCost = calc.totalCost;
      updated.netProfit = calc.netProfit;
    }

    try {
      const label = updated.model || updated.orderId || "Watch";
      await commitTrackedChange({
        actionType: "Inline Edit",
        summary: `Edited ${field} on ${label}`,
        watchChanges: [{ id: watchId, before, after: updated }]
      });
      const row = document.querySelector(`[data-watch-row="${watchId}"] [data-inline-edit="${field}"]`);
      if (row) {
        row.classList.add("saved-flash");
        setTimeout(() => row.classList.remove("saved-flash"), 700);
      }
      toast(`Saved ${label}`, "success");
    } catch (err) {
      toast(`Save failed: ${err.message}`, "error");
      cellEl.innerHTML = originalHTML;
    }
  };

  editor.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    } else if (e.key === "Enter") {
      e.preventDefault();
      commit();
    }
  });
  editor.addEventListener("blur", commit);
}

function openChipPopover(watchId, anchorEl) {
  const w = state.watches.find((x) => x.id === watchId);
  if (!w) return;
  $("note-popover").classList.add("hidden");
  $("cost-popover").classList.add("hidden");
  state.popoverWatchId = watchId;
  state.popoverConditions = new Set(w.conditions || []);
  rebuildConditionPickers();
  $("cp-others-wrap")?.classList.toggle("hidden", !state.popoverConditions.has("Others"));
  if ($("cp-others-text")) $("cp-others-text").value = "";
  const pop = $("chip-popover");
  pop.classList.remove("hidden");
  const rect = anchorEl.getBoundingClientRect();
  positionFloatingCard(pop, rect.left - 16, rect.bottom - 6, 360, 290);
}

function syncNotePopoverModUI() {
  const m = state.npModState;
  document.querySelectorAll("#np-part-group [data-np-part]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.npPart === (m.part || ""));
  });
  if ($("np-transparent")) $("np-transparent").checked = Boolean(m.transparent);
  const curHex = (m.colorHex || "").toLowerCase();
  document.querySelectorAll("#np-color-picker [data-np-color-hex]").forEach((btn) => {
    btn.classList.toggle("selected", btn.dataset.npColorHex.toLowerCase() === curHex);
  });
  if ($("np-custom-color") && /^#[0-9a-f]{6}$/i.test(curHex)) {
    $("np-custom-color").value = curHex;
  }
  const label = buildCustomModLabel(m);
  if ($("np-mod-preview-text")) $("np-mod-preview-text").textContent = label || "None";
  const dot = $("np-mod-preview-dot");
  if (dot) {
    if (m.colorHex) {
      dot.style.background = m.colorHex;
      dot.classList.remove("hidden");
    } else {
      dot.classList.add("hidden");
    }
  }
}

function openNotePopover(watchId, anchorEl) {
  const w = state.watches.find((x) => x.id === watchId);
  if (!w) return;
  $("chip-popover").classList.add("hidden");
  $("cost-popover").classList.add("hidden");
  $("note-hover-card").classList.add("hidden");
  state.notePopoverWatchId = watchId;
  const titleText = (w.model || "").trim() || w.orderId || "Watch";
  $("note-popover-title").textContent = `Details & Mod — ${titleText}`;
  $("np-order-id").value = w.orderId || "";
  $("np-listing-title").value = w.listingTitle || "";
  $("np-notes").value = getCleanNoteBody(w);
  state.npModState = inferCustomModFromWatch(w, getEffectiveColorPresets());
  if ($("np-mod-extra")) $("np-mod-extra").value = state.npModState.extraNote || "";
  rebuildColorPickers();
  syncNotePopoverModUI();
  const pop = $("note-popover");
  pop.classList.remove("hidden");
  const rect = anchorEl.getBoundingClientRect();
  positionFloatingCard(pop, rect.left - 16, rect.bottom - 6, 385, 430);
}

function getCostPopoverValues() {
  return {
    serviceFee: parseFloat($("cp-service-fee").value) || 0,
    serviceFeeCurrency: $("cp-service-fee-curr").value || "HKD",
    tax: parseFloat($("cp-tax").value) || 0,
    taxCurrency: $("cp-tax-curr").value || "HKD",
    localShipping: parseFloat($("cp-local-ship").value) || 0,
    localShippingCurrency: $("cp-local-ship-curr").value || "HKD",
    intlShipping: parseFloat($("cp-intl-ship").value) || 0,
    discount: Math.abs(parseFloat($("cp-discount").value) || 0),
    discountCurrency: $("cp-discount-curr").value || "HKD"
  };
}

function updateCostPopoverPreview() {
  const w = state.watches.find((x) => x.id === state.costPopoverWatchId);
  if (!w) return;
  const vals = getCostPopoverValues();
  const calc = computeWatchCosts({ ...w, ...vals, useManualTotal: false });
  $("cp-total-preview").textContent = formatHKD(calc.totalCost);
}

function openCostPopover(watchId, anchorEl) {
  const w = state.watches.find((x) => x.id === watchId);
  if (!w) return;
  $("chip-popover").classList.add("hidden");
  $("note-popover").classList.add("hidden");
  $("cost-hover-card").classList.add("hidden");
  state.costPopoverWatchId = watchId;

  $("cost-popover-title").textContent = `Costs — ${w.model}`;
  $("cp-base-summary").textContent =
    `Paid HK$: ${formatHKD(w.unitPriceHKD)}` +
    (w.fxRate ? ` · Ex.Rate: ${Number(w.fxRate).toFixed(5)}` : "");

  $("cp-service-fee").value = Number(w.serviceFee) ? String(w.serviceFee) : "";
  $("cp-service-fee-curr").value = w.serviceFeeCurrency || "HKD";
  $("cp-tax").value = Number(w.tax) ? String(w.tax) : "";
  $("cp-tax-curr").value = w.taxCurrency || "HKD";
  $("cp-local-ship").value = Number(w.localShipping) ? String(w.localShipping) : "";
  $("cp-local-ship-curr").value = w.localShippingCurrency || "HKD";
  $("cp-intl-ship").value = Number(w.intlShipping) ? String(w.intlShipping) : "";
  const discVal = Math.abs(Number(w.discount) || 0);
  $("cp-discount").value = discVal ? String(discVal) : "";
  $("cp-discount-curr").value = w.discountCurrency || "HKD";

  updateCostPopoverPreview();

  const pop = $("cost-popover");
  pop.classList.remove("hidden");
  const rect = anchorEl.getBoundingClientRect();
  positionFloatingCard(pop, rect.left - 240, rect.bottom + 4, 345, 310);

  const firstZero = [
    ["cp-service-fee", Number(w.serviceFee) || 0],
    ["cp-tax", Number(w.tax) || 0],
    ["cp-local-ship", Number(w.localShipping) || 0],
    ["cp-intl-ship", Number(w.intlShipping) || 0],
    ["cp-discount", discVal]
  ].find(([, val]) => val === 0);
  const focusId = firstZero ? firstZero[0] : "cp-service-fee";
  setTimeout(() => {
    const el = $(focusId);
    if (el) {
      el.focus();
      el.select();
    }
  }, 40);
}

// ==================== BULK BATCH IMPORT ====================
const BULK_PASTE_HINTS = {
  funbid:
    '👉 Or click here and press <strong>Ctrl+V</strong> after copying your Funbid parcel table directly from the website (preserves thumbnails, item IDs like q1245534401 + item links, weights, HKD + JPY prices, fees, taxes &amp; discounts automatically!).',
  buyee:
    '👉 Buyee parser is separated from Funbid and ready for your Buyee table format. Paste a Buyee table (or upload a screenshot/PDF via AI) — share a Buyee sample anytime for full column mapping.'
};

function updateBulkPlatformUI(forcedPlatform = "") {
  const platform = forcedPlatform || (/buyee/i.test($("bk-proxy").value) ? "buyee" : "funbid");
  const badge = $("bk-format-badge");
  if (badge) {
    if (platform === "buyee") {
      badge.textContent = "Parser: Buyee (beta)";
      badge.className = "chip chip-amber";
    } else {
      badge.textContent = "Parser: Funbid";
      badge.className = "chip chip-blue";
    }
  }
  const zone = $("bk-paste-zone");
  if (zone && !zone.dataset.hasPasted) {
    zone.innerHTML = BULK_PASTE_HINTS[platform] || BULK_PASTE_HINTS.funbid;
  }
}

function updateBulkTotalsBar() {
  if (!state.bulkRows.length) {
    $("bk-totals").textContent = "0 watches staged";
    return;
  }
  const sumHKD = state.bulkRows.reduce((s, r) => s + (Number(r.totalCost) || 0), 0);
  const linkCount = state.bulkRows.filter((r) => Boolean(r.proxyUrl)).length;
  $("bk-totals").textContent = `${state.bulkRows.length} watches staged (${linkCount} links) · Total Batch Cost: ${formatHKD(sumHKD)}`;
}

function openBulkModal() {
  const maxBatch = Math.max(0, ...state.watches.map((w) => parseBatchSortKey(w.batchId)));
  $("bk-batch").value = maxBatch > 0 ? String(Math.floor(maxBatch) + 1) : "1";
  $("bk-date").value = todayISO();
  $("bk-intl-total").value = "";
  $("bk-status-msg").textContent = "";
  if ($("bk-auto-shared")) $("bk-auto-shared").checked = true;
  if ($("bk-auto-cloudinary")) $("bk-auto-cloudinary").checked = true;
  delete $("bk-paste-zone").dataset.hasPasted;
  updateBulkPlatformUI();
  renderBulkStagingTable();
  openModal("bulk-modal");
}

function recalculateBulkIntlSplit() {
  const totalIntl = parseFloat($("bk-intl-total").value) || 0;
  const mode = $("bk-split-mode").value;
  if (!state.bulkRows.length) return;
  const weights = state.bulkRows.map((r) => Math.max(0, Number(r.weightKg) || 0));
  const shares =
    totalIntl > 0
      ? mode === "weight" && weights.some((w) => w > 0)
        ? splitProportionalExact(totalIntl, weights, 2)
        : splitEqualExact(totalIntl, state.bulkRows.length, 2)
      : state.bulkRows.map(() => 0);

  state.bulkRows.forEach((r, idx) => {
    r.intlShipping = shares[idx] || 0;
    recalcSingleBulkRow(r);
  });

  // Keep _splitOrigin.intlShipping synced with the group sum so re-splitting/merging stays exact
  const seenSplit = new Map();
  state.bulkRows.forEach((r) => {
    if (!r.splitGroupId) return;
    if (!seenSplit.has(r.splitGroupId)) seenSplit.set(r.splitGroupId, []);
    seenSplit.get(r.splitGroupId).push(r);
  });
  for (const grp of seenSplit.values()) {
    const grpIntlSum = round2(grp.reduce((s, r) => s + (Number(r.intlShipping) || 0), 0));
    grp.forEach((r) => {
      if (r._splitOrigin) r._splitOrigin.intlShipping = grpIntlSum;
    });
  }

  renderBulkStagingTable();
}

function refreshBulkSharedSplits() {
  const autoBox = $("bk-auto-shared");
  const enabled = autoBox ? autoBox.checked : true;
  return applyFunbidSharedOrderSplits(state.bulkRows, enabled);
}

function openBulkSplitPopover(idx, anchorEl) {
  const r = state.bulkRows[idx];
  if (!r) return;
  state.bkSplitPopoverIdx = idx;
  const isAlreadySplit = Boolean(r.splitGroupId);
  const groupRows = isAlreadySplit ? state.bulkRows.filter((x) => x.splitGroupId === r.splitGroupId) : [r];
  const baseTotal = round2(groupRows.reduce((s, x) => s + (Number(x.totalCost) || 0), 0));

  $("bk-split-title").textContent = `Split ${r.orderId || `Row #${idx + 1}`}`;
  $("bk-split-desc").textContent = isAlreadySplit
    ? `Currently split into ${groupRows.length} watches (${formatHKD(baseTotal)} total). Pick a new count or merge back:`
    : `Divide Wt, JP¥, HK$, Fee, Tax, Local, Intl & Disc evenly (${formatHKD(baseTotal)} total):`;
  $("bk-split-custom").value = isAlreadySplit ? String(groupRows.length) : "2";
  $("btn-bk-unsplit").classList.toggle("hidden", !isAlreadySplit);

  const pop = $("bk-split-popover");
  pop.classList.remove("hidden");
  const rect = anchorEl.getBoundingClientRect();
  positionFloatingCard(pop, rect.left - 210, rect.bottom + 4, 260, 155);
  setTimeout(() => $("bk-split-custom").focus(), 30);
}

function splitBulkRow(idx, count) {
  const n = Math.floor(Number(count) || 0);
  if (n < 2 || n > 20) return toast("Enter a watch count between 2 and 20.", "error");
  const target = state.bulkRows[idx];
  if (!target) return;

  let insertAt = idx;
  let removeCount = 1;
  let origin;
  let template = { ...target };
  let existingRows = [target];
  let splitGroupId = target.splitGroupId || `lot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  if (target.splitGroupId) {
    const firstIdx = state.bulkRows.findIndex((r) => r.splitGroupId === target.splitGroupId);
    existingRows = state.bulkRows.filter((r) => r.splitGroupId === target.splitGroupId);
    insertAt = firstIdx >= 0 ? firstIdx : idx;
    removeCount = existingRows.length;
    template = { ...existingRows[0] };
    origin = template._splitOrigin ? { ...template._splitOrigin } : {
      weightKg: round2(existingRows.reduce((s, x) => s + (Number(x.weightKg) || 0), 0)),
      foreignPrice: round2(existingRows.reduce((s, x) => s + (Number(x.foreignPrice) || 0), 0)),
      unitPriceHKD: round2(existingRows.reduce((s, x) => s + (Number(x.unitPriceHKD) || 0), 0)),
      serviceFee: round2(existingRows.reduce((s, x) => s + (Number(x.serviceFee) || 0), 0)),
      tax: round2(existingRows.reduce((s, x) => s + (Number(x.tax) || 0), 0)),
      localShipping: round2(existingRows.reduce((s, x) => s + (Number(x.localShipping) || 0), 0)),
      intlShipping: round2(existingRows.reduce((s, x) => s + (Number(x.intlShipping) || 0), 0)),
      discount: round2(existingRows.reduce((s, x) => s + Math.abs(Number(x.discount) || 0), 0))
    };
  } else {
    origin = {
      weightKg: Number(target.weightKg) || 0,
      foreignPrice: Number(target.foreignPrice) || 0,
      unitPriceHKD: Number(target.unitPriceHKD) || 0,
      serviceFee: Number(target.serviceFee) || 0,
      tax: Number(target.tax) || 0,
      localShipping: Number(target.localShipping) || 0,
      intlShipping: Number(target.intlShipping) || 0,
      discount: Math.abs(Number(target.discount) || 0)
    };
  }

  const jpDecimals = Number.isInteger(origin.foreignPrice) ? 0 : 2;
  const wtParts = splitEqualExact(origin.weightKg, n, 3);
  const jpParts = splitEqualExact(origin.foreignPrice, n, jpDecimals);
  const hkdParts = splitEqualExact(origin.unitPriceHKD, n, 2);
  const feeParts = splitEqualExact(origin.serviceFee, n, 2);
  const taxParts = splitEqualExact(origin.tax, n, 2);
  const locParts = splitEqualExact(origin.localShipping, n, 2);
  const intlParts = splitEqualExact(origin.intlShipping, n, 2);
  const discParts = splitEqualExact(origin.discount, n, 2);

  const newRows = Array.from({ length: n }, (_, k) => {
    const prev = existingRows[k];
    const row = {
      ...template,
      model: prev ? prev.model : k === 0 ? template.model || "" : "",
      labelNotes: prev ? prev.labelNotes : k === 0 ? template.labelNotes || "" : "",
      weightKg: wtParts[k],
      foreignPrice: jpParts[k],
      unitPriceHKD: hkdParts[k],
      serviceFee: feeParts[k],
      tax: taxParts[k],
      localShipping: locParts[k],
      intlShipping: intlParts[k],
      discount: Math.abs(discParts[k]),
      splitGroupId,
      splitCount: n,
      splitIndex: k + 1,
      _splitOrigin: { ...origin },
      _rawShared: template._rawShared ? { ...template._rawShared } : undefined
    };
    recalcSingleBulkRow(row);
    return row;
  });

  state.bulkRows.splice(insertAt, removeCount, ...newRows);
  refreshBulkSharedSplits();
  $("bk-split-popover").classList.add("hidden");
  renderBulkStagingTable();

  const origTotal = round2(newRows.reduce((s, r) => s + (Number(r.totalCost) || 0), 0));
  toast(`Split ${template.orderId || "row"} into ${n} watches (total ${formatHKD(origTotal)})`, "success");
}

function unsplitBulkRow(idx) {
  const target = state.bulkRows[idx];
  if (!target || !target.splitGroupId) return;
  const gid = target.splitGroupId;
  const firstIdx = state.bulkRows.findIndex((r) => r.splitGroupId === gid);
  const groupRows = state.bulkRows.filter((r) => r.splitGroupId === gid);
  const first = groupRows[0];
  const origin = first._splitOrigin || {
    weightKg: round2(groupRows.reduce((s, x) => s + (Number(x.weightKg) || 0), 0)),
    foreignPrice: round2(groupRows.reduce((s, x) => s + (Number(x.foreignPrice) || 0), 0)),
    unitPriceHKD: round2(groupRows.reduce((s, x) => s + (Number(x.unitPriceHKD) || 0), 0)),
    serviceFee: round2(groupRows.reduce((s, x) => s + (Number(x.serviceFee) || 0), 0)),
    tax: round2(groupRows.reduce((s, x) => s + (Number(x.tax) || 0), 0)),
    localShipping: round2(groupRows.reduce((s, x) => s + (Number(x.localShipping) || 0), 0)),
    intlShipping: round2(groupRows.reduce((s, x) => s + (Number(x.intlShipping) || 0), 0)),
    discount: round2(groupRows.reduce((s, x) => s + Math.abs(Number(x.discount) || 0), 0))
  };

  const merged = {
    ...first,
    weightKg: origin.weightKg,
    foreignPrice: origin.foreignPrice,
    unitPriceHKD: origin.unitPriceHKD,
    serviceFee: origin.serviceFee,
    tax: origin.tax,
    localShipping: origin.localShipping,
    intlShipping: origin.intlShipping,
    discount: Math.abs(origin.discount)
  };
  delete merged.splitGroupId;
  delete merged.splitCount;
  delete merged.splitIndex;
  delete merged._splitOrigin;
  recalcSingleBulkRow(merged);

  state.bulkRows.splice(firstIdx, groupRows.length, merged);
  refreshBulkSharedSplits();
  $("bk-split-popover").classList.add("hidden");
  renderBulkStagingTable();
  toast(`Merged ${merged.orderId || "lot"} back into 1 row`, "success");
}

function recalcSingleBulkRow(r) {
  const hkd = Number(r.unitPriceHKD) || 0;
  const jpy = Number(r.foreignPrice) || 0;
  r.fxRate = hkd > 0 && jpy > 0 ? round5(hkd / jpy) : 0;
  r.totalCost = round2(
    hkd + (Number(r.serviceFee) || 0) + (Number(r.tax) || 0) + (Number(r.localShipping) || 0) + (Number(r.intlShipping) || 0) - Math.abs(Number(r.discount) || 0)
  );
}

function renderBulkStagingTable() {
  const tbody = $("bk-tbody");
  if (!state.bulkRows.length) {
    tbody.innerHTML = `<tr><td colspan="17" style="text-align:center; padding:24px; color:var(--ink-muted);">Paste a Funbid table (Ctrl+V above) or upload a screenshot/PDF to load 10–20 watches at once.</td></tr>`;
    updateBulkTotalsBar();
    return;
  }

  const defaultDate = $("bk-date").value || todayISO();
  tbody.innerHTML = state.bulkRows
    .map((r, idx) => {
      recalcSingleBulkRow(r);
      const isLotSplit = Boolean(r.splitGroupId && r.splitCount > 1);
      const isSharedOrder = Boolean(r.sharedOrderId);
      const photos = getWatchPhotos(r);
      const trClasses = [];
      if (isLotSplit) trClasses.push("bk-row-lot");
      else if (isSharedOrder) trClasses.push("bk-row-shared");

      return `
        <tr data-bk-idx="${idx}" class="${trClasses.join(" ")}">
          <td class="mono" style="text-align:center;">
            <div>${idx + 1}</div>
            ${isLotSplit ? `<span class="bk-group-pill lot">${r.splitIndex}/${r.splitCount}</span>` : ""}
          </td>
          <td>
            ${
              photos[0]
                ? `<div class="thumb-wrap"><img src="${escHtml(photos[0])}" style="width:36px; height:36px; object-fit:contain; border-radius:4px; background:#fff;" />${photos.length > 1 ? `<span class="thumb-count-badge" style="font-size:8.5px; padding:0 3px;">${photos.length}</span>` : ""}</div>`
                : "—"
            }
          </td>
          <td><input type="text" data-bk-field="model" value="${escHtml(r.model)}" placeholder="Optional (blank)" title="${escHtml(r.listingTitle || "Leave blank to fill later in Watch List")}" list="datalist-models" /></td>
          <td>
            <div class="bk-id-cell">
              <input type="text" data-bk-field="orderId" value="${escHtml(r.orderId)}" placeholder="q12455..." />
              ${r.proxyUrl ? `<a class="bk-link-badge" href="${escHtml(r.proxyUrl)}" target="_blank" rel="noopener" title="${escHtml(r.proxyUrl)}">🔗</a>` : ""}
            </div>
            ${isSharedOrder ? `<span class="bk-group-pill shared" title="Funbid combined order ${escHtml(r.sharedOrderId)} (${r.sharedOrderApplied ? "Local & Fee split equally · Disc proportional by Paid HK$" : "Raw unsplit values"})">${escHtml(r.sharedOrderId)} · ${r.sharedOrderIndex}/${r.sharedOrderSize}</span>` : ""}
          </td>
          <td><input type="date" class="bk-date-input" data-bk-field="purchaseDate" value="${escHtml(r.purchaseDate || defaultDate)}" title="Actual purchase date (auto-filled from 結束時間 when fetched)" /></td>
          <td><input type="number" step="0.001" class="num" data-bk-field="weightKg" value="${r.weightKg || ""}" /></td>
          <td><input type="number" step="1" class="num" data-bk-field="foreignPrice" value="${r.foreignPrice || ""}" /></td>
          <td><input type="number" step="0.01" class="num" data-bk-field="unitPriceHKD" value="${r.unitPriceHKD || ""}" /></td>
          <td class="col-num mono bk-fx-cell" style="font-size:11.5px; color:var(--ink-secondary);">${r.fxRate ? r.fxRate.toFixed(5) : "—"}</td>
          <td><input type="number" step="0.01" class="num" data-bk-field="serviceFee" value="${r.serviceFee || ""}" /></td>
          <td><input type="number" step="0.01" class="num" data-bk-field="tax" value="${r.tax || ""}" /></td>
          <td><input type="number" step="0.01" class="num" data-bk-field="localShipping" value="${r.localShipping || ""}" /></td>
          <td><input type="number" step="0.01" class="num" data-bk-field="intlShipping" value="${r.intlShipping || ""}" /></td>
          <td><input type="number" step="0.01" class="num" data-bk-field="discount" value="${r.discount || ""}" /></td>
          <td class="col-num mono bk-total-cell" style="font-weight:700;">${formatHKD(r.totalCost)}</td>
          <td><input type="text" data-bk-field="labelNotes" value="${escHtml(r.labelNotes)}" placeholder="Notes / defects" /></td>
          <td>
            <div class="bk-row-actions">
              <button type="button" class="btn btn-ghost btn-xs bk-split-btn ${isLotSplit ? "is-split" : ""}" data-bk-split="${idx}" title="${isLotSplit ? `Split (${r.splitIndex}/${r.splitCount}) — click to adjust or merge` : "Split multi-watch lot into N rows"}">÷</button>
              <button type="button" class="btn btn-ghost btn-xs" data-bk-del="${idx}" title="Remove row">✕</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  updateBulkTotalsBar();
}

async function handleBulkFetchAll(mode = "all") {
  const isMetaOnly = mode === "meta";
  if (!state.bulkRows.length) return toast("Paste or add rows first.", "error");
  const fetcherUrl = (state.settings.listingFetcherUrl || "").trim();
  if (!fetcherUrl) {
    toast("Set up your free Option 6B Apps Script URL in Import & Settings → Section 6 (or use the Option 6A Bookmarklet).", "info");
    return;
  }

  const btnMeta = $("btn-bk-fetch-meta");
  const btnAll = $("btn-bk-fetch-all");
  const statusEl = $("bk-status-msg");
  if (btnMeta) btnMeta.disabled = true;
  if (btnAll) btnAll.disabled = true;

  // Deduplicate by orderId / auctionId so split lots only fetch once
  const uniqueRows = [];
  const cache = new Map();
  for (const r of state.bulkRows) {
    const key = String(r.orderId || r.proxyUrl || "").trim().toLowerCase();
    if (!key) continue;
    if (!cache.has(key)) {
      cache.set(key, null);
      uniqueRows.push({ key, orderId: r.orderId, proxyUrl: r.proxyUrl });
    }
  }

  let done = 0;
  let okCount = 0;
  let modelCount = 0;
  let photoTotal = 0;

  try {
    const CONCURRENCY = 3;
    for (let i = 0; i < uniqueRows.length; i += CONCURRENCY) {
      const slice = uniqueRows.slice(i, i + CONCURRENCY);
      await Promise.all(
        slice.map(async (entry) => {
          try {
            const info = await fetchListingDetails(entry.orderId, entry.proxyUrl, fetcherUrl);
            cache.set(entry.key, info);
            okCount += 1;
            if (!isMetaOnly) photoTotal += info.photos.length;
          } catch (err) {
            console.warn("Fetch failed for", entry.orderId, err);
          } finally {
            done += 1;
            statusEl.textContent = isMetaOnly
              ? `Fetching Date & Model ${done}/${uniqueRows.length}... (${okCount} OK)`
              : `Fetching listings ${done}/${uniqueRows.length}... (${okCount} OK · ${photoTotal} photos)`;
          }
        })
      );
    }

    state.bulkRows.forEach((r) => {
      const key = String(r.orderId || r.proxyUrl || "").trim().toLowerCase();
      const info = cache.get(key);
      if (!info) return;
      if (info.purchaseDate) r.purchaseDate = info.purchaseDate;
      if (info.title) r.listingTitle = info.title;
      const isLotSplit = Boolean(r.splitGroupId && r.splitCount > 1);
      if (isPlaceholderModel(r.model, r.orderId)) {
        const lotModels = Array.isArray(info.models) ? info.models : [];
        const pickedModel = isLotSplit
          ? lotModels[(r.splitIndex || 1) - 1] || ""
          : info.model || lotModels[0] || "";
        if (pickedModel) {
          r.model = pickedModel;
          modelCount += 1;
        }
      }
      if (!isMetaOnly && info.photos.length) {
        r.photos = info.photos;
        r.photoUrl = info.photos[0];
      }
    });

    renderBulkStagingTable();
    const summary = isMetaOnly
      ? `Fetched Date & Model for ${okCount}/${uniqueRows.length} listings (${modelCount} model(s) filled · 0 photos fetched).`
      : `Fetched ${okCount}/${uniqueRows.length} listings (${modelCount} model(s) filled · ${photoTotal} seller photos found)!`;
    statusEl.textContent = summary;
    toast(summary, okCount > 0 ? "success" : "error");
  } finally {
    if (btnMeta) btnMeta.disabled = false;
    if (btnAll) btnAll.disabled = false;
  }
}

function applyClipToBulkRows(clip) {
  if (!clip || !clip.isClip) return false;
  const oid = (clip.orderId || "").trim().toLowerCase();
  const matched = oid
    ? state.bulkRows.filter((r) => String(r.orderId || "").trim().toLowerCase() === oid)
    : [];

  if (matched.length) {
    matched.forEach((r) => {
      if (clip.purchaseDate) r.purchaseDate = clip.purchaseDate;
      if (clip.title) r.listingTitle = clip.title;
      if (isPlaceholderModel(r.model, r.orderId) && clip.model && !(r.splitGroupId && r.splitCount > 1)) r.model = clip.model;
      if (clip.photos.length) {
        r.photos = clip.photos;
        r.photoUrl = clip.photos[0];
      }
    });
    renderBulkStagingTable();
    $("bk-status-msg").textContent = `Updated ${matched.length} staged row(s) for ${clip.orderId}: ${clip.photos.length} photo(s)${clip.purchaseDate ? ` · ${clip.purchaseDate}` : ""}!`;
    toast(`Applied ${clip.photos.length} photo(s) to ${clip.orderId}!`, "success");
    return true;
  }

  state.bulkRows.push({
    photoUrl: clip.photos[0] || "",
    photos: clip.photos,
    orderId: clip.orderId || "",
    model: clip.model || "",
    listingTitle: clip.title || "",
    purchaseDate: clip.purchaseDate || ($("bk-date").value || todayISO()),
    weightKg: 0,
    foreignCurrency: "JPY",
    foreignPrice: 0,
    unitPriceHKD: 0,
    fxRate: 0,
    serviceFee: 0,
    serviceFeeCurrency: "HKD",
    tax: 0,
    localShipping: 0,
    intlShipping: 0,
    discount: 0,
    totalCost: 0,
    proxyUrl: clip.orderId ? `https://page.auctions.yahoo.co.jp/jp/auction/${clip.orderId}` : "",
    itemGrade: "Pre-Owned",
    conditions: ["Watch Only", "Used Condition"],
    labelNotes: ""
  });
  renderBulkStagingTable();
  toast(`Added ${clip.orderId || "listing"} with ${clip.photos.length} photo(s)!`, "success");
  return true;
}

async function handleBulkCommit() {
  if (!state.bulkRows.length) return toast("Add or extract at least 1 watch first.", "error");
  const batchId = $("bk-batch").value.trim().replace(/^#/, "");
  if (!batchId) return toast("Please enter a Target Batch ID #.", "error");

  const proxyService = $("bk-proxy").value || "Funbid (Yahoo)";
  const fallbackDate = $("bk-date").value || todayISO();
  const lifecycleStatus = $("bk-status").value || "In Transit";
  const maxSort = Math.max(0, ...state.watches.map((w) => Number(w.sortOrder) || 0));
  const shouldSyncCloud = Boolean($("bk-auto-cloudinary")?.checked) && isCloudinaryConfigured(state.settings);

  const commitBtn = $("btn-bk-commit");
  commitBtn.disabled = true;
  const origBtnText = commitBtn.textContent;

  try {
    const urlCache = new Map();
    let syncedPhotos = 0;
    let failedPhotos = 0;
    const syncedRows = [];

    for (let idx = 0; idx < state.bulkRows.length; idx++) {
      const r = state.bulkRows[idx];
      let photos = getWatchPhotos(r);
      let photoBytes = {};

      if (shouldSyncCloud && photos.some((u) => isExternalPhotoUrl(u))) {
        commitBtn.textContent = `Syncing photos ${idx + 1}/${state.bulkRows.length}...`;
        $("bk-status-msg").textContent = `Syncing photos to Cloudinary (${idx + 1}/${state.bulkRows.length})...`;
        const syncRes = await syncPhotosListToCloudinary(photos, state.settings, { includeGithub: false, urlCache });
        photos = syncRes.photos;
        photoBytes = syncRes.bytesByUrl;
        syncedPhotos += syncRes.syncedCount;
        failedPhotos += syncRes.failedCount;
      }
      syncedRows.push({ r, photos, photoBytes });
    }

    commitBtn.textContent = "Saving watches...";
    const watchChanges = syncedRows.map(({ r, photos, photoBytes }, idx) => {
      recalcSingleBulkRow(r);
      const id = `w_${Date.now()}_${idx}`;
      const isLot = Boolean(r.splitGroupId && r.splitCount > 1);
      const isShared = Boolean(r.sharedOrderId && r.sharedOrderSize > 1);
      const orderGroupId = isLot ? r.splitGroupId : isShared ? `ord_${batchId}_${r.sharedOrderId}` : "";
      const orderGroupType = isLot ? "lot" : isShared ? "order" : "";
      const orderGroupLabel = isLot
        ? r.orderId || r.funbidOrderNo || "Multi-watch lot"
        : isShared
          ? r.sharedOrderId
          : "";
      const orderGroupSize = isLot ? Number(r.splitCount) : isShared ? Number(r.sharedOrderSize) : 0;
      const orderGroupIndex = isLot ? Number(r.splitIndex) : isShared ? Number(r.sharedOrderIndex) : 0;
      const cleanNotes = (r.labelNotes || "").trim();

      const docObj = {
        id,
        sortOrder: maxSort + idx + 1,
        batchId,
        photoUrl: photos[0] || "",
        photos,
        photoBytes,
        model: (r.model || "").trim(), // Leave strictly empty when blank (never fall back to auction ID!)
        listingTitle: r.listingTitle || "",
        orderId: r.orderId || "",
        funbidOrderNo: r.funbidOrderNo || "",
        orderGroupId,
        orderGroupType,
        orderGroupLabel,
        orderGroupSize,
        orderGroupIndex,
        itemGrade: r.itemGrade || "Pre-Owned",
        conditions: Array.isArray(r.conditions) ? r.conditions : ["Watch Only", "Used Condition"],
        location: "",
        modNote: "",
        customColor: "",
        labelNotes: cleanNotes,
        cellNote: [r.orderId, cleanNotes].filter(Boolean).join("\n"),
        purchaseDate: r.purchaseDate || fallbackDate,
        proxyService,
        proxyUrl: r.proxyUrl || "",
        weightGrams: r.weightKg ? `${Math.round(r.weightKg * 1000)}g` : "",
        fxRate: r.fxRate,
        foreignCurrency: "JPY",
        foreignPrice: Number(r.foreignPrice) || 0,
        qty: 1,
        unitPriceHKD: Number(r.unitPriceHKD) || 0,
        serviceFee: Number(r.serviceFee) || 0,
        serviceFeeCurrency: "HKD",
        tax: Number(r.tax) || 0,
        taxCurrency: "HKD",
        localShipping: Number(r.localShipping) || 0,
        localShippingCurrency: "HKD",
        intlShipping: Number(r.intlShipping) || 0,
        discount: Math.abs(Number(r.discount) || 0),
        discountCurrency: "HKD",
        totalCost: r.totalCost,
        useManualTotal: false,
        lifecycleStatus,
        salesPrice: 0,
        netProfit: null,
        soldDate: "",
        salesChannel: ""
      };
      return { id, before: null, after: docObj };
    });

    await commitTrackedChange({
      actionType: "Bulk Import",
      summary: `Bulk imported ${watchChanges.length} watch(es) to Batch #${batchId}`,
      watchChanges,
      customDiffs: [
        { field: "batchId", label: "Batch", before: "—", after: `#${batchId} (${watchChanges.length} watches)` },
        ...(syncedPhotos ? [{ field: "photos", label: "Cloudinary Sync", before: "External", after: `${syncedPhotos} uploaded` }] : [])
      ]
    });

    state.bulkRows = [];
    $("bk-split-popover").classList.add("hidden");
    closeModal("bulk-modal", true);
    const syncNote = syncedPhotos ? ` · ${syncedPhotos} photo(s) synced to Cloudinary` : "";
    const failNote = failedPhotos ? ` (${failedPhotos} photo fallback)` : "";
    toast(`Added ${watchChanges.length} watches to Batch #${batchId}${syncNote}${failNote}!`, "success");
  } catch (err) {
    toast(`Bulk save failed: ${err.message}`, "error");
  } finally {
    commitBtn.disabled = false;
    commitBtn.textContent = origBtnText;
  }
}

// ==================== MULTI-SELECT BULK EDIT, PHOTO SYNC & CLEANUP ====================
function openBulkEditModal() {
  const ids = [...state.selectedWatchIds];
  if (!ids.length) return toast("Select at least 1 watch first.", "info");
  $("bulk-edit-form").reset();
  state.beSelectedConditions.clear();
  state.beSelectedColor = "";
  document.querySelectorAll("#be-cond-picker [data-cond-tag]").forEach((b) => b.classList.remove("selected"));
  document.querySelectorAll("#be-color-picker [data-color-hex]").forEach((b) => b.classList.remove("selected"));
  $("be-summary").textContent = `Editing ${ids.length} selected watch${ids.length === 1 ? "" : "es"}. Check only the fields you want to update:`;
  openModal("bulk-edit-modal");
}

async function handleApplyBulkEdit(e) {
  e.preventDefault();
  const targets = state.watches.filter((w) => state.selectedWatchIds.has(w.id));
  if (!targets.length) return;

  const chkStatus = $("be-chk-status").checked;
  const chkBatch = $("be-chk-batch").checked;
  const chkDate = $("be-chk-date").checked;
  const chkProxy = $("be-chk-proxy").checked;
  const chkLoc = $("be-chk-location").checked;
  const chkGrade = $("be-chk-grade").checked;
  const chkConds = $("be-chk-conds").checked;
  const chkColor = $("be-chk-color").checked;
  const chkIntl = $("be-chk-intl").checked;
  const chkSales = $("be-chk-sales").checked;

  if (![chkStatus, chkBatch, chkDate, chkProxy, chkLoc, chkGrade, chkConds, chkColor, chkIntl, chkSales].some(Boolean)) {
    return toast("Check at least one field to update.", "error");
  }

  let intlShares = null;
  if (chkIntl) {
    const totalIntl = parseFloat($("be-intl-total").value) || 0;
    const mode = $("be-intl-mode").value;
    const weights = targets.map((w) => {
      const m = String(w.weightGrams || "").match(/([0-9.]+)/);
      return m ? parseFloat(m[1]) || 0 : 0;
    });
    intlShares =
      mode === "weight" && weights.some((v) => v > 0)
        ? splitProportionalExact(totalIntl, weights, 2)
        : splitEqualExact(totalIntl, targets.length, 2);
  }

  const changedLabels = [];
  if (chkStatus) changedLabels.push(`Status → ${$("be-status").value}`);
  if (chkBatch) changedLabels.push(`Batch → #${$("be-batch").value.trim().replace(/^#/, "")}`);
  if (chkDate) changedLabels.push(`Date → ${$("be-date").value}`);
  if (chkProxy) changedLabels.push(`Proxy → ${$("be-proxy").value}`);
  if (chkLoc) changedLabels.push(`Location → ${$("be-location").value.trim() || "(cleared)"}`);
  if (chkGrade) changedLabels.push(`Grade → ${$("be-grade").value}`);
  if (chkConds) changedLabels.push(`Conditions (${$("be-cond-mode").value})`);
  if (chkColor) changedLabels.push("Colorway / Mod");
  if (chkIntl) changedLabels.push(`Intl Split ($${(parseFloat($("be-intl-total").value) || 0).toFixed(2)})`);
  if (chkSales) changedLabels.push("Sold Date / Channel");

  const watchChanges = targets.map((w, idx) => {
    const before = cloneDoc(w);
    const after = cloneDoc(w);

    if (chkStatus) after.lifecycleStatus = $("be-status").value;
    if (chkBatch) after.batchId = $("be-batch").value.trim().replace(/^#/, "");
    if (chkDate) after.purchaseDate = $("be-date").value;
    if (chkProxy) after.proxyService = $("be-proxy").value;
    if (chkLoc) after.location = $("be-location").value.trim();
    if (chkGrade) after.itemGrade = $("be-grade").value;

    if (chkConds) {
      const mode = $("be-cond-mode").value;
      const picked = [...state.beSelectedConditions];
      const cur = new Set(Array.isArray(after.conditions) ? after.conditions : []);
      if (mode === "add") picked.forEach((t) => cur.add(t));
      else if (mode === "remove") picked.forEach((t) => cur.delete(t));
      else {
        cur.clear();
        picked.forEach((t) => cur.add(t));
      }
      after.conditions = [...cur];
    }

    if (chkColor) {
      after.customColor = state.beSelectedColor;
      const mod = $("be-mod-note").value.trim();
      if (mod) after.modNote = mod;
    }

    if (chkIntl && intlShares) {
      after.intlShipping = intlShares[idx] || 0;
      after.useManualTotal = false;
      const calc = computeWatchCosts(after);
      after.totalCost = calc.totalCost;
      after.netProfit = calc.netProfit;
    }

    if (chkSales) {
      const sd = $("be-sold-date").value;
      const sc = $("be-sales-channel").value;
      if (sd) after.soldDate = sd;
      if (sc) after.salesChannel = sc;
    }

    return { id: w.id, before, after };
  });

  try {
    await commitTrackedChange({
      actionType: chkStatus && changedLabels.length === 1 ? "Status Change" : "Bulk Edit",
      summary: `Bulk edited ${watchChanges.length} watch(es): ${changedLabels.join(", ")}`,
      watchChanges,
      customDiffs: changedLabels.map((txt) => ({ field: "_bulk", label: "Change", before: `${watchChanges.length} watches`, after: txt }))
    });
    closeModal("bulk-edit-modal", true);
    toast(`Updated ${watchChanges.length} watches!`, "success");
  } catch (err) {
    toast(`Bulk edit failed: ${err.message}`, "error");
  }
}

function setBulkJobProgress(msg = "") {
  const pill = $("bulk-action-progress");
  if (!pill) return;
  if (msg) {
    pill.textContent = msg;
    pill.classList.remove("hidden");
  } else {
    pill.textContent = "";
    pill.classList.add("hidden");
  }
}

async function handleSyncPhotosToCloudinary(targetWatches, includeGithub = false, statusEl = null, opts = {}) {
  if (state.bulkJobRunning) {
    return toast("Another photo or fetch job is already running — please wait.", "info");
  }
  if (!isCloudinaryConfigured(state.settings)) {
    return toast("Configure Cloudinary in Import & Settings first.", "error");
  }

  const eligible = targetWatches.filter((w) => {
    const photos = getWatchPhotos(w);
    return photos.some((u) => isExternalPhotoUrl(u) || (includeGithub && isGithubPhotoUrl(u)));
  });

  if (!eligible.length) {
    const fetchable = targetWatches.filter((w) => {
      const aid = extractAuctionIdFromInput(w.orderId, w.proxyUrl);
      return Boolean((aid || w.proxyUrl) && getWatchPhotos(w).length <= 1);
    });
    const fetcherUrl = (state.settings.listingFetcherUrl || "").trim();
    if (fetcherUrl && fetchable.length) {
      const goFetch = confirm(
        `Existing thumbnails on these ${targetWatches.length} watch(es) are already hosted on Cloudinary.\n\nWould you like to run "Fetch Details" on ${fetchable.length} watch(es) to grab all seller gallery photos (1..N), Purchase Date & Model No. instead?`
      );
      if (goFetch) {
        return handleFetchDetailsForWatches(fetchable, statusEl, opts);
      }
    }
    const msg = includeGithub
      ? "No external or GitHub photos left to sync."
      : "Existing thumbnails are already on Cloudinary — use Fetch Details or the Option 6A Bookmarklet to pull all seller gallery photos.";
    if (statusEl) statusEl.textContent = msg;
    return toast(msg, "info");
  }

  if (includeGithub && eligible.length > 50 && !confirm(`Migrate ${eligible.length} watches (including GitHub WebP photos) to Cloudinary?`)) {
    return;
  }

  const btn = opts.triggerBtn || null;
  const origLabel = btn ? btn.textContent : "";
  state.bulkJobRunning = true;
  if (btn) {
    btn.disabled = true;
    btn.textContent = "⏳ Syncing...";
  }
  toast(`Syncing photos for ${eligible.length} watch(es) to Cloudinary...`, "info");

  const urlCache = new Map();
  const inFlightUpload = new Map();
  const watchChanges = [];
  let totalSynced = 0;
  let totalFailed = 0;
  let done = 0;
  let cursor = 0;
  const workers = Math.min(3, eligible.length);

  try {
    const runWorker = async () => {
      while (cursor < eligible.length) {
        const idx = cursor++;
        const w = eligible[idx];
        const progressMsg = `⏳ Syncing ${done}/${eligible.length} (${w.model || w.orderId || w.id})...`;
        if (statusEl) statusEl.textContent = progressMsg;
        else setBulkJobProgress(progressMsg);

        const photos = getWatchPhotos(w);
        const res = await syncPhotosListToCloudinary(photos, state.settings, { includeGithub, urlCache, inFlight: inFlightUpload, concurrency: 3 });
        totalSynced += res.syncedCount;
        totalFailed += res.failedCount;
        if (res.syncedCount > 0) {
          const before = cloneDoc(w);
          const after = {
            ...cloneDoc(w),
            photoUrl: res.photoUrl,
            photos: res.photos,
            photoBytes: { ...(w.photoBytes || {}), ...res.bytesByUrl }
          };
          watchChanges.push({ id: w.id, before, after });
        }
        done += 1;
        const stepMsg = `⏳ Syncing ${done}/${eligible.length} (${totalSynced} uploaded)`;
        if (statusEl) statusEl.textContent = stepMsg;
        else setBulkJobProgress(stepMsg);
      }
    };

    await Promise.all(Array.from({ length: workers }, () => runWorker()));

    if (watchChanges.length) {
      await commitTrackedChange({
        actionType: "Photo Sync",
        summary: `Synced ${totalSynced} photo(s) across ${watchChanges.length} watch(es) to Cloudinary`,
        watchChanges,
        customDiffs: [
          { field: "photos", label: "Cloudinary", before: includeGithub ? "External/GitHub" : "External", after: `${totalSynced} uploaded${totalFailed ? ` (${totalFailed} failed)` : ""}` }
        ]
      });
    }

    const doneMsg = `Done: ${totalSynced} photo(s) synced across ${watchChanges.length} watch(es)${totalFailed ? ` · ${totalFailed} failed` : ""}.`;
    if (statusEl) statusEl.textContent = doneMsg;
    renderCloudinaryUsageUI();
    toast(doneMsg, totalSynced > 0 ? "success" : "info");
  } catch (err) {
    const errMsg = `Sync failed: ${err.message}`;
    if (statusEl) statusEl.textContent = errMsg;
    toast(errMsg, "error");
  } finally {
    state.bulkJobRunning = false;
    setBulkJobProgress("");
    if (btn) {
      btn.disabled = false;
      btn.textContent = origLabel;
    }
  }
}

async function handleFetchDetailsForWatches(targetWatches, statusEl = null, opts = {}) {
  if (state.bulkJobRunning) {
    return toast("Another photo or fetch job is already running — please wait.", "info");
  }
  const fetcherUrl = (state.settings.listingFetcherUrl || "").trim();
  if (!fetcherUrl) {
    const msg = "Set up your Option 6B Apps Script URL in Import & Settings → Section 6 (or use Option 6A Bookmarklet).";
    if (statusEl) statusEl.textContent = msg;
    return toast(msg, "info");
  }
  if (!targetWatches.length) return;

  const mode = opts.mode || "all";
  const isMetaOnly = mode === "meta";
  const forcePhotos = Boolean(opts.forcePhotos);

  const btn = opts.triggerBtn || null;
  const origLabel = btn ? btn.textContent : "";
  state.bulkJobRunning = true;
  if (btn) {
    btn.disabled = true;
    btn.textContent = isMetaOnly ? "⏳ Fetching Date/Model..." : "⏳ Fetching...";
  }
  toast(
    isMetaOnly
      ? `Fetching Date & Model for ${targetWatches.length} watch(es) (0 photo uploads)...`
      : `Fetching Date, Model & photos for ${targetWatches.length} watch(es)...`,
    "info"
  );

  const shouldCloudSync = !isMetaOnly && isCloudinaryConfigured(state.settings);
  const urlCache = new Map();
  const inFlightUpload = new Map();
  const detailCache = new Map();
  const inFlightFetch = new Map();
  const watchChanges = [];
  let fetchedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let modelFilledCount = 0;
  let photosFound = 0;
  let photosUploaded = 0;
  let photosSkippedCloud = 0;
  let done = 0;
  let cursor = 0;
  const workers = Math.min(3, targetWatches.length);

  try {
    const runWorker = async () => {
      while (cursor < targetWatches.length) {
        const idx = cursor++;
        const w = targetWatches[idx];
        const rawModel = String(w.model || "").trim();
        const resolvedId =
          extractAuctionIdFromInput(w.orderId, w.proxyUrl) ||
          (/^[a-z]\d{8,12}$/i.test(rawModel) ? rawModel : "");
        const key = String(resolvedId || w.proxyUrl || "").trim().toLowerCase();
        if (!key) {
          skippedCount += 1;
          done += 1;
          continue;
        }

        const startMsg = isMetaOnly
          ? `⏳ Fetching Date/Model ${done + 1}/${targetWatches.length} (${resolvedId || w.model || "listing"})...`
          : `⏳ Fetching ${done + 1}/${targetWatches.length} (${resolvedId || w.model || "listing"})...`;
        if (statusEl) statusEl.textContent = startMsg;
        else setBulkJobProgress(startMsg);

        let info = detailCache.get(key);
        if (info === undefined) {
          try {
            let p = inFlightFetch.get(key);
            const isOwner = !p;
            if (!p) {
              p = fetchListingDetails(resolvedId, w.proxyUrl, fetcherUrl);
              inFlightFetch.set(key, p);
            }
            info = await p;
            if (isOwner) {
              detailCache.set(key, info);
              fetchedCount += 1;
            }
          } catch (err) {
            console.warn("Fetch failed for", resolvedId || w.orderId, err);
            detailCache.set(key, null);
            failedCount += 1;
            info = null;
          } finally {
            inFlightFetch.delete(key);
          }
        }

        const before = cloneDoc(w);
        const after = cloneDoc(w);
        let changed = false;

        if (info) {
          if (info.purchaseDate && info.purchaseDate !== after.purchaseDate) {
            after.purchaseDate = info.purchaseDate;
            changed = true;
          }
          if (info.title && info.title !== after.listingTitle) {
            after.listingTitle = info.title;
            changed = true;
          }
        }

        if (isPlaceholderModel(after.model, after.orderId)) {
          const liveModels = Array.isArray(info?.models) && info.models.length ? info.models : [];
          const fallbackModels = extractModelsFromTitle(info?.title || after.listingTitle || "");
          const lotModels = liveModels.length ? liveModels : fallbackModels;
          const isMultiLot = after.orderGroupType === "lot" && Number(after.orderGroupSize || 0) > 1;
          const pickedModel = isMultiLot
            ? lotModels[(after.orderGroupIndex || 1) - 1] || ""
            : (info?.model && !isPlaceholderModel(info.model, after.orderId) ? info.model : "") || lotModels[0] || "";
          if (pickedModel && pickedModel !== after.model) {
            after.model = pickedModel;
            modelFilledCount += 1;
            changed = true;
          }
        }

        if (info && !isMetaOnly && info.photos.length) {
          photosFound += info.photos.length;
          const existingPhotos = getWatchPhotos(after);
          const alreadyAllCloud =
            existingPhotos.length > 0 &&
            existingPhotos.every((u) => /res\.cloudinary\.com/i.test(u)) &&
            (existingPhotos.length > 1 || existingPhotos.length >= info.photos.length);

          if (!forcePhotos && alreadyAllCloud) {
            photosSkippedCloud += 1;
          } else {
            let nextPhotos = info.photos;
            let nextBytes = { ...(after.photoBytes || {}) };
            if (shouldCloudSync) {
              const sRes = await syncPhotosListToCloudinary(info.photos, state.settings, {
                includeGithub: false,
                urlCache,
                inFlight: inFlightUpload,
                concurrency: 3
              });
              nextPhotos = sRes.photos;
              nextBytes = { ...nextBytes, ...sRes.bytesByUrl };
              photosUploaded += sRes.syncedCount;
            }
            after.photos = nextPhotos;
            after.photoUrl = nextPhotos[0] || after.photoUrl;
            after.photoBytes = nextBytes;
            changed = true;
          }
        }

        if (changed) watchChanges.push({ id: w.id, before, after });

        done += 1;
        const stepMsg = isMetaOnly
          ? `⏳ Date/Model ${done}/${targetWatches.length} · ${modelFilledCount} model(s)`
          : `⏳ Fetching ${done}/${targetWatches.length} · ${photosFound} photos (${photosUploaded} synced)`;
        if (statusEl) statusEl.textContent = stepMsg;
        else setBulkJobProgress(stepMsg);
      }
    };

    await Promise.all(Array.from({ length: workers }, () => runWorker()));

    if (watchChanges.length) {
      await commitTrackedChange({
        actionType: isMetaOnly ? "Fetch Date & Model" : "Photo Sync",
        summary: isMetaOnly
          ? `Fetched Date & Model for ${watchChanges.length} watch(es) (${modelFilledCount} model(s) filled · 0 photo uploads)`
          : `Fetched Date, Model & photos for ${watchChanges.length} watch(es)`,
        watchChanges,
        customDiffs: isMetaOnly
          ? [{ field: "model", label: "Date & Model", before: `${fetchedCount} listings`, after: `${modelFilledCount} model(s) · 0 photo uploads` }]
          : [{ field: "photos", label: "Fetched", before: `${fetchedCount} listings`, after: `${photosFound} seller photos (${photosUploaded} synced)` }]
      });
    }

    const parts = isMetaOnly
      ? [
          `Fetched Date & Model for ${fetchedCount}/${targetWatches.length} listing(s)`,
          `Updated ${watchChanges.length} watch(es) (${modelFilledCount} model(s) filled · 0 photo uploads)`
        ]
      : [
          `Fetched ${fetchedCount}/${targetWatches.length} listing(s)`,
          `Updated ${watchChanges.length} watch(es) (${modelFilledCount} model(s) · ${photosFound} photos)`
        ];
    if (!isMetaOnly && photosSkippedCloud) parts.push(`${photosSkippedCloud} already on Cloudinary (skipped)`);
    if (failedCount) parts.push(`${failedCount} failed`);
    if (skippedCount) parts.push(`${skippedCount} skipped (no ID/link)`);
    const msg = `${parts.join(" · ")}.`;
    if (statusEl) statusEl.textContent = msg;
    toast(msg, watchChanges.length ? "success" : failedCount ? "error" : "info");
  } catch (err) {
    const errMsg = `Fetch error: ${err.message}`;
    if (statusEl) statusEl.textContent = errMsg;
    toast(errMsg, "error");
  } finally {
    state.bulkJobRunning = false;
    setBulkJobProgress("");
    if (btn) {
      btn.disabled = false;
      btn.textContent = origLabel;
    }
  }
}

async function handleCleanDuplicateModels() {
  const yahooIdRe = /^[a-z]\d{8,12}$/i;
  const targets = state.watches.filter((w) => {
    const m = String(w.model || "").trim();
    const o = String(w.orderId || "").trim();
    return Boolean((m && o && m.toLowerCase() === o.toLowerCase()) || (m && yahooIdRe.test(m)));
  });

  if (!targets.length) return toast("No watches have a duplicated or raw Yahoo auction ID as their model name!", "info");
  if (!confirm(`Clear duplicated / raw auction ID from Model No. (preserving it in Order ID) on ${targets.length} watch(es)?\n\nYou can undo this anytime with Ctrl+Z.`)) return;

  const watchChanges = targets.map((w) => {
    const before = cloneDoc(w);
    const after = cloneDoc(w);
    const rawModel = String(after.model || "").trim();
    if (!String(after.orderId || "").trim() && yahooIdRe.test(rawModel)) {
      after.orderId = rawModel;
    }
    after.model = "";
    const oid = String(after.orderId || "").trim().toLowerCase();
    if (oid && String(after.labelNotes || "").trim().toLowerCase() === oid) after.labelNotes = "";
    if (oid && String(after.cellNote || "").trim().toLowerCase() === oid) after.cellNote = "";
    return { id: w.id, before, after };
  });

  await commitTrackedChange({
    actionType: "Cleanup",
    summary: `Cleared duplicated/raw auction IDs from ${watchChanges.length} blank-model watch(es)`,
    watchChanges
  });
  toast(`Cleaned ${watchChanges.length} watch(es) — blank models now show "+ Enter Model No.".`, "success");
}

// ==================== BAND & BEZEL VIEW ====================
function renderPartsView() {
  const q = state.partFilters.search.trim().toLowerCase();
  const list = state.parts
    .filter((p) => {
      if (state.partFilters.status && p.status !== state.partFilters.status) return false;
      if (state.partFilters.proxy && p.proxyService !== state.partFilters.proxy) return false;
      if (q) {
        const hay = [p.name, p.batchId, p.proxyService, p.linkedWatchModel, p.notes].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => (b.sortOrder || 0) - (a.sortOrder || 0));

  const totalCost = list.reduce((s, p) => s + (Number(p.totalCost) || 0), 0);
  const sold = list.filter((p) => p.status === "Sold");
  const salesRev = sold.reduce((s, p) => s + (Number(p.salesPrice) || 0), 0);
  const netProfit = sold.reduce((s, p) => s + (Number(p.netProfit) || (Number(p.salesPrice) || 0) - (Number(p.totalCost) || 0)), 0);

  $("parts-kpis").innerHTML = `
    <div class="kpi-card"><div class="kpi-icon blue">🧩</div><div class="kpi-content"><div class="kpi-label">Parts Listed</div><div class="kpi-value">${list.length}</div><div class="kpi-sub">${list.filter((p) => p.status === "In Stock").length} in stock · ${sold.length} sold</div></div></div>
    <div class="kpi-card"><div class="kpi-icon amber">💰</div><div class="kpi-content"><div class="kpi-label">Band &amp; Bezel Invested</div><div class="kpi-value">${formatHKD(totalCost)}</div><div class="kpi-sub">Total purchase cost</div></div></div>
    <div class="kpi-card"><div class="kpi-icon teal">🏷</div><div class="kpi-content"><div class="kpi-label">Parts Sales</div><div class="kpi-value">${formatHKD(salesRev)}</div><div class="kpi-sub">${sold.length} items sold</div></div></div>
    <div class="kpi-card"><div class="kpi-icon green">📈</div><div class="kpi-content"><div class="kpi-label">Parts Profit</div><div class="kpi-value ${netProfit >= 0 ? "profit" : ""}">${formatHKD(netProfit)}</div><div class="kpi-sub">Realized profit</div></div></div>
  `;

  if (!list.length) {
    $("parts-tbody").innerHTML = `<tr><td colspan="10"><div class="empty-state" style="border:none;">No Band &amp; Bezel records yet.</div></td></tr>`;
    return;
  }

  $("parts-tbody").innerHTML = list
    .map((p) => {
      const thumb = p.photoUrl ? getPhotoUrl(p.photoUrl, "thumb") : "";
      const full = p.photoUrl ? getPhotoUrl(p.photoUrl, "full") : "";
      const isSold = p.status === "Sold";
      const profitVal = isSold ? (p.netProfit != null ? Number(p.netProfit) : round2((Number(p.salesPrice) || 0) - (Number(p.totalCost) || 0))) : null;
      const sourceHtml = p.proxyUrl
        ? `<a href="${escHtml(p.proxyUrl)}" target="_blank" rel="noopener">${escHtml(p.proxyService || "Link")} ↗</a>`
        : escHtml(p.proxyService || "—");

      return `
        <tr class="${isSold ? "row-sold" : ""}">
          <td><span class="batch-pill">${p.batchId ? "#" + escHtml(p.batchId) : "—"}</span></td>
          <td>${thumb ? `<img class="watch-thumb" src="${escHtml(thumb)}" data-full="${escHtml(full)}" data-caption="${escHtml(p.name)}" alt="${escHtml(p.name)}" loading="lazy" />` : `<div class="watch-thumb-empty">Part</div>`}</td>
          <td><strong>${escHtml(p.name)}</strong></td>
          <td>
            <div class="mono" style="font-size:12px;">${escHtml(formatDateDisplay(p.purchaseDate))}</div>
            <div style="font-size:12px;">${sourceHtml}</div>
          </td>
          <td class="col-num">
            <div>${p.foreignPrice ? escHtml(formatForeign(p.foreignPrice, p.foreignCurrency)) : "—"}</div>
            <div style="font-size:11px; color:var(--ink-muted);">${p.fxRate ? Number(p.fxRate).toFixed(4) : ""}</div>
          </td>
          <td class="col-num">${p.qty || 1}</td>
          <td class="col-num col-total-cost">${formatHKD(p.totalCost)}</td>
          <td>
            <span class="chip chip-${isSold ? "sold" : p.status === "Installed" ? "amber" : "green"}">${escHtml(p.status || "In Stock")}</span>
            ${p.linkedWatchModel ? `<div class="mod-badge">On ${escHtml(p.linkedWatchModel)}</div>` : ""}
          </td>
          <td class="col-num ${isSold ? "col-sales-sold" : ""}">
            ${isSold ? `<div>${formatHKD(p.salesPrice)}</div><div class="${profitVal >= 0 ? "profit-pos" : "profit-neg"}" style="font-size:12px;">${formatHKD(profitVal)}</div>` : "—"}
          </td>
          <td><div class="row-actions"><button class="icon-btn" data-edit-part="${escHtml(p.id)}" title="Edit Part" type="button">✎</button></div></td>
        </tr>
      `;
    })
    .join("");
}

// ==================== PRINT LABELS & ANALYTICS ====================
function renderLabelsView() {
  const byId = new Map(state.watches.map((w) => [w.id, w]));
  const queuedWatches = state.labelQueue.map((id) => byId.get(id)).filter(Boolean);
  $("badge-labels").textContent = queuedWatches.length;

  $("a4-preview-container").innerHTML = renderA4PagesHTML(queuedWatches, {
    showCost: $("label-opt-cost").checked,
    showQr: $("label-opt-qr").checked,
    editable: true
  });
}

function loadBatchIntoLabels(batchId) {
  const items = state.watches
    .filter((w) => String(w.batchId || "").trim() === String(batchId))
    .sort((a, c) => (a.sortOrder || 0) - (c.sortOrder || 0));
  state.labelQueue = items.map((w) => w.id);
  $("label-batch-select").value = batchId;
  renderLabelsView();
  switchTab("labels");
  toast(`Loaded Batch #${batchId} (${items.length} labels).`, "success");
}

function renderAnalyticsView() {
  const wCost = state.watches.reduce((s, w) => s + (Number(w.totalCost) || 0), 0);
  const pCost = state.parts.reduce((s, p) => s + (Number(p.totalCost) || 0), 0);
  const wSold = state.watches.filter((w) => w.lifecycleStatus === "Sold");
  const pSold = state.parts.filter((p) => p.status === "Sold");
  const totalProfit =
    wSold.reduce((s, w) => s + (Number(w.netProfit) || (Number(w.salesPrice) || 0) - (Number(w.totalCost) || 0)), 0) +
    pSold.reduce((s, p) => s + (Number(p.netProfit) || (Number(p.salesPrice) || 0) - (Number(p.totalCost) || 0)), 0);

  $("analytics-kpis").innerHTML = `
    <div class="kpi-card"><div class="kpi-icon amber">💰</div><div class="kpi-content"><div class="kpi-label">Combined Invested</div><div class="kpi-value">${formatHKD(wCost + pCost)}</div><div class="kpi-sub">Watches ${formatHKD(wCost)} + B&amp;B ${formatHKD(pCost)}</div></div></div>
    <div class="kpi-card"><div class="kpi-icon green">📈</div><div class="kpi-content"><div class="kpi-label">Total Realized Profit</div><div class="kpi-value profit">${formatHKD(totalProfit)}</div><div class="kpi-sub">${wSold.length} watches + ${pSold.length} parts sold</div></div></div>
    <div class="kpi-card"><div class="kpi-icon blue">⌚</div><div class="kpi-content"><div class="kpi-label">Unique Models</div><div class="kpi-value">${new Set(state.watches.map((w) => w.model)).size}</div><div class="kpi-sub">Across ${state.watches.length} watches</div></div></div>
    <div class="kpi-card"><div class="kpi-icon rose">🔧</div><div class="kpi-content"><div class="kpi-label">Needs Bezel / Repair</div><div class="kpi-value">${state.watches.filter((w) => w.lifecycleStatus !== "Sold" && (w.conditions || []).some((c) => /No Bezel|Bezel Broken|Cannot Power On|Faded LCD/i.test(c))).length}</div><div class="kpi-sub">Unsold watches with defects</div></div></div>
  `;

  const byYear = {};
  state.watches.forEach((w) => {
    const y = (w.purchaseDate || "").slice(0, 4) || "Unknown";
    if (!byYear[y]) byYear[y] = { count: 0, cost: 0 };
    byYear[y].count += 1;
    byYear[y].cost += Number(w.totalCost) || 0;
  });
  const years = Object.entries(byYear).sort((a, b) => a[0].localeCompare(b[0]));
  const maxYearCount = Math.max(1, ...years.map(([, v]) => v.count));
  $("chart-yearly").innerHTML = years
    .map(([y, v]) => `<div class="bar-row"><strong class="mono">${escHtml(y)}</strong><div class="bar-track"><div class="bar-fill accent" style="width:${(v.count / maxYearCount) * 100}%"></div></div><span class="mono" style="text-align:right;">${v.count} (${formatHKD(v.cost).replace(/\.\d+$/, "")})</span></div>`)
    .join("");

  const byProxy = {};
  state.watches.forEach((w) => {
    const p = w.proxyService || "Unspecified";
    byProxy[p] = (byProxy[p] || 0) + 1;
  });
  const proxies = Object.entries(byProxy).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const maxProxy = Math.max(1, ...proxies.map(([, c]) => c));
  $("chart-proxies").innerHTML = proxies
    .map(([p, c]) => `<div class="bar-row"><span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escHtml(p)}</span><div class="bar-track"><div class="bar-fill" style="width:${(c / maxProxy) * 100}%"></div></div><span class="mono" style="text-align:right;">${c}</span></div>`)
    .join("");

  const byModel = {};
  state.watches.forEach((w) => {
    const m = (w.model || "").trim();
    if (m) byModel[m] = (byModel[m] || 0) + 1;
  });
  const topModels = Object.entries(byModel).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const maxModel = Math.max(1, ...topModels.map(([, c]) => c));
  $("chart-models").innerHTML = topModels
    .map(([m, c]) => `<div class="bar-row"><span class="mono" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escHtml(m)}</span><div class="bar-track"><div class="bar-fill profit" style="width:${(c / maxModel) * 100}%"></div></div><span class="mono" style="text-align:right;">${c} pcs</span></div>`)
    .join("");

  const byCond = {};
  state.watches.forEach((w) => (w.conditions || []).forEach((c) => (byCond[c] = (byCond[c] || 0) + 1)));
  const topConds = Object.entries(byCond).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const maxCond = Math.max(1, ...topConds.map(([, c]) => c));
  $("chart-conditions").innerHTML = topConds
    .map(([c, n]) => `<div class="bar-row"><span class="chip chip-${getTagColor(c)}" style="justify-self:start;">${escHtml(c)}</span><div class="bar-track"><div class="bar-fill" style="width:${(n / maxCond) * 100}%"></div></div><span class="mono" style="text-align:right;">${n}</span></div>`)
    .join("");
}

function renderAll() {
  renderWatchesView();
  renderPartsView();
  renderLabelsView();
  if (state.activeDrawer === "analytics") renderAnalyticsView();
  renderCloudinaryUsageUI();
  if (state.activeDrawer === "history") renderHistoryView();
}

// ==================== WATCH ADD / EDIT MODAL ====================
function switchWatchModalTab(tab = "core") {
  state.watchModalTab = tab;
  ["core", "cond", "cost"].forEach((t) => {
    $(`wf-tab-${t}`)?.classList.toggle("hidden", t !== tab);
  });
  document.querySelectorAll("#wf-modal-tabs [data-wf-tab]").forEach((btn) => {
    const active = btn.dataset.wfTab === tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
}

function syncConditionChipsUI() {
  rebuildConditionPickers();
  $("wf-others-wrap")?.classList.toggle("hidden", !state.selectedConditions.has("Others"));
}

function syncColorPickerUI() {
  const m = state.wfModState;
  state.selectedCustomColor = m.colorHex || "";

  document.querySelectorAll("#wf-part-group [data-mod-part]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.modPart === (m.part || ""));
  });
  if ($("wf-custom-transparent")) $("wf-custom-transparent").checked = Boolean(m.transparent);

  const cur = (m.colorHex || "").toLowerCase();
  document.querySelectorAll("#wf-color-picker [data-color-hex]").forEach((btn) => {
    const matchHex = btn.dataset.colorHex.toLowerCase() === cur;
    const matchLabel = !m.colorName || (btn.dataset.colorLabel || "").toLowerCase() === m.colorName.toLowerCase();
    btn.classList.toggle("selected", matchHex && (cur === "" || matchLabel));
  });
  if ($("wf-custom-color")) {
    $("wf-custom-color").value = cur && /^#[0-9a-f]{6}$/i.test(cur) ? cur : "#3c78d8";
  }

  const label = buildCustomModLabel(m);
  if ($("wf-mod-preview-text")) $("wf-mod-preview-text").textContent = label || "No Custom Mod";
  const dot = $("wf-mod-preview-dot");
  if (dot) {
    if (m.colorHex) {
      dot.style.background = m.colorHex;
      dot.classList.remove("hidden");
    } else {
      dot.classList.add("hidden");
    }
  }
  const hint = $("wf-cond-mod-hint");
  if (hint) {
    hint.textContent = label
      ? `Active Mod: ${label} — replaced Bezel/Band defect chips are automatically greyed out & struck through.`
      : "Select Custom Bezel/Band in Tab 1 to auto-strike replaced defects.";
  }
  syncConditionChipsUI();
}

function updateWatchPreviewPhoto(url) {
  const img = $("wf-photo-preview");
  const ph = $("wf-photo-placeholder");
  if (url) {
    img.src = getPhotoUrl(url, "thumb");
    img.classList.remove("hidden");
    ph.classList.add("hidden");
  } else {
    img.src = "";
    img.classList.add("hidden");
    ph.classList.remove("hidden");
  }
}

function renderWatchModalPhotosStrip() {
  const strip = $("wf-photos-strip");
  const photos = [...new Set(state.watchModalPhotos.map((u) => String(u || "").trim()).filter(Boolean))];
  state.watchModalPhotos = photos;
  $("wf-photo-url").value = photos[0] || "";
  updateWatchPreviewPhoto(photos[0] || "");
  if (!strip) return;
  if (!photos.length) {
    strip.innerHTML = "";
    return;
  }
  strip.innerHTML = photos
    .map(
      (u, idx) => `
      <div class="wf-photo-tile ${idx === 0 ? "is-cover" : ""}">
        <img src="${escHtml(getPhotoUrl(u, "thumb"))}" data-wf-photo-preview="${idx}" alt="Photo ${idx + 1}" title="${idx === 0 ? "Cover photo" : "Click to preview / set cover"}" />
        <div class="wf-photo-tile-actions">
          ${idx > 0 ? `<button type="button" class="wf-photo-mini-btn" data-wf-photo-cover="${idx}" title="Set as Cover">★</button>` : ""}
          <button type="button" class="wf-photo-mini-btn" data-wf-photo-del="${idx}" title="Remove photo">×</button>
        </div>
        ${idx === 0 ? `<span class="wf-photo-cover-tag">Cover</span>` : ""}
      </div>
    `
    )
    .join("");
}

function readWatchFormValues() {
  return {
    fxRate: parseFloat($("wf-fx").value) || 0,
    foreignCurrency: $("wf-foreign-curr").value,
    foreignPrice: parseFloat($("wf-foreign-price").value) || 0,
    unitPriceHKD: parseFloat($("wf-unit-hkd").value) || 0,
    qty: Math.max(1, parseInt($("wf-qty").value || "1", 10) || 1),
    serviceFee: parseFloat($("wf-fee").value) || 0,
    serviceFeeCurrency: $("wf-fee-curr").value,
    tax: parseFloat($("wf-tax").value) || 0,
    taxCurrency: $("wf-tax-curr").value,
    localShipping: parseFloat($("wf-local-ship").value) || 0,
    localShippingCurrency: $("wf-local-curr").value,
    intlShipping: parseFloat($("wf-intl-ship").value) || 0,
    discount: parseFloat($("wf-discount").value) || 0,
    discountCurrency: $("wf-discount-curr").value,
    lifecycleStatus: $("wf-status").value,
    salesPrice: parseFloat($("wf-sales-price").value) || 0
  };
}

function recalculateWatchModal(sourceField = "") {
  const vals = readWatchFormValues();
  if (sourceField === "fx" && vals.foreignPrice > 0 && vals.fxRate > 0 && vals.foreignCurrency !== "HKD") {
    const computedHkd = round2(vals.foreignPrice * vals.fxRate);
    $("wf-unit-hkd").value = computedHkd.toFixed(2);
    vals.unitPriceHKD = computedHkd;
  } else if (vals.unitPriceHKD > 0 && vals.foreignPrice > 0 && vals.foreignCurrency !== "HKD") {
    const derivedFx = round5(vals.unitPriceHKD / vals.foreignPrice);
    $("wf-fx").value = derivedFx.toFixed(5);
    vals.fxRate = derivedFx;
  } else if (vals.foreignCurrency === "HKD") {
    $("wf-fx").value = "1";
    vals.fxRate = 1;
  }

  const calc = computeWatchCosts(vals);
  $("wf-calc-total").textContent = formatHKD(calc.totalCost);
  $("wf-calc-fx").textContent = vals.foreignCurrency !== "HKD" && calc.fxRate > 0 ? `Effective Ex.Rate: ${calc.fxRate.toFixed(5)}` : "";
  $("wf-calc-profit").textContent =
    calc.netProfit != null ? `Net Profit: ${calc.netProfit >= 0 ? "+" : ""}${formatHKD(calc.netProfit)} (${calc.roiPct ?? 0}%)` : "";

  const metaEl = $("wf-header-meta");
  if (metaEl) {
    const b = $("wf-batch").value.trim().replace(/^#/, "");
    const st = $("wf-status").value || "";
    metaEl.textContent = `${b ? `#${b} · ` : ""}Total Cost: ${formatHKD(calc.totalCost)}${st ? ` · ${st}` : ""}`;
  }
}

function openWatchModal(watchId = null, prefillBatchId = null) {
  $("watch-form").reset();
  $("wf-paste-wrap").classList.add("hidden");
  $("lot-split-helper").classList.add("hidden");
  if ($("wf-ocr-details")) $("wf-ocr-details").open = false;
  $("wf-lot-count").value = "1";
  $("wf-lot-models").value = "";
  $("ocr-status").textContent = "";
  $("wf-upload-status").textContent = "";
  if ($("wf-new-color-name")) $("wf-new-color-name").value = "";
  if ($("wf-others-text")) $("wf-others-text").value = "";
  state.tagManageMode = false;
  $("wf-tag-manager")?.classList.add("hidden");
  state.selectedConditions.clear();
  state.selectedCustomColor = "";
  state.wfModState = { part: "", colorHex: "", colorName: "", transparent: false, extraNote: "" };
  state.watchFormDirty = false;
  state.watchModalPhotos = [];
  state.watchModalPhotoBytes = {};
  switchWatchModalTab("core");
  rebuildColorPickers();

  if (watchId) {
    const w = state.watches.find((x) => x.id === watchId);
    if (!w) return;
    $("watch-modal-title").textContent = `Edit Watch — ${w.model || w.orderId || "(Blank Model)"}`;
    $("wf-id").value = w.id;
    $("wf-batch").value = w.batchId || "";
    $("wf-model").value = w.model || "";
    $("wf-order-id").value = w.orderId || "";
    $("wf-grade").value = w.itemGrade || "Pre-Owned";
    $("wf-date").value = w.purchaseDate || "";
    $("wf-status").value = w.lifecycleStatus || "In Stock";
    $("wf-proxy").value = w.proxyService || "";
    $("wf-proxy-url").value = w.proxyUrl || "";
    state.watchModalPhotos = getWatchPhotos(w);
    state.watchModalPhotoBytes = { ...(w.photoBytes || {}) };
    renderWatchModalPhotosStrip();

    (w.conditions || []).forEach((c) => state.selectedConditions.add(c));
    state.wfModState = inferCustomModFromWatch(w, getEffectiveColorPresets());
    state.selectedCustomColor = state.wfModState.colorHex || "";
    $("wf-location").value = w.location || "";
    $("wf-mod-note").value = state.wfModState.extraNote || "";
    $("wf-listing-title").value = w.listingTitle || "";
    $("wf-label-notes").value = getCleanNoteBody(w);

    $("wf-fx").value = w.fxRate || "";
    $("wf-foreign-curr").value = w.foreignCurrency || "JPY";
    $("wf-foreign-price").value = w.foreignPrice || "";
    $("wf-unit-hkd").value = w.unitPriceHKD || "";
    $("wf-qty").value = w.qty || 1;
    $("wf-fee").value = w.serviceFee || "";
    $("wf-fee-curr").value = w.serviceFeeCurrency || "HKD";
    $("wf-tax").value = w.tax || "";
    $("wf-tax-curr").value = w.taxCurrency || "HKD";
    $("wf-local-ship").value = w.localShipping || "";
    $("wf-local-curr").value = w.localShippingCurrency || "HKD";
    $("wf-intl-ship").value = w.intlShipping || "";
    $("wf-discount").value = w.discount || "";
    $("wf-discount-curr").value = w.discountCurrency || "HKD";
    $("wf-sales-price").value = w.salesPrice || "";
    $("wf-sold-date").value = w.soldDate || "";
    $("wf-sales-channel").value = w.salesChannel || "";

    $("btn-delete-watch").classList.remove("hidden");
  } else {
    $("watch-modal-title").textContent = "Add New Watch";
    $("wf-id").value = "";
    const maxBatch = Math.max(0, ...state.watches.map((w) => parseBatchSortKey(w.batchId)));
    $("wf-batch").value = prefillBatchId || (maxBatch > 0 ? String(Math.floor(maxBatch)) : "1");
    $("wf-date").value = todayISO();
    $("wf-status").value = "Ordered";
    $("wf-proxy").value = "Funbid (Yahoo)";
    $("wf-fee").value = "15.60";
    $("wf-fee-curr").value = "HKD";
    state.selectedConditions.add("Watch Only");
    state.selectedConditions.add("Used Condition");
    renderWatchModalPhotosStrip();
    $("btn-delete-watch").classList.add("hidden");
  }

  syncColorPickerUI();
  recalculateWatchModal();
  openModal("watch-modal");
}

function applyParsedOcrToForm(parsed) {
  if (parsed.model) $("wf-model").value = parsed.model;
  if (parsed.orderId) $("wf-order-id").value = parsed.orderId;
  if (parsed.proxyService) {
    $("wf-proxy").value = parsed.proxyService;
    applyProxyDefaults(parsed.proxyService);
  }
  if (parsed.proxyUrl) $("wf-proxy-url").value = parsed.proxyUrl;
  if (parsed.purchaseDate) $("wf-date").value = parsed.purchaseDate;
  if (parsed.foreignCurrency) $("wf-foreign-curr").value = parsed.foreignCurrency;
  if (parsed.foreignPrice) $("wf-foreign-price").value = parsed.foreignPrice;
  if (parsed.unitPriceHKD) $("wf-unit-hkd").value = parsed.unitPriceHKD;
  if (parsed.fxRate) $("wf-fx").value = parsed.fxRate;
  if (parsed.serviceFee) $("wf-fee").value = parsed.serviceFee;
  if (parsed.serviceFeeCurrency) $("wf-fee-curr").value = parsed.serviceFeeCurrency;
  if (parsed.tax) $("wf-tax").value = parsed.tax;
  if (parsed.localShipping) $("wf-local-ship").value = parsed.localShipping;
  if (parsed.discount) $("wf-discount").value = parsed.discount;
  if (parsed.itemGrade) $("wf-grade").value = parsed.itemGrade;
  if (Array.isArray(parsed.conditions) && parsed.conditions.length) {
    state.selectedConditions = new Set(parsed.conditions);
    syncConditionChipsUI();
  }
  if (parsed.notes && !$("wf-label-notes").value) $("wf-label-notes").value = parsed.notes;
  state.watchFormDirty = true;
  recalculateWatchModal();
}

function applyProxyDefaults(proxyName) {
  const preset = PROXY_SERVICES.find((p) => p.name === proxyName);
  if (!preset) return;
  $("wf-foreign-curr").value = preset.currency;
  $("wf-fee-curr").value = preset.feeCurrency;
  $("wf-discount-curr").value = preset.feeCurrency;
  if (preset.currency === "HKD") $("wf-fx").value = "1";
  if (!$("wf-id").value && preset.defaultFee > 0) $("wf-fee").value = preset.defaultFee;
}

async function handleSaveWatch(e) {
  e.preventDefault();
  const existingId = $("wf-id").value.trim();
  const calc = computeWatchCosts(readWatchFormValues());
  const salesPrice = parseFloat($("wf-sales-price").value) || 0;
  let lifecycleStatus = $("wf-status").value;
  if (salesPrice > 0 && lifecycleStatus !== "Sold") lifecycleStatus = "Sold";

  const typedUrl = $("wf-photo-url").value.trim();
  if (typedUrl && !state.watchModalPhotos.includes(typedUrl)) {
    state.watchModalPhotos.unshift(typedUrl);
  }
  const photos = [...new Set(state.watchModalPhotos.map((u) => String(u || "").trim()).filter(Boolean))];
  const photoUrl = photos[0] || "";
  const photoBytes = { ...state.watchModalPhotoBytes };

  const labelNotes = $("wf-label-notes").value.trim();
  const orderId = $("wf-order-id").value.trim();
  const modExtraNote = $("wf-mod-note").value.trim();
  state.wfModState.extraNote = modExtraNote;
  const computedModNote = buildCustomModLabel(state.wfModState);

  const pendingOthers = ($("wf-others-text")?.value || "").trim();
  if (state.selectedConditions.has("Others") && pendingOthers) {
    state.selectedConditions.delete("Others");
    state.selectedConditions.add(`Others: ${pendingOthers}`);
  }

  const baseDoc = {
    batchId: $("wf-batch").value.trim().replace(/^#/, ""),
    photoUrl,
    photos,
    photoBytes,
    model: $("wf-model").value.trim(),
    orderId,
    itemGrade: $("wf-grade").value,
    conditions: [...state.selectedConditions],
    location: $("wf-location").value.trim(),
    customPart: state.wfModState.part || "",
    customColor: state.wfModState.colorHex || "",
    customColorName: state.wfModState.colorName || "",
    customTransparent: Boolean(state.wfModState.transparent),
    customExtraNote: modExtraNote,
    modNote: computedModNote,
    listingTitle: $("wf-listing-title").value.trim(),
    labelNotes,
    cellNote: [orderId, labelNotes].filter(Boolean).join("\n"),
    purchaseDate: $("wf-date").value,
    proxyService: $("wf-proxy").value,
    proxyUrl: $("wf-proxy-url").value.trim(),
    fxRate: calc.fxRate,
    foreignCurrency: $("wf-foreign-curr").value,
    foreignPrice: parseFloat($("wf-foreign-price").value) || 0,
    qty: calc.qty,
    unitPriceHKD: calc.unitPriceHKD,
    serviceFee: parseFloat($("wf-fee").value) || 0,
    serviceFeeCurrency: $("wf-fee-curr").value,
    tax: parseFloat($("wf-tax").value) || 0,
    taxCurrency: $("wf-tax-curr").value,
    localShipping: parseFloat($("wf-local-ship").value) || 0,
    localShippingCurrency: $("wf-local-curr").value,
    intlShipping: parseFloat($("wf-intl-ship").value) || 0,
    discount: Math.abs(parseFloat($("wf-discount").value) || 0),
    discountCurrency: $("wf-discount-curr").value,
    totalCost: calc.totalCost,
    useManualTotal: false,
    lifecycleStatus,
    salesPrice,
    soldDate: $("wf-sold-date").value,
    salesChannel: $("wf-sales-channel").value,
    netProfit: lifecycleStatus === "Sold" ? round2(salesPrice - calc.totalCost) : null
  };

  try {
    if (existingId) {
      const existing = state.watches.find((w) => w.id === existingId);
      const before = existing ? cloneDoc(existing) : null;
      const after = {
        ...(existing ? cloneDoc(existing) : { id: existingId }),
        ...baseDoc,
        photoBytes: { ...(existing?.photoBytes || {}), ...photoBytes }
      };
      await commitTrackedChange({
        actionType: "Watch Add/Edit",
        summary: `Edited ${after.model || after.orderId || "watch"}`,
        watchChanges: [{ id: existingId, before, after }]
      });
      toast(`Updated ${after.model || after.orderId || "watch"}`, "success");
    } else {
      const lotCount = Math.max(1, parseInt($("wf-lot-count").value || "1", 10) || 1);
      const lotMode = $("wf-lot-mode").value || "package";
      const extraModels = $("wf-lot-models").value.split(",").map((s) => s.trim()).filter(Boolean);
      const maxSort = Math.max(0, ...state.watches.map((w) => Number(w.sortOrder) || 0));
      const pkgId = lotCount > 1 && lotMode === "package" ? `pkg_${baseDoc.batchId || "x"}_${Date.now()}` : "";

      const created = [];
      for (let i = 0; i < lotCount; i++) {
        const id = `w_${Date.now()}_${i}`;
        const modelName = i === 0 ? baseDoc.model : extraModels[i - 1] || (baseDoc.model ? `${baseDoc.model} (#${i + 1})` : "");
        let itemDoc;

        if (lotCount > 1 && lotMode === "package") {
          // Lump-Sum Package: Watch 0 holds full cost, members 1..N-1 carry $0 cost
          itemDoc =
            i === 0
              ? { ...baseDoc, id, sortOrder: maxSort + 1, model: modelName, packageId: pkgId, packageRole: "leader", packageSize: lotCount }
              : {
                  ...baseDoc,
                  id,
                  sortOrder: maxSort + i + 1,
                  model: modelName,
                  photoUrl: "",
                  photos: [],
                  photoBytes: {},
                  packageId: pkgId,
                  packageRole: "member",
                  packageSize: lotCount,
                  foreignPrice: 0,
                  unitPriceHKD: 0,
                  serviceFee: 0,
                  tax: 0,
                  localShipping: 0,
                  intlShipping: 0,
                  discount: 0,
                  totalCost: 0,
                  manualTotalCost: 0
                };
        } else if (lotCount > 1 && lotMode === "split") {
          itemDoc = {
            ...baseDoc,
            id,
            sortOrder: maxSort + i + 1,
            model: modelName,
            photos: [...photos],
            photoUrl,
            photoBytes: { ...photoBytes },
            foreignPrice: round2(baseDoc.foreignPrice / lotCount),
            unitPriceHKD: round2(baseDoc.unitPriceHKD / lotCount),
            serviceFee: round2(baseDoc.serviceFee / lotCount),
            tax: round2(baseDoc.tax / lotCount),
            localShipping: round2(baseDoc.localShipping / lotCount),
            intlShipping: round2(baseDoc.intlShipping / lotCount),
            discount: round2(baseDoc.discount / lotCount),
            totalCost: round2(baseDoc.totalCost / lotCount)
          };
        } else {
          itemDoc = { ...baseDoc, id, sortOrder: maxSort + 1 };
        }
        created.push(itemDoc);
      }

      await commitTrackedChange({
        actionType: "Watch Add/Edit",
        summary:
          lotCount > 1
            ? `Added ${lotCount} watches (${lotMode === "package" ? "Lump-Sum Package" : "split cost"})`
            : `Added ${baseDoc.model || baseDoc.orderId || "watch"}`,
        watchChanges: created.map((docItem) => ({ id: docItem.id, before: null, after: docItem }))
      });
      toast(
        lotCount > 1
          ? lotMode === "package"
            ? `Added Lump-Sum Package (${lotCount} watches)!`
            : `Added ${lotCount} watches (split cost)!`
          : `Added ${baseDoc.model || baseDoc.orderId || "watch"}`,
        "success"
      );
    }

    closeModal("watch-modal", true);
  } catch (err) {
    toast(`Save failed: ${err.message}`, "error");
  }
}

async function saveCustomConditionTags(nextTags) {
  const before = cloneDoc(state.settings);
  const after = { ...cloneDoc(state.settings), customConditionTags: nextTags };
  await commitTrackedChange({
    actionType: "Settings",
    summary: "Updated custom Condition Tags",
    settingsChange: { before, after }
  });
  rebuildConditionPickers();
}

async function saveCustomColorPresets(nextPresets) {
  const before = cloneDoc(state.settings);
  const after = { ...cloneDoc(state.settings), customColorPresets: nextPresets };
  await commitTrackedChange({
    actionType: "Settings",
    summary: "Updated custom Color Presets",
    settingsChange: { before, after }
  });
  rebuildColorPickers();
  syncColorPickerUI();
}

async function maybeDeleteUnsharedCloudinaryPhotos(deletingWatches, allWatchesBeforeDelete) {
  if (state.settings.autoDeleteCloudinaryPhotos === false) return { deletedCount: 0, sharedCount: 0, skipped: true };
  const fetcherUrl = (state.settings.listingFetcherUrl || "").trim();
  if (!fetcherUrl) return { deletedCount: 0, sharedCount: 0, skipped: true };

  const { publicIds, sharedCount } = findUnsharedCloudinaryPublicIds(deletingWatches, allWatchesBeforeDelete, state.parts);
  if (!publicIds.length) return { deletedCount: 0, sharedCount, skipped: false };

  try {
    const res = await deleteCloudinaryPublicIds(fetcherUrl, publicIds);
    if (res.deletedCount > 0) {
      refreshLiveCloudinaryUsage({ silent: true });
    }
    return { deletedCount: res.deletedCount, sharedCount, errors: res.errors || [] };
  } catch (err) {
    return { deletedCount: 0, sharedCount, errors: [err.message] };
  }
}

async function handleDeleteWatch() {
  const id = $("wf-id").value;
  if (!id) return;
  const w = state.watches.find((x) => x.id === id);
  if (!w) return;

  const autoDel = state.settings.autoDeleteCloudinaryPhotos !== false && Boolean((state.settings.listingFetcherUrl || "").trim());
  const { publicIds, sharedCount } = findUnsharedCloudinaryPublicIds([w], state.watches, state.parts);
  const cloudNote = autoDel && publicIds.length
    ? `\n\n☁ ${publicIds.length} unshared Cloudinary photo(s) will also be deleted${sharedCount ? ` (${sharedCount} shared photo(s) preserved)` : ""}.`
    : "";
  if (!confirm(`Delete ${w.model || w.orderId || "this watch"} permanently?${cloudNote}`)) return;

  const snapshotBefore = [...state.watches];
  try {
    await commitTrackedChange({
      actionType: "Watch Delete",
      summary: `Deleted ${w.model || w.orderId || "watch"}`,
      watchChanges: [{ id, before: cloneDoc(w), after: null }]
    });
    closeModal("watch-modal", true);
    const cloudRes = await maybeDeleteUnsharedCloudinaryPhotos([w], snapshotBefore);
    if (cloudRes.deletedCount > 0) {
      toast(`Watch deleted & ${cloudRes.deletedCount} unshared Cloudinary photo(s) removed!`, "success");
    } else if (cloudRes.errors?.length) {
      toast(`Watch deleted (Cloudinary cleanup skipped: ${cloudRes.errors[0]}).`, "info");
    } else {
      toast("Watch deleted (Ctrl+Z to undo).");
    }
  } catch (err) {
    toast(`Delete failed: ${err.message}`, "error");
  }
}

function renderCloudinaryCleanupBox() {
  const box = $("cloud-cleanup-box");
  if (!box) return;
  const scan = state.cloudCleanupScan;
  if (!scan) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  const totalRemovable = scan.orphans.length + scan.duplicates.length;
  const totalBytes =
    scan.orphans.reduce((s, r) => s + (r.bytes || 0), 0) +
    scan.duplicates.reduce((s, d) => s + (d.duplicate.bytes || 0), 0);

  const previewThumbs = [...scan.orphans, ...scan.duplicates.map((d) => d.duplicate)]
    .slice(0, 40)
    .map((r) => `<img src="${escHtml(getPhotoUrl(r.secure_url, "thumb"))}" title="${escHtml(`${r.public_id} (${formatBytesHuman(r.bytes)})`)}" loading="lazy" />`)
    .join("");

  box.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
      <strong>☁ Cloudinary Scan Results (${scan.totalCloud} total assets in cloud)</strong>
      <button id="btn-close-cloud-cleanup" type="button" class="btn btn-ghost btn-xs">✕</button>
    </div>
    <div class="cloud-cleanup-grid">
      <div class="cloud-cleanup-stat"><span>Active / Referenced</span><strong style="color:var(--profit);">${scan.referencedCount}</strong></div>
      <div class="cloud-cleanup-stat"><span>Orphaned (Unlinked)</span><strong style="color:var(--accent-ink);">${scan.orphans.length}</strong></div>
      <div class="cloud-cleanup-stat"><span>Exact Duplicates</span><strong style="color:var(--brand-blue);">${scan.duplicates.length}</strong></div>
    </div>
    <div style="font-size:11.5px; color:var(--ink-secondary);">
      Reclaimable storage: <strong class="mono">${formatBytesHuman(totalBytes)}</strong> across <strong>${totalRemovable}</strong> unused/duplicate asset(s).
      ${scan.rewireCount ? ` (${scan.rewireCount} watch(es) will auto-point to the kept copy before deleting duplicates.)` : ""}
    </div>
    ${previewThumbs ? `<div class="cloud-cleanup-thumbs">${previewThumbs}${totalRemovable > 40 ? `<span style="font-size:11px; color:var(--ink-muted); align-self:center; padding:0 6px;">+${totalRemovable - 40} more…</span>` : ""}</div>` : ""}
    <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-top:8px;">
      ${
        totalRemovable > 0
          ? `<button id="btn-run-cloud-cleanup" type="button" class="btn btn-danger btn-xs">🗑 Delete ${totalRemovable} Unused &amp; Duplicate Photo(s) (${formatBytesHuman(totalBytes)})</button>`
          : `<span class="chip chip-green">✓ Your Cloudinary storage is completely clean!</span>`
      }
      <span id="cloud-cleanup-status" style="font-size:11.5px; font-weight:600; color:var(--ink-secondary);"></span>
    </div>
  `;
}

async function handleScanCloudinaryCleanup() {
  const fetcherUrl = (state.settings.listingFetcherUrl || "").trim();
  if (!fetcherUrl) {
    return toast("Configure Option 6B Apps Script URL in Section 6 first.", "info");
  }
  const btn = $("btn-scan-cloud-cleanup");
  const statusEl = $("photo-sync-status");
  if (btn) btn.disabled = true;
  if (statusEl) statusEl.textContent = "Scanning Cloudinary assets vs Watch List...";
  try {
    // Scan full account (no folder prefix filter) so older root uploads or different folder names are also caught
    const resources = await fetchCloudinaryResources(fetcherUrl, "");
    const refPidToWatches = new Map();
    for (const w of state.watches) {
      for (const u of getWatchPhotos(w)) {
        const pid = extractCloudinaryPublicId(u);
        if (!pid) continue;
        if (!refPidToWatches.has(pid)) refPidToWatches.set(pid, []);
        refPidToWatches.get(pid).push(w.id);
      }
    }
    const refPartPids = new Set();
    for (const p of state.parts) {
      const pid = extractCloudinaryPublicId(p?.photoUrl || "");
      if (pid) refPartPids.add(pid);
    }

    const isReferenced = (pid) => refPidToWatches.has(pid) || refPartPids.has(pid);

    // Group by etag (MD5 content hash) to detect exact duplicates
    const byEtag = new Map();
    for (const r of resources) {
      if (!r.etag) continue;
      if (!byEtag.has(r.etag)) byEtag.set(r.etag, []);
      byEtag.get(r.etag).push(r);
    }

    const duplicates = [];
    const dupPidSet = new Set();
    const rewireWatchIds = new Set();

    for (const grp of byEtag.values()) {
      if (grp.length < 2) continue;
      // Keep 1 canonical asset: prefer one referenced by a watch/part, otherwise oldest
      grp.sort((a, b) => {
        const ar = isReferenced(a.public_id) ? 0 : 1;
        const br = isReferenced(b.public_id) ? 0 : 1;
        if (ar !== br) return ar - br;
        return String(a.created_at || "").localeCompare(String(b.created_at || ""));
      });
      const keep = grp[0];
      for (let i = 1; i < grp.length; i++) {
        const dup = grp[i];
        dupPidSet.add(dup.public_id);
        duplicates.push({ keep, duplicate: dup });
        (refPidToWatches.get(dup.public_id) || []).forEach((wid) => rewireWatchIds.add(wid));
      }
    }

    const orphans = resources.filter((r) => !isReferenced(r.public_id) && !dupPidSet.has(r.public_id));
    const referencedCount = resources.filter((r) => isReferenced(r.public_id)).length;

    state.cloudCleanupScan = {
      totalCloud: resources.length,
      referencedCount,
      orphans,
      duplicates,
      rewireCount: rewireWatchIds.size
    };
    renderCloudinaryCleanupBox();
    if (statusEl) {
      statusEl.textContent = `Found ${orphans.length} orphaned + ${duplicates.length} duplicate asset(s) across ${resources.length} Cloudinary files.`;
    }
    toast(`Scan complete: ${orphans.length} orphaned, ${duplicates.length} duplicate.`, "success");
  } catch (err) {
    if (statusEl) statusEl.textContent = `Scan error: ${err.message}`;
    toast(`Cloudinary scan failed: ${err.message}`, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleRunCloudinaryCleanup() {
  const scan = state.cloudCleanupScan;
  if (!scan) return;
  const fetcherUrl = (state.settings.listingFetcherUrl || "").trim();
  if (!fetcherUrl) return;

  const idsToDelete = [
    ...scan.orphans.map((r) => r.public_id),
    ...scan.duplicates.map((d) => d.duplicate.public_id)
  ];
  if (!idsToDelete.length) return;
  if (!confirm(`Permanently delete ${idsToDelete.length} unused/duplicate photo(s) from Cloudinary?\n\nActive photos linked to your watches will NOT be touched.`)) return;

  const runBtn = $("btn-run-cloud-cleanup");
  const stEl = $("cloud-cleanup-status");
  if (runBtn) runBtn.disabled = true;
  if (stEl) stEl.textContent = "Rewiring duplicates & deleting unused Cloudinary assets...";

  try {
    // 1. If any watches referenced a duplicate copy, re-point them to the kept canonical URL first!
    const dupPidToKeepUrl = new Map(scan.duplicates.map((d) => [d.duplicate.public_id, d.keep.secure_url]));
    const watchChanges = [];
    if (dupPidToKeepUrl.size) {
      for (const w of state.watches) {
        const photos = getWatchPhotos(w);
        let changed = false;
        const nextPhotos = [];
        for (const u of photos) {
          const pid = extractCloudinaryPublicId(u);
          const rep = pid && dupPidToKeepUrl.has(pid) ? dupPidToKeepUrl.get(pid) : u;
          if (rep !== u) changed = true;
          if (rep && !nextPhotos.includes(rep)) nextPhotos.push(rep);
        }
        if (changed) {
          const before = cloneDoc(w);
          const after = { ...cloneDoc(w), photos: nextPhotos, photoUrl: nextPhotos[0] || "" };
          watchChanges.push({ id: w.id, before, after });
        }
      }
      if (watchChanges.length) {
        await commitTrackedChange({
          actionType: "Cleanup",
          summary: `Deduplicated Cloudinary photo URLs on ${watchChanges.length} watch(es)`,
          watchChanges
        });
      }
    }

    // 2. Delete orphans + redundant duplicates via Apps Script Admin API
    const delRes = await deleteCloudinaryPublicIds(fetcherUrl, idsToDelete);
    state.cloudCleanupScan = null;
    renderCloudinaryCleanupBox();
    await refreshLiveCloudinaryUsage({ silent: true });
    const msg = `Deleted ${delRes.deletedCount}/${idsToDelete.length} unused/duplicate photo(s) from Cloudinary!` +
      (delRes.errors.length ? ` (${delRes.errors[0]})` : "");
    if ($("photo-sync-status")) $("photo-sync-status").textContent = msg;
    toast(msg, delRes.deletedCount > 0 ? "success" : "info");
  } catch (err) {
    if (stEl) stEl.textContent = `Cleanup error: ${err.message}`;
    toast(`Cleanup failed: ${err.message}`, "error");
    if (runBtn) runBtn.disabled = false;
  }
}

// ==================== QUICK SELL & BATCH SPLIT ====================
function openSellModal(watchId) {
  const w = state.watches.find((x) => x.id === watchId);
  if (!w) return;
  $("sf-watch-id").value = w.id;
  $("sf-summary").innerHTML = `<strong>${escHtml(w.model || w.orderId || "(Blank Model)")}</strong> · Batch #${escHtml(w.batchId || "—")} · Total Cost: <strong class="mono">${formatHKD(w.totalCost)}</strong>`;
  $("sf-price").value = "";
  $("sf-date").value = todayISO();
  $("sf-channel").value = "Carousell";
  $("sf-buyer").value = "";
  updateSellPreview(w.totalCost, 0);
  openModal("sell-modal");
  setTimeout(() => $("sf-price").focus(), 50);
}

function updateSellPreview(cost, price) {
  const profit = round2((Number(price) || 0) - (Number(cost) || 0));
  const roi = cost > 0 ? round2((profit / cost) * 100) : 0;
  $("sf-profit-preview").innerHTML = `<span>Cost: ${formatHKD(cost)}</span><span>Profit: ${profit >= 0 ? "+" : ""}${formatHKD(profit)} (${roi}%)</span>`;
}

async function handleConfirmSell(e) {
  e.preventDefault();
  const id = $("sf-watch-id").value;
  const w = state.watches.find((x) => x.id === id);
  if (!w) return;
  const salesPrice = parseFloat($("sf-price").value) || 0;
  const netProfit = round2(salesPrice - (Number(w.totalCost) || 0));
  const patch = {
    lifecycleStatus: "Sold",
    salesPrice,
    netProfit,
    soldDate: $("sf-date").value,
    salesChannel: $("sf-channel").value,
    buyer: $("sf-buyer").value.trim()
  };

  try {
    const before = cloneDoc(w);
    const after = { ...cloneDoc(w), ...patch };
    await commitTrackedChange({
      actionType: "Status Change",
      summary: `Sold ${w.model || w.orderId || "watch"} for ${formatHKD(salesPrice)}`,
      watchChanges: [{ id, before, after }]
    });
    closeModal("sell-modal", true);
    toast(`Sold ${w.model || w.orderId || "watch"} for ${formatHKD(salesPrice)} (${netProfit >= 0 ? "+" : ""}${formatHKD(netProfit)})`, "success");
  } catch (err) {
    toast(`Failed to update sale: ${err.message}`, "error");
  }
}

function openBatchSplitModal(prefillBatchId = "") {
  $("batch-split-form").reset();
  if (prefillBatchId) $("bs-batch").value = prefillBatchId;
  updateBatchSplitPreview();
  openModal("batch-split-modal");
}

function updateBatchSplitPreview() {
  const b = $("bs-batch").value;
  const total = parseFloat($("bs-total-intl").value) || 0;
  if (!b) {
    $("bs-preview").textContent = "";
    return;
  }
  const items = state.watches.filter((w) => String(w.batchId || "").trim() === b && w.packageRole !== "member");
  const perWatch = items.length ? round2(total / items.length) : 0;
  $("bs-preview").textContent = `${items.length} cost entries in Batch #${b} → ${formatHKD(perWatch)} intl shipping each.`;
}

async function handleApplyBatchSplit(e) {
  e.preventDefault();
  const b = $("bs-batch").value;
  const total = parseFloat($("bs-total-intl").value) || 0;
  const newStatus = $("bs-new-status").value;
  const items = state.watches.filter((w) => String(w.batchId || "").trim() === b && w.packageRole !== "member");
  if (!items.length) return;

  const share = round2(total / items.length);
  try {
    const watchChanges = items.map((w) => {
      const before = cloneDoc(w);
      const oldIntl = Number(w.intlShipping) || 0;
      const newTotal = round2((Number(w.totalCost) || 0) - oldIntl + share);
      const after = { ...cloneDoc(w), intlShipping: share, totalCost: newTotal, manualTotalCost: newTotal };
      if (w.lifecycleStatus === "Sold") after.netProfit = round2((Number(w.salesPrice) || 0) - newTotal);
      else if (newStatus) after.lifecycleStatus = newStatus;
      return { id: w.id, before, after };
    });
    await commitTrackedChange({
      actionType: "Batch Ship Split",
      summary: `Split ${formatHKD(total)} intl shipping across ${items.length} entries in Batch #${b}`,
      watchChanges,
      customDiffs: [
        { field: "intlShipping", label: `Batch #${b}`, before: `${items.length} entries`, after: `${formatHKD(share)} each${newStatus ? ` · ${newStatus}` : ""}` }
      ]
    });
    closeModal("batch-split-modal", true);
    toast(`Split ${formatHKD(total)} across ${items.length} entries in Batch #${b} (${formatHKD(share)} each).`, "success");
  } catch (err) {
    toast(`Batch split failed: ${err.message}`, "error");
  }
}

// ==================== BAND & BEZEL MODAL ====================
function openPartModal(partId = null) {
  $("part-form").reset();
  if (partId) {
    const p = state.parts.find((x) => x.id === partId);
    if (!p) return;
    $("part-modal-title").textContent = "Edit Band & Bezel";
    $("pf-id").value = p.id;
    $("pf-batch").value = p.batchId || "";
    $("pf-date").value = p.purchaseDate || "";
    $("pf-name").value = p.name || "";
    $("pf-proxy").value = p.proxyService || "";
    $("pf-status").value = p.status || "In Stock";
    $("pf-foreign").value = p.foreignPrice || "";
    $("pf-curr").value = p.foreignCurrency || "HKD";
    $("pf-fx").value = p.fxRate || "";
    $("pf-total").value = p.totalCost || "";
    $("pf-sales").value = p.salesPrice || "";
    $("pf-linked-watch").value = p.linkedWatchModel || "";
    $("pf-url").value = p.proxyUrl || "";
    $("btn-delete-part").classList.remove("hidden");
  } else {
    $("part-modal-title").textContent = "Add Band & Bezel";
    $("pf-id").value = "";
    $("pf-date").value = todayISO();
    $("pf-status").value = "In Stock";
    $("btn-delete-part").classList.add("hidden");
  }
  openModal("part-modal");
}

function recalcPartFx() {
  const f = parseFloat($("pf-foreign").value) || 0;
  const t = parseFloat($("pf-total").value) || 0;
  const c = $("pf-curr").value;
  if (c === "HKD") $("pf-fx").value = "1";
  else if (f > 0 && t > 0) $("pf-fx").value = round5(t / f).toFixed(5);
}

async function handleSavePart(e) {
  e.preventDefault();
  const id = $("pf-id").value.trim();
  const totalCost = parseFloat($("pf-total").value) || 0;
  const salesPrice = parseFloat($("pf-sales").value) || 0;
  let status = $("pf-status").value;
  if (salesPrice > 0 && status !== "Sold") status = "Sold";

  const foreignPrice = parseFloat($("pf-foreign").value) || 0;
  const foreignCurrency = $("pf-curr").value;
  const fxRate = foreignCurrency === "HKD" ? 1 : foreignPrice > 0 && totalCost > 0 ? round5(totalCost / foreignPrice) : parseFloat($("pf-fx").value) || 0;

  const payload = {
    batchId: $("pf-batch").value.trim().replace(/^#/, ""),
    purchaseDate: $("pf-date").value,
    name: $("pf-name").value.trim(),
    proxyService: $("pf-proxy").value,
    status,
    foreignPrice,
    foreignCurrency,
    fxRate,
    qty: 1,
    totalCost,
    salesPrice,
    netProfit: status === "Sold" ? round2(salesPrice - totalCost) : null,
    linkedWatchModel: $("pf-linked-watch").value.trim(),
    proxyUrl: $("pf-url").value.trim()
  };

  try {
    if (id) {
      const existing = state.parts.find((x) => x.id === id);
      const before = existing ? cloneDoc(existing) : null;
      const after = { ...(existing ? cloneDoc(existing) : { id }), ...payload };
      await commitTrackedChange({
        actionType: "Watch Add/Edit",
        summary: `Updated part ${payload.name || id}`,
        partChanges: [{ id, before, after }]
      });
      toast("Part updated.", "success");
    } else {
      const newId = `bb_${Date.now()}`;
      const maxSort = Math.max(0, ...state.parts.map((x) => Number(x.sortOrder) || 0));
      const fullDoc = { id: newId, sortOrder: maxSort + 1, ...payload };
      await commitTrackedChange({
        actionType: "Watch Add/Edit",
        summary: `Added part ${payload.name || newId}`,
        partChanges: [{ id: newId, before: null, after: fullDoc }]
      });
      toast("Part added.", "success");
    }
    closeModal("part-modal", true);
  } catch (err) {
    toast(`Save failed: ${err.message}`, "error");
  }
}

// ==================== HOVER PREVIEW & MULTI-PHOTO GALLERY LIGHTBOX ====================
function showHoverPreview(imgEl, clientX, clientY) {
  if (window.innerWidth < 768) return;
  const full = imgEl.dataset.full || imgEl.src;
  if (!full) return;
  const box = $("hover-preview");
  $("hover-preview-img").src = full;
  $("hover-preview-caption").textContent = imgEl.dataset.caption || "";
  box.classList.remove("hidden");
  positionFloatingCard(box, clientX, clientY - 120, 320, 320);
}

function hideAllHoverCards() {
  $("hover-preview").classList.add("hidden");
  $("note-hover-card").classList.add("hidden");
  $("cost-hover-card").classList.add("hidden");
}

function openWatchGallery(watchId, startIdx = 0) {
  const w = state.watches.find((x) => x.id === watchId);
  if (!w) return;
  const photos = getWatchPhotos(w);
  state.lightboxState = {
    watchId: w.id,
    photos,
    index: photos.length ? Math.max(0, Math.min(startIdx, photos.length - 1)) : 0,
    title: w.model || w.orderId || "(Blank Model)",
    sub: `#${w.batchId || "—"} · ${formatHKD(w.totalCost)}`
  };
  $("lightbox-status").textContent = "";
  hideAllHoverCards();
  renderLightbox();
  $("lightbox").classList.remove("hidden");
}

function openLightbox(src, title, sub) {
  if (!src) return;
  state.lightboxState = {
    watchId: null,
    photos: [src],
    index: 0,
    title: title || "",
    sub: sub || ""
  };
  $("lightbox-status").textContent = "";
  hideAllHoverCards();
  renderLightbox();
  $("lightbox").classList.remove("hidden");
}

function stepLightbox(delta) {
  const lb = state.lightboxState;
  if (!lb.photos.length || lb.photos.length <= 1) return;
  lb.index = (lb.index + delta + lb.photos.length) % lb.photos.length;
  renderLightbox();
}

function renderLightbox() {
  const lb = state.lightboxState;
  let w = null;
  if (lb.watchId) {
    w = state.watches.find((x) => x.id === lb.watchId);
    if (!w) {
      $("lightbox").classList.add("hidden");
      return;
    }
    lb.photos = getWatchPhotos(w);
    lb.title = w.model || w.orderId || "(Blank Model)";
    lb.sub = `#${w.batchId || "—"} · ${formatHKD(w.totalCost)}`;
    if (lb.index >= lb.photos.length) lb.index = Math.max(0, lb.photos.length - 1);
  }

  const count = lb.photos.length;
  const hasMulti = count > 1;
  const img = $("lightbox-img");
  const raw = $("lightbox-open-raw");
  const counter = $("lightbox-counter");
  const thumbs = $("lightbox-thumbs");
  const actions = $("lightbox-gallery-actions");

  $("lightbox-title").textContent = lb.title || "";
  $("lightbox-sub").textContent = lb.sub || "";

  if (count === 0) {
    img.src = "";
    img.classList.add("hidden");
    raw.classList.add("hidden");
    counter.classList.add("hidden");
    $("lightbox-prev").classList.add("hidden");
    $("lightbox-next").classList.add("hidden");
    thumbs.classList.add("hidden");
    thumbs.innerHTML = "";
    $("lightbox-set-cover").disabled = true;
    $("lightbox-del-photo").disabled = true;
    if (lb.watchId && !$("lightbox-status").textContent) {
      $("lightbox-status").textContent = "No photos yet — upload, paste (Ctrl+V), or fetch from link below.";
    }
  } else {
    const curUrl = lb.photos[lb.index];
    img.src = getPhotoUrl(curUrl, "full");
    img.classList.remove("hidden");
    raw.href = curUrl;
    raw.classList.remove("hidden");
    $("lightbox-prev").classList.toggle("hidden", !hasMulti);
    $("lightbox-next").classList.toggle("hidden", !hasMulti);
    counter.classList.toggle("hidden", !hasMulti);
    if (hasMulti) counter.textContent = `${lb.index + 1} / ${count}`;
    thumbs.classList.toggle("hidden", !hasMulti);
    thumbs.innerHTML = hasMulti
      ? lb.photos
          .map(
            (u, i) =>
              `<img class="lightbox-thumb ${i === lb.index ? "active" : ""}" data-lb-idx="${i}" src="${escHtml(getPhotoUrl(u, "thumb"))}" alt="Photo ${i + 1}" />`
          )
          .join("")
      : "";
    $("lightbox-set-cover").disabled = lb.index === 0;
    $("lightbox-del-photo").disabled = false;
  }

  actions.classList.toggle("hidden", !lb.watchId);
}

// ==================== HISTORY (CHANGE LOG & BACKUP / RESTORE) ====================
function renderHistoryView() {
  const meta = $("backup-summary-meta");
  if (meta) {
    meta.textContent = `${state.watches.length} watches · ${state.parts.length} B&B · ${state.changeLogs.length} logs`;
  }

  const typeFilter = (state.logFilters.type || "").trim();
  const q = (state.logFilters.search || "").trim().toLowerCase();
  const filtered = state.changeLogs.filter((log) => {
    if (typeFilter && log.actionType !== typeFilter) return false;
    if (q) {
      const diffTxt = (log.diffs || []).map((d) => `${d.label || ""} ${d.before || ""} ${d.after || ""}`).join(" ");
      const hay = `${log.actionType || ""} ${log.summary || ""} ${diffTxt}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  $("log-count-meta").textContent = `Showing ${filtered.length} of ${state.changeLogs.length}`;
  const list = $("log-list");
  if (!filtered.length) {
    list.innerHTML = `<div style="padding:22px; text-align:center; color:var(--ink-muted); font-size:12.5px;">${state.changeLogs.length ? "No logs match your current filter." : "No recorded changes yet — edits, status flips, imports, and photo syncs will appear here."}</div>`;
    return;
  }

  list.innerHTML = filtered
    .map((log) => {
      const dt = log.timestamp ? new Date(log.timestamp) : null;
      const tsLabel =
        dt && !Number.isNaN(dt.getTime())
          ? dt.toLocaleString("en-HK", { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" })
          : "";
      const diffsHTML = (log.diffs || [])
        .slice(0, 8)
        .map(
          (d) =>
            `<span class="diff-pill"><strong>${escHtml(d.label || d.field || "")}</strong>: <span class="diff-old">${escHtml(d.before ?? "—")}</span> → <span class="diff-new">${escHtml(d.after ?? "—")}</span></span>`
        )
        .join("");

      return `
        <div class="changelog-item">
          <div class="changelog-head">
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <span class="chip chip-blue" style="font-size:10px;">${escHtml(log.actionType || "Edit")}</span>
              <span class="mono" style="font-size:11px; color:var(--ink-muted);">${escHtml(tsLabel)}</span>
            </div>
            ${
              log.canRevert && Array.isArray(log.beforeDocs) && log.beforeDocs.length
                ? `<button type="button" class="btn btn-xs" data-revert-log="${escHtml(log.id)}">↩ Revert</button>`
                : ""
            }
          </div>
          <div class="changelog-summary">${escHtml(log.summary || "")}</div>
          ${diffsHTML ? `<div class="changelog-diffs">${diffsHTML}</div>` : ""}
        </div>
      `;
    })
    .join("");
}

function checkDeepLinkHash() {
  const m = window.location.hash.match(/#watch=([a-zA-Z0-9_-]+)/);
  if (m && state.watches.some((w) => w.id === m[1])) openWatchModal(m[1]);
}

function closeDrawer() {
  state.activeDrawer = null;
  ["analytics", "history"].forEach((name) => {
    const el = $(`drawer-${name}`);
    if (el) el.classList.add("hidden");
  });
  ["btn-open-analytics", "btn-open-history"].forEach((id) => {
    const btn = $(id);
    if (btn) btn.classList.remove("active");
  });
  document.querySelectorAll("[data-open-drawer]").forEach((btn) => btn.classList.remove("active"));
}

function openDrawer(name) {
  if (!["analytics", "history"].includes(name)) return;
  closeDrawer();
  state.activeDrawer = name;
  const el = $(`drawer-${name}`);
  if (el) el.classList.remove("hidden");
  const iconBtn = $(`btn-open-${name}`);
  if (iconBtn) iconBtn.classList.add("active");
  document.querySelectorAll(`[data-open-drawer="${name}"]`).forEach((btn) => btn.classList.add("active"));
  if (name === "analytics") renderAnalyticsView();
  if (name === "history") renderHistoryView();
}

function toggleDrawer(name) {
  if (state.activeDrawer === name) closeDrawer();
  else openDrawer(name);
}

function switchTab(tabName) {
  if (tabName === "analytics" || tabName === "history") {
    return openDrawer(tabName);
  }
  closeDrawer();
  state.activeTab = tabName;
  ["watches", "parts", "labels", "settings"].forEach((t) => {
    const el = $(`view-${t}`);
    if (el) el.classList.toggle("hidden", t !== tabName);
  });
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  if (tabName === "labels") renderLabelsView();
  if (tabName === "settings") {
    renderCloudinaryUsageUI();
    if (state.settings.listingFetcherUrl && !state.cloudinaryLiveUsage && !state.cloudinaryLiveLoading) {
      refreshLiveCloudinaryUsage({ silent: true });
    }
  }
}

// ==================== GALLERY, BACKUP & CLIPBOARD HELPERS ====================
async function appendPhotosToWatch(watchId, rawUrls = [], rawBytes = {}, actionLabel = "Added photos", extraPatch = {}) {
  const w = state.watches.find((x) => x.id === watchId);
  if (!w) return 0;

  let urls = [...new Set((rawUrls || []).map((u) => upgradeYahooPhotoUrl(String(u || "").trim())).filter(Boolean))];
  const bytesMap = { ...(rawBytes || {}) };

  const shouldCloudSync = isCloudinaryConfigured(state.settings) && urls.some((u) => isExternalPhotoUrl(u));
  if (shouldCloudSync) {
    try {
      const sRes = await syncPhotosListToCloudinary(urls, state.settings, { includeGithub: false });
      urls = sRes.photos;
      Object.assign(bytesMap, sRes.bytesByUrl || {});
    } catch (err) {
      console.warn("Auto Cloudinary sync skipped:", err);
    }
  }

  const existing = getWatchPhotos(w);
  const merged = [...new Set([...existing, ...urls])];
  const addedCount = merged.length - existing.length;
  const hasExtra = extraPatch && Object.keys(extraPatch).length > 0;
  if (!addedCount && !hasExtra) return 0;

  const before = cloneDoc(w);
  const after = {
    ...cloneDoc(w),
    ...extraPatch,
    photos: merged,
    photoUrl: merged[0] || "",
    photoBytes: { ...(w.photoBytes || {}), ...bytesMap }
  };

  await commitTrackedChange({
    actionType: "Photo Sync",
    summary: `${actionLabel} (${w.model || w.orderId || "watch"}: ${merged.length} photo${merged.length === 1 ? "" : "s"})`,
    watchChanges: [{ id: w.id, before, after }],
    customDiffs: [{ field: "photos", label: "Gallery", before: `${existing.length} photo(s)`, after: `${merged.length} photo(s)` }]
  });
  if (state.lightboxState.watchId === watchId && !$("lightbox").classList.contains("hidden")) {
    state.lightboxState.index = addedCount > 0 ? existing.length : state.lightboxState.index;
    renderLightbox();
  }
  return addedCount;
}

function downloadFullBackup(prefix = "watch-list-backup") {
  const payload = buildFullBackupPayload({
    watches: state.watches,
    parts: state.parts,
    settings: state.settings,
    changeLogs: state.changeLogs
  });
  exportToJSON(payload, `${prefix}-${todayISO()}.json`);
  return payload;
}

async function applyClipToWatchModal(clip, opts = {}) {
  const isMetaOnly = Boolean(opts.metaOnly);
  const forceDate = Boolean(opts.forceDate);
  let applied = 0;
  if (clip.purchaseDate && (forceDate || !$("wf-date").value || $("wf-date").value === todayISO())) {
    $("wf-date").value = clip.purchaseDate;
    applied += 1;
  }
  if (clip.title && clip.title !== $("wf-listing-title").value.trim()) {
    $("wf-listing-title").value = clip.title;
    applied += 1;
  }
  const effectiveModel =
    (clip.model && !isPlaceholderModel(clip.model, $("wf-order-id").value) ? clip.model : "") ||
    extractModelFromTitle(clip.title || $("wf-listing-title").value || "");
  if (effectiveModel && isPlaceholderModel($("wf-model").value, $("wf-order-id").value)) {
    $("wf-model").value = effectiveModel;
    applied += 1;
  }
  if (clip.orderId && !$("wf-order-id").value.trim()) {
    $("wf-order-id").value = clip.orderId;
    applied += 1;
  }

  if (isMetaOnly) {
    const parts = [];
    if (clip.purchaseDate) parts.push(`Date ${clip.purchaseDate}`);
    if (effectiveModel) parts.push(`Model ${effectiveModel}`);
    $("wf-upload-status").textContent = parts.length
      ? `Updated ${parts.join(" · ")} (0 photo uploads)`
      : "Listing fetched — no Date or Model found.";
    if (applied) state.watchFormDirty = true;
    return applied;
  }

  let photos = [...new Set((clip.photos || []).map((u) => upgradeYahooPhotoUrl(String(u || "").trim())).filter(Boolean))];
  if (photos.length) {
    if (isCloudinaryConfigured(state.settings) && photos.some((u) => isExternalPhotoUrl(u))) {
      $("wf-upload-status").textContent = `Syncing ${photos.length} photo(s) to Cloudinary...`;
      const sRes = await syncPhotosListToCloudinary(photos, state.settings, { includeGithub: false });
      photos = sRes.photos;
      Object.assign(state.watchModalPhotoBytes, sRes.bytesByUrl || {});
    }
    const prevLen = state.watchModalPhotos.length;
    state.watchModalPhotos = [...new Set([...state.watchModalPhotos, ...photos])];
    renderWatchModalPhotosStrip();
    applied += state.watchModalPhotos.length - prevLen;
    $("wf-upload-status").textContent = `Added ${photos.length} photo(s)${clip.purchaseDate ? ` · Date ${clip.purchaseDate}` : ""}${clip.model ? ` · ${clip.model}` : ""}!`;
  }
  state.watchFormDirty = true;
  return applied;
}

// ==================== EVENT WIRING ====================
function wireEvents() {
  $("btn-google-signin").addEventListener("click", handleSignIn);
  $("btn-signout").addEventListener("click", () => signOut(auth));
  $("btn-theme-toggle").addEventListener("click", toggleTheme);
  $("btn-theme-palette").addEventListener("click", (e) => openThemePopover(e.currentTarget));
  $("btn-close-theme-popover").addEventListener("click", () => $("theme-popover").classList.add("hidden"));
  $("tp-light-presets").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tp-light]");
    if (!btn) return;
    state.themePalette.lightPreset = btn.dataset.tpLight;
    state.themePalette.lightTopbar = "";
    state.themePalette.lightThead = "";
    state.themePalette.lightSurface = "";
    state.themePalette.lightRowAlt = "";
    state.themePalette.lightBtn = "";
    state.themePalette.lightAccent = "";
    localStorage.setItem("wl_theme_palette_v1", JSON.stringify(state.themePalette));
    applyTheme("light");
    renderThemePopover();
  });
  $("tp-dark-presets").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tp-dark]");
    if (!btn) return;
    state.themePalette.darkPreset = btn.dataset.tpDark;
    state.themePalette.darkTopbar = "";
    state.themePalette.darkThead = "";
    state.themePalette.darkSurface = "";
    state.themePalette.darkRowAlt = "";
    state.themePalette.darkBtn = "";
    state.themePalette.darkAccent = "";
    localStorage.setItem("wl_theme_palette_v1", JSON.stringify(state.themePalette));
    applyTheme("dark");
    renderThemePopover();
  });
  [
    ["tp-topbar-color", "lightTopbar", "darkTopbar"],
    ["tp-thead-color", "lightThead", "darkThead"],
    ["tp-surface-color", "lightSurface", "darkSurface"],
    ["tp-rowalt-color", "lightRowAlt", "darkRowAlt"],
    ["tp-btn-color", "lightBtn", "darkBtn"],
    ["tp-accent-color", "lightAccent", "darkAccent"]
  ].forEach(([elId, lightKey, darkKey]) => {
    $(elId)?.addEventListener("input", (e) => {
      const mode = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
      state.themePalette[mode === "dark" ? darkKey : lightKey] = e.target.value;
      localStorage.setItem("wl_theme_palette_v1", JSON.stringify(state.themePalette));
      applyThemePalette();
    });
  });
  $("tp-font-family")?.addEventListener("change", (e) => {
    state.themePalette.fontFamily = e.target.value || "jakarta";
    localStorage.setItem("wl_theme_palette_v1", JSON.stringify(state.themePalette));
    applyThemePalette();
  });
  $("tp-font-size-group")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-font-size]");
    if (!btn) return;
    state.themePalette.fontSize = btn.dataset.fontSize || "m";
    localStorage.setItem("wl_theme_palette_v1", JSON.stringify(state.themePalette));
    applyThemePalette();
  });
  $("btn-tp-reset").addEventListener("click", () => {
    const mode = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    if (mode === "dark") {
      state.themePalette.darkPreset = DEFAULT_THEME_PALETTE.darkPreset;
      state.themePalette.darkTopbar = "";
      state.themePalette.darkThead = "";
      state.themePalette.darkSurface = "";
      state.themePalette.darkRowAlt = "";
      state.themePalette.darkBtn = "";
      state.themePalette.darkAccent = "";
    } else {
      state.themePalette.lightPreset = DEFAULT_THEME_PALETTE.lightPreset;
      state.themePalette.lightTopbar = "";
      state.themePalette.lightThead = "";
      state.themePalette.lightSurface = "";
      state.themePalette.lightRowAlt = "";
      state.themePalette.lightBtn = "";
      state.themePalette.lightAccent = "";
    }
    state.themePalette.fontFamily = DEFAULT_THEME_PALETTE.fontFamily;
    state.themePalette.fontSize = DEFAULT_THEME_PALETTE.fontSize;
    localStorage.setItem("wl_theme_palette_v1", JSON.stringify(state.themePalette));
    applyThemePalette();
    renderThemePopover();
    toast("Reset theme colors & font to default.", "info");
  });
  $("btn-tp-save").addEventListener("click", async () => {
    try {
      const uiThemeConfig = { ...state.themePalette };
      const before = cloneDoc(state.settings);
      const after = { ...cloneDoc(state.settings), uiThemeConfig };
      localStorage.setItem("wl_theme_palette_v1", JSON.stringify(uiThemeConfig));
      await commitTrackedChange({
        actionType: "Settings",
        summary: "Updated Theme & Color Studio palette",
        settingsChange: { before, after }
      });
      $("theme-popover").classList.add("hidden");
      toast("Theme colors saved & synced!", "success");
    } catch (err) {
      toast(`Failed to save theme: ${err.message}`, "error");
    }
  });

  // Topbar Undo / Redo
  $("btn-undo").addEventListener("click", performUndo);
  $("btn-redo").addEventListener("click", performRedo);

  // Unlock search inputs ONLY when user intentionally interacts (blocks password manager autofill!)
  ["wl-search", "parts-search", "log-search"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    const unlock = () => el.removeAttribute("readonly");
    el.addEventListener("pointerdown", unlock);
    el.addEventListener("focus", unlock);
  });

  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // Modals ONLY close via explicit Cancel / X button — NEVER on accidental backdrop click!
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });

  // Track unsaved edits inside watch-form
  $("watch-form").addEventListener("input", () => {
    state.watchFormDirty = true;
  });

  // Topbar & Hero CTAs
  $("btn-add-watch").addEventListener("click", () => openWatchModal(null));
  $("btn-add-part").addEventListener("click", () => openPartModal(null));
  $("btn-open-batch-split").addEventListener("click", () => openBatchSplitModal(""));
  $("btn-open-bulk").addEventListener("click", openBulkModal);
  $("btn-open-analytics").addEventListener("click", () => toggleDrawer("analytics"));
  $("btn-open-history").addEventListener("click", () => toggleDrawer("history"));
  $("app-version-badge").addEventListener("click", () => toggleDrawer("history"));
  document.querySelectorAll("[data-open-drawer]").forEach((btn) => {
    btn.addEventListener("click", () => toggleDrawer(btn.dataset.openDrawer));
  });
  document.querySelectorAll("[data-close-drawer]").forEach((btn) => {
    btn.addEventListener("click", () => closeDrawer());
  });
  ["drawer-analytics", "drawer-history"].forEach((id) => {
    const el = $(id);
    if (el) {
      el.addEventListener("click", (e) => {
        if (e.target === el) closeDrawer();
      });
    }
  });
  $("btn-hero-print-latest").addEventListener("click", () => {
    const latest = getSortedBatchList()[0];
    if (!latest) return toast("No watches yet.", "info");
    loadBatchIntoLabels(latest);
  });

  // Watch filters
  $("wl-search").addEventListener("input", (e) => {
    state.filters.search = e.target.value;
    state.filters.page = 1;
    renderWatchesView();
  });
  ["wl-filter-batch", "wl-filter-status", "wl-filter-proxy", "wl-filter-condition", "wl-filter-color", "wl-sort"].forEach((id) => {
    $(id).addEventListener("change", () => {
      state.filters.batch = $("wl-filter-batch").value;
      state.filters.status = $("wl-filter-status").value;
      state.filters.proxy = $("wl-filter-proxy").value;
      state.filters.condition = $("wl-filter-condition").value;
      state.filters.color = $("wl-filter-color").value;
      state.filters.sort = $("wl-sort").value;
      state.filters.page = 1;
      renderWatchesView();
    });
  });
  $("wl-group-batches").addEventListener("change", (e) => {
    state.groupByBatch = e.target.checked;
    state.filters.page = 1;
    renderWatchesView();
  });

  // Compact vs Detailed price columns toggle
  $("btn-cols-compact").addEventListener("click", () => {
    state.columnsMode = "compact";
    localStorage.setItem("wl_cols_mode", "compact");
    $("btn-cols-compact").classList.add("active");
    $("btn-cols-detailed").classList.remove("active");
    renderWatchesView();
  });
  $("btn-cols-detailed").addEventListener("click", () => {
    state.columnsMode = "detailed";
    localStorage.setItem("wl_cols_mode", "detailed");
    $("btn-cols-detailed").classList.add("active");
    $("btn-cols-compact").classList.remove("active");
    renderWatchesView();
  });

  // Row density, Scroll Box, Expand/Collapse All Batches & Column Resizing
  [
    ["btn-rows-compact", "compact"],
    ["btn-rows-normal", "normal"],
    ["btn-rows-expand", "expand"]
  ].forEach(([btnId, mode]) => {
    $(btnId).addEventListener("click", () => {
      state.rowDensity = mode;
      localStorage.setItem("wl_row_density", mode);
      applyTableLayoutPreferences();
    });
  });
  $("btn-toggle-scroll-rows").addEventListener("click", () => {
    state.scrollBoxMode = !state.scrollBoxMode;
    localStorage.setItem("wl_scroll_box", state.scrollBoxMode ? "1" : "0");
    applyTableLayoutPreferences();
  });
  $("btn-toggle-all-batches").addEventListener("click", () => {
    const allBatches = getSortedBatchList();
    if (!allBatches.length) return;
    const allCollapsed = allBatches.every((b) => state.collapsedBatches.has(b));
    if (allCollapsed) state.collapsedBatches.clear();
    else allBatches.forEach((b) => state.collapsedBatches.add(b));
    renderWatchesView();
    applyTableLayoutPreferences();
  });
  $("btn-reset-col-widths").addEventListener("click", () => {
    const modeKey = state.columnsMode === "detailed" ? "detailed" : "compact";
    state.colWidths[modeKey] = {};
    saveColWidths();
    renderTableHeader();
    toast("Reset column widths to defaults.", "info");
  });
  initColumnResizing();

  $("btn-reset-filters").addEventListener("click", () => {
    state.filters = { ...state.filters, search: "", batch: "", status: "", proxy: "", condition: "", color: "", sort: "batch-desc", page: 1 };
    $("wl-search").value = "";
    $("wl-filter-batch").value = "";
    $("wl-filter-status").value = "";
    $("wl-filter-proxy").value = "";
    $("wl-filter-condition").value = "";
    $("wl-filter-color").value = "";
    $("wl-sort").value = "batch-desc";
    renderWatchesView();
  });

  $("btn-queue-filtered").addEventListener("click", () => {
    const filtered = getFilteredWatches();
    if (filtered.length > 90 && !confirm(`Add all ${filtered.length} filtered watches to Print Labels queue?`)) return;
    const set = new Set(state.labelQueue);
    filtered.forEach((w) => set.add(w.id));
    state.labelQueue = [...set];
    renderAll();
    switchTab("labels");
    toast(`Loaded ${filtered.length} watches into Print Labels.`, "success");
  });

  $("btn-view-table").addEventListener("click", () => {
    state.viewMode = "table";
    state.filters.page = 1;
    $("btn-view-table").classList.add("active");
    $("btn-view-grid").classList.remove("active");
    renderWatchesView();
  });
  $("btn-view-grid").addEventListener("click", () => {
    state.viewMode = "grid";
    state.filters.page = 1;
    $("btn-view-grid").classList.add("active");
    $("btn-view-table").classList.remove("active");
    renderWatchesView();
  });

  // Delegated clicks on Watch List (Row Checkbox Shift+Click, Gallery, Batch actions, pagination, inline editing, popovers)
  $("view-watches").addEventListener("click", (e) => {
    const rowCb = e.target.closest(".row-select-cb");
    if (rowCb) {
      const id = rowCb.dataset.rowSelect;
      const shouldSelect = rowCb.checked;
      if (e.shiftKey && state.lastCheckedWatchId && state.lastCheckedWatchId !== id) {
        const allCbs = [...document.querySelectorAll("#wl-tbody .row-select-cb")];
        const idxA = allCbs.findIndex((cb) => cb.dataset.rowSelect === state.lastCheckedWatchId);
        const idxB = allCbs.findIndex((cb) => cb.dataset.rowSelect === id);
        if (idxA >= 0 && idxB >= 0) {
          const [start, end] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
          for (let i = start; i <= end; i++) {
            const rid = allCbs[i].dataset.rowSelect;
            if (shouldSelect) state.selectedWatchIds.add(rid);
            else state.selectedWatchIds.delete(rid);
          }
        }
      } else {
        if (shouldSelect) state.selectedWatchIds.add(id);
        else state.selectedWatchIds.delete(id);
      }
      state.lastCheckedWatchId = id;
      updateSelectionUI();
      return;
    }

    const toggleBatch = e.target.closest("[data-toggle-batch]");
    if (toggleBatch) {
      const b = toggleBatch.dataset.toggleBatch;
      if (state.collapsedBatches.has(b)) state.collapsedBatches.delete(b);
      else state.collapsedBatches.add(b);
      renderWatchesView();
      return;
    }

    const batchPrint = e.target.closest("[data-batch-print]");
    if (batchPrint) return loadBatchIntoLabels(batchPrint.dataset.batchPrint);

    const batchSplit = e.target.closest("[data-batch-split]");
    if (batchSplit) return openBatchSplitModal(batchSplit.dataset.batchSplit);

    const batchAdd = e.target.closest("[data-batch-add]");
    if (batchAdd) return openWatchModal(null, batchAdd.dataset.batchAdd);

    const openNote = e.target.closest("[data-open-note]");
    if (openNote) return openNotePopover(openNote.dataset.openNote, openNote);

    const openChips = e.target.closest("[data-open-chips]");
    if (openChips) return openChipPopover(openChips.dataset.openChips, openChips);

    const openCost = e.target.closest("[data-open-cost]");
    if (openCost) return openCostPopover(openCost.dataset.openCost, openCost);

    const inlineCell = e.target.closest("[data-inline-edit]");
    if (inlineCell) return startInlineEdit(inlineCell);

    const editBtn = e.target.closest("[data-edit-watch]");
    if (editBtn) return openWatchModal(editBtn.dataset.editWatch);

    const sellBtn = e.target.closest("[data-sell-watch]");
    if (sellBtn) return openSellModal(sellBtn.dataset.sellWatch);

    const labelBtn = e.target.closest("[data-toggle-label]");
    if (labelBtn) {
      const id = labelBtn.dataset.toggleLabel;
      state.labelQueue = state.labelQueue.includes(id) ? state.labelQueue.filter((x) => x !== id) : [...state.labelQueue, id];
      $("badge-labels").textContent = state.labelQueue.length;
      renderWatchesView();
      return;
    }

    const jumpBtn = e.target.closest("[data-page-jump]");
    if (jumpBtn) {
      state.filters.page = Number(jumpBtn.dataset.pageJump) || 1;
      renderWatchesView();
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const navBtn = e.target.closest("[data-page-nav]");
    if (navBtn) {
      state.filters.page += navBtn.dataset.pageNav === "next" ? 1 : -1;
      renderWatchesView();
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const galleryTrigger = e.target.closest("[data-gallery-watch]");
    if (galleryTrigger) {
      return openWatchGallery(galleryTrigger.dataset.galleryWatch, 0);
    }
  });

  // Delegated changes on Watch List (Select All, Per-Batch Checkbox, inline Status dropdown, Page Size selector)
  $("view-watches").addEventListener("change", async (e) => {
    const master = e.target.closest("#wl-select-all");
    if (master) {
      document.querySelectorAll("#wl-tbody .row-select-cb").forEach((cb) => {
        const id = cb.dataset.rowSelect;
        if (master.checked) state.selectedWatchIds.add(id);
        else state.selectedWatchIds.delete(id);
      });
      updateSelectionUI();
      return;
    }

    const batchCb = e.target.closest(".batch-select-cb");
    if (batchCb) {
      const b = batchCb.dataset.batchSelect;
      state.watches
        .filter((w) => (String(w.batchId || "Unassigned").trim() || "Unassigned") === b)
        .forEach((w) => {
          if (batchCb.checked) state.selectedWatchIds.add(w.id);
          else state.selectedWatchIds.delete(w.id);
        });
      updateSelectionUI();
      return;
    }

    const sizeSel = e.target.closest("[data-page-size-select]");
    if (sizeSel) {
      const val = sizeSel.value === "all" ? "all" : Number(sizeSel.value);
      const isBatchPaging = state.viewMode === "table" && state.groupByBatch;
      if (isBatchPaging) state.filters.batchesPerPage = val;
      else state.filters.itemsPerPage = val;
      state.filters.page = 1;
      renderWatchesView();
      return;
    }

    const sel = e.target.closest("[data-inline-status]");
    if (!sel) return;
    const id = sel.dataset.inlineStatus;
    const newStatus = sel.value;
    const w = state.watches.find((x) => x.id === id);
    if (!w) return;
    if (newStatus === "Sold" && !Number(w.salesPrice)) {
      sel.value = w.lifecycleStatus || "In Stock";
      return openSellModal(id);
    }
    if (newStatus === w.lifecycleStatus) return;
    try {
      const before = cloneDoc(w);
      const after = { ...cloneDoc(w), lifecycleStatus: newStatus };
      await commitTrackedChange({
        actionType: "Status Change",
        summary: `${w.model || w.orderId || "Watch"} → ${newStatus}`,
        watchChanges: [{ id, before, after }]
      });
      toast(`${w.model || w.orderId || "Watch"} → ${newStatus}`, "success");
    } catch (err) {
      sel.value = w.lifecycleStatus || "In Stock";
      toast(`Status update failed: ${err.message}`, "error");
    }
  });

  // Floating Bulk Action Bar
  $("btn-bulk-clear-sel").addEventListener("click", () => {
    state.selectedWatchIds.clear();
    state.lastCheckedWatchId = null;
    updateSelectionUI();
  });
  $("btn-bulk-apply-status").addEventListener("click", async () => {
    const newStatus = $("bulk-quick-status").value;
    const targets = state.watches.filter((w) => state.selectedWatchIds.has(w.id) && w.lifecycleStatus !== newStatus);
    if (!targets.length) return toast(`Selected watches are already "${newStatus}".`, "info");
    if (newStatus === "Sold" && targets.some((w) => !Number(w.salesPrice))) {
      if (!confirm(`Some selected watches don't have a Sales Price yet. Still flip ${targets.length} watch(es) to "Sold"?`)) return;
    }
    try {
      const watchChanges = targets.map((w) => {
        const before = cloneDoc(w);
        const after = { ...cloneDoc(w), lifecycleStatus: newStatus };
        if (newStatus === "Sold") {
          after.netProfit = round2((Number(after.salesPrice) || 0) - (Number(after.totalCost) || 0));
        }
        return { id: w.id, before, after };
      });
      await commitTrackedChange({
        actionType: "Status Change",
        summary: `Bulk status → ${newStatus} (${watchChanges.length} watch${watchChanges.length === 1 ? "" : "es"})`,
        watchChanges,
        customDiffs: [{ field: "lifecycleStatus", label: "Status", before: `${watchChanges.length} watches`, after: newStatus }]
      });
      toast(`Updated ${watchChanges.length} watch(es) → ${newStatus}.`, "success");
    } catch (err) {
      toast(`Bulk status update failed: ${err.message}`, "error");
    }
  });
  $("btn-open-bulk-edit").addEventListener("click", openBulkEditModal);
  $("btn-bulk-labels").addEventListener("click", () => {
    const ids = [...state.selectedWatchIds];
    if (!ids.length) return;
    const set = new Set(state.labelQueue);
    ids.forEach((id) => set.add(id));
    state.labelQueue = [...set];
    renderLabelsView();
    switchTab("labels");
    toast(`Added ${ids.length} selected watch(es) to Print Labels.`, "success");
  });
  $("btn-bulk-fetch-meta").addEventListener("click", (e) => {
    const targets = state.watches.filter((w) => state.selectedWatchIds.has(w.id));
    handleFetchDetailsForWatches(targets, null, { triggerBtn: e.currentTarget, mode: "meta" });
  });
  $("btn-bulk-fetch-details").addEventListener("click", (e) => {
    const targets = state.watches.filter((w) => state.selectedWatchIds.has(w.id));
    handleFetchDetailsForWatches(targets, null, { triggerBtn: e.currentTarget, mode: "all" });
  });
  $("btn-bulk-sync-photos").addEventListener("click", (e) => {
    const targets = state.watches.filter((w) => state.selectedWatchIds.has(w.id));
    handleSyncPhotosToCloudinary(targets, false, null, { triggerBtn: e.currentTarget });
  });
  $("btn-bulk-delete").addEventListener("click", async () => {
    const targets = state.watches.filter((w) => state.selectedWatchIds.has(w.id));
    if (!targets.length) return;
    const autoDel = state.settings.autoDeleteCloudinaryPhotos !== false && Boolean((state.settings.listingFetcherUrl || "").trim());
    const { publicIds, sharedCount } = findUnsharedCloudinaryPublicIds(targets, state.watches, state.parts);
    const cloudNote = autoDel && publicIds.length
      ? `\n\n☁ ${publicIds.length} unshared Cloudinary photo(s) will also be deleted${sharedCount ? ` (${sharedCount} shared photo(s) preserved)` : ""}.`
      : "";
    if (!confirm(`Delete ${targets.length} selected watch(es)?\n\nYou can undo this with Ctrl+Z.${cloudNote}`)) return;
    const snapshotBefore = [...state.watches];
    try {
      await commitTrackedChange({
        actionType: "Watch Delete",
        summary: `Deleted ${targets.length} selected watch(es)`,
        watchChanges: targets.map((w) => ({ id: w.id, before: cloneDoc(w), after: null }))
      });
      state.selectedWatchIds.clear();
      state.lastCheckedWatchId = null;
      updateSelectionUI();
      const cloudRes = await maybeDeleteUnsharedCloudinaryPhotos(targets, snapshotBefore);
      if (cloudRes.deletedCount > 0) {
        toast(`Deleted ${targets.length} watch(es) & ${cloudRes.deletedCount} unshared Cloudinary photo(s)!`, "success");
      } else if (cloudRes.errors?.length) {
        toast(`Deleted ${targets.length} watch(es) (Cloudinary cleanup skipped: ${cloudRes.errors[0]}).`, "info");
      } else {
        toast(`Deleted ${targets.length} watch(es) (Ctrl+Z to undo).`, "info");
      }
    } catch (err) {
      toast(`Bulk delete failed: ${err.message}`, "error");
    }
  });

  // Bulk Edit Modal
  $("be-cond-picker").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cond-tag]");
    if (!btn) return;
    const tag = btn.dataset.condTag;
    if (state.beSelectedConditions.has(tag)) state.beSelectedConditions.delete(tag);
    else state.beSelectedConditions.add(tag);
    btn.classList.toggle("selected", state.beSelectedConditions.has(tag));
    $("be-chk-conds").checked = true;
  });
  $("be-color-picker").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-color-hex]");
    if (!btn) return;
    state.beSelectedColor = btn.dataset.colorHex;
    document.querySelectorAll("#be-color-picker [data-color-hex]").forEach((b) => {
      b.classList.toggle("selected", b.dataset.colorHex.toLowerCase() === state.beSelectedColor.toLowerCase());
    });
    $("be-chk-color").checked = true;
  });
  const autoCheckBulkEditRow = (e) => {
    if (e.target.closest(".be-check-label")) return;
    const row = e.target.closest(".be-field-row");
    const chk = row?.querySelector('.be-check-label input[type="checkbox"]');
    if (chk) chk.checked = true;
  };
  $("bulk-edit-form").addEventListener("input", autoCheckBulkEditRow);
  $("bulk-edit-form").addEventListener("change", autoCheckBulkEditRow);
  $("bulk-edit-form").addEventListener("submit", handleApplyBulkEdit);

  // Inline Chip Popover
  $("chip-popover-list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cond-tag]");
    if (!btn) return;
    const tag = btn.dataset.condTag;
    if (state.popoverConditions.has(tag)) state.popoverConditions.delete(tag);
    else state.popoverConditions.add(tag);
    btn.classList.toggle("selected", state.popoverConditions.has(tag));
    $("cp-others-wrap")?.classList.toggle("hidden", !state.popoverConditions.has("Others"));
    if (tag === "Others" && state.popoverConditions.has("Others")) {
      $("cp-others-text")?.focus();
    }
  });
  const applyChipPopoverOthers = () => {
    const txt = ($("cp-others-text")?.value || "").trim();
    if (!txt) return;
    state.popoverConditions.delete("Others");
    state.popoverConditions.add(`Others: ${txt}`);
    if ($("cp-others-text")) $("cp-others-text").value = "";
    $("cp-others-wrap")?.classList.add("hidden");
    rebuildConditionPickers();
  };
  $("btn-cp-apply-others")?.addEventListener("click", applyChipPopoverOthers);
  $("cp-others-text")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      applyChipPopoverOthers();
    }
  });
  $("btn-close-chip-popover").addEventListener("click", () => $("chip-popover").classList.add("hidden"));
  $("btn-save-chip-popover").addEventListener("click", async () => {
    const id = state.popoverWatchId;
    const w = state.watches.find((x) => x.id === id);
    if (!w) return;
    const pendingOthers = ($("cp-others-text")?.value || "").trim();
    if (state.popoverConditions.has("Others") && pendingOthers) {
      state.popoverConditions.delete("Others");
      state.popoverConditions.add(`Others: ${pendingOthers}`);
    }
    const conditions = [...state.popoverConditions];
    try {
      await commitTrackedChange({
        actionType: "Inline Edit",
        summary: `Updated condition chips for ${w.model || w.orderId || "watch"}`,
        watchChanges: [{ id, before: cloneDoc(w), after: { ...cloneDoc(w), conditions } }]
      });
      $("chip-popover").classList.add("hidden");
      toast(`Updated condition chips for ${w.model || w.orderId || "watch"}`, "success");
    } catch (err) {
      toast(`Failed to save chips: ${err.message}`, "error");
    }
  });

  // Inline Note & Custom Mod Popover
  $("np-part-group")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-np-part]");
    if (!btn) return;
    state.npModState.part = btn.dataset.npPart || "";
    if (!state.npModState.part) {
      state.npModState.colorHex = "";
      state.npModState.colorName = "";
      state.npModState.transparent = false;
    }
    syncNotePopoverModUI();
  });
  $("np-transparent")?.addEventListener("change", (e) => {
    state.npModState.transparent = Boolean(e.target.checked);
    if (state.npModState.transparent && !state.npModState.part) {
      state.npModState.part = "bezel";
    }
    syncNotePopoverModUI();
  });
  $("np-color-picker")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-np-color-hex]");
    if (!btn) return;
    state.npModState.colorHex = btn.dataset.npColorHex || "";
    state.npModState.colorName = btn.dataset.npColorLabel || "";
    if (state.npModState.colorHex && !state.npModState.part) {
      state.npModState.part = "bezel";
    }
    syncNotePopoverModUI();
  });
  $("np-custom-color")?.addEventListener("input", (e) => {
    const hex = e.target.value;
    state.npModState.colorHex = hex === "#ffffff" ? "" : hex;
    if (state.npModState.colorHex) {
      const match = getEffectiveColorPresets().find((p) => p.hex.toLowerCase() === state.npModState.colorHex.toLowerCase());
      state.npModState.colorName = match ? match.label : "Custom";
      if (!state.npModState.part) state.npModState.part = "bezel";
    } else {
      state.npModState.colorName = "";
    }
    syncNotePopoverModUI();
  });
  $("np-mod-extra")?.addEventListener("input", (e) => {
    state.npModState.extraNote = e.target.value;
    syncNotePopoverModUI();
  });
  $("btn-close-note-popover").addEventListener("click", () => $("note-popover").classList.add("hidden"));
  $("btn-save-note-popover").addEventListener("click", async () => {
    const id = state.notePopoverWatchId;
    const w = state.watches.find((x) => x.id === id);
    if (!w) return;
    const orderId = $("np-order-id").value.trim();
    const listingTitle = $("np-listing-title").value.trim();
    const labelNotes = $("np-notes").value.trim();
    const cellNote = [orderId, labelNotes].filter(Boolean).join("\n");
    const m = state.npModState;
    const modNote = buildCustomModLabel(m);
    const modPatch = {
      customPart: m.part || "",
      customColor: m.colorHex || "",
      customColorName: m.colorName || "",
      customTransparent: Boolean(m.transparent),
      customExtraNote: (m.extraNote || "").trim(),
      modNote
    };
    try {
      await commitTrackedChange({
        actionType: "Inline Edit",
        summary: `Updated details & mod for ${w.model || orderId || "watch"}`,
        watchChanges: [{ id, before: cloneDoc(w), after: { ...cloneDoc(w), orderId, listingTitle, labelNotes, cellNote, ...modPatch } }]
      });
      $("note-popover").classList.add("hidden");
      toast(`Saved details & mod for ${w.model || orderId || "watch"}`, "success");
    } catch (err) {
      toast(`Failed to save details: ${err.message}`, "error");
    }
  });

  // Inline Cost Breakdown Popover
  const saveCostPopover = async () => {
    const id = state.costPopoverWatchId;
    const w = state.watches.find((x) => x.id === id);
    if (!w) return;
    const vals = getCostPopoverValues();
    const calc = computeWatchCosts({ ...w, ...vals, useManualTotal: false });
    const patch = {
      ...vals,
      fxRate: calc.fxRate,
      unitPriceHKD: calc.unitPriceHKD,
      totalCost: calc.totalCost,
      useManualTotal: false,
      netProfit: calc.netProfit
    };
    try {
      await commitTrackedChange({
        actionType: "Inline Edit",
        summary: `Updated cost breakdown for ${w.model || w.orderId || "watch"}`,
        watchChanges: [{ id, before: cloneDoc(w), after: { ...cloneDoc(w), ...patch } }]
      });
      $("cost-popover").classList.add("hidden");
      toast(`Saved cost breakdown for ${w.model || w.orderId || "watch"}`, "success");
    } catch (err) {
      toast(`Failed to save costs: ${err.message}`, "error");
    }
  };
  $("btn-close-cost-popover").addEventListener("click", () => $("cost-popover").classList.add("hidden"));
  $("btn-cancel-cost-popover").addEventListener("click", () => $("cost-popover").classList.add("hidden"));
  $("cost-popover").addEventListener("input", updateCostPopoverPreview);
  $("cost-popover").addEventListener("change", updateCostPopoverPreview);
  $("cost-popover").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      saveCostPopover();
    }
  });
  $("btn-save-cost-popover").addEventListener("click", saveCostPopover);

  // Watch Modal 3-Tab Switcher & Custom Bezel/Band/Transparent Builder
  $("wf-modal-tabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-wf-tab]");
    if (!btn) return;
    switchWatchModalTab(btn.dataset.wfTab || "core");
  });
  $("wf-part-group")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-mod-part]");
    if (!btn) return;
    state.wfModState.part = btn.dataset.modPart || "";
    if (!state.wfModState.part) {
      state.wfModState.colorHex = "";
      state.wfModState.colorName = "";
      state.wfModState.transparent = false;
    }
    state.watchFormDirty = true;
    syncColorPickerUI();
  });
  $("wf-custom-transparent")?.addEventListener("change", (e) => {
    state.wfModState.transparent = Boolean(e.target.checked);
    if (state.wfModState.transparent && !state.wfModState.part) {
      state.wfModState.part = "bezel";
    }
    state.watchFormDirty = true;
    syncColorPickerUI();
  });
  $("wf-mod-note")?.addEventListener("input", (e) => {
    state.wfModState.extraNote = e.target.value;
    state.watchFormDirty = true;
    syncColorPickerUI();
  });
  $("wf-color-picker").addEventListener("click", async (e) => {
    const delBtn = e.target.closest("[data-del-color-hex]");
    if (delBtn) {
      e.stopPropagation();
      const delHex = (delBtn.dataset.delColorHex || "").toLowerCase();
      const delLabel = (delBtn.dataset.delColorLabel || "").toLowerCase();
      if (!confirm(`Remove saved custom color "${delBtn.dataset.delColorLabel}"?`)) return;
      const cur = Array.isArray(state.settings.customColorPresets) ? state.settings.customColorPresets : [];
      const next = cur.filter((p) => !((p.hex || "").toLowerCase() === delHex && (p.label || "").toLowerCase() === delLabel));
      try {
        await saveCustomColorPresets(next);
        toast(`Removed color preset "${delBtn.dataset.delColorLabel}"`, "info");
      } catch (err) {
        toast(`Failed to remove color preset: ${err.message}`, "error");
      }
      return;
    }
    const btn = e.target.closest("[data-color-hex]");
    if (!btn) return;
    state.wfModState.colorHex = btn.dataset.colorHex || "";
    state.wfModState.colorName = btn.dataset.colorLabel || "";
    if (state.wfModState.colorHex && !state.wfModState.part) {
      state.wfModState.part = "bezel";
    }
    state.watchFormDirty = true;
    syncColorPickerUI();
  });
  $("wf-custom-color").addEventListener("input", (e) => {
    const hex = e.target.value;
    state.wfModState.colorHex = hex === "#ffffff" ? "" : hex;
    if (state.wfModState.colorHex) {
      const typedName = ($("wf-new-color-name")?.value || "").trim();
      const match = getEffectiveColorPresets().find((p) => p.hex.toLowerCase() === state.wfModState.colorHex.toLowerCase());
      state.wfModState.colorName = typedName || (match ? match.label : "Custom");
      if (!state.wfModState.part) state.wfModState.part = "bezel";
    } else {
      state.wfModState.colorName = "";
    }
    state.watchFormDirty = true;
    syncColorPickerUI();
  });
  $("btn-wf-save-color")?.addEventListener("click", async () => {
    const hex = ($("wf-custom-color")?.value || "").trim();
    const label = ($("wf-new-color-name")?.value || "").trim();
    if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return toast("Pick a valid color first.", "info");
    if (!label) {
      $("wf-new-color-name")?.focus();
      return toast("Enter a name for this custom color (e.g. Teal, Neon Pink).", "info");
    }
    const cur = Array.isArray(state.settings.customColorPresets) ? [...state.settings.customColorPresets] : [];
    const exists = getEffectiveColorPresets().some((p) => p.label.toLowerCase() === label.toLowerCase() && p.hex.toLowerCase() === hex.toLowerCase());
    if (!exists) cur.push({ hex, label });
    state.wfModState.colorHex = hex;
    state.wfModState.colorName = label;
    if (!state.wfModState.part) state.wfModState.part = "bezel";
    state.watchFormDirty = true;
    try {
      await saveCustomColorPresets(cur);
      if ($("wf-new-color-name")) $("wf-new-color-name").value = "";
      toast(`Saved custom color "${label}"!`, "success");
    } catch (err) {
      toast(`Failed to save custom color: ${err.message}`, "error");
    }
  });

  // Unified Hover Cards (Photo Zoom, Order ID & Remarks Note Card, Cost Breakdown Card)
  document.addEventListener("mousemove", (e) => {
    const thumb = e.target.closest(".watch-thumb");
    if (thumb) {
      $("note-hover-card").classList.add("hidden");
      $("cost-hover-card").classList.add("hidden");
      return showHoverPreview(thumb, e.clientX, e.clientY);
    }
    $("hover-preview").classList.add("hidden");

    const noteTarget = e.target.closest("[data-note-hover]");
    if (noteTarget && !noteTarget.querySelector("input")) {
      $("cost-hover-card").classList.add("hidden");
      return showNoteHoverCard(noteTarget.dataset.noteHover, e.clientX, e.clientY);
    }
    $("note-hover-card").classList.add("hidden");

    const costTarget = e.target.closest("[data-cost-hover]");
    if (costTarget && !costTarget.querySelector("input") && $("cost-popover").classList.contains("hidden")) {
      return showCostHoverCard(costTarget.dataset.costHover, e.clientX, e.clientY);
    }
    $("cost-hover-card").classList.add("hidden");
  });

  // Highlight all sibling rows sharing the same order/lot curly bracket ({) on hover
  $("wl-tbody").addEventListener("mouseover", (e) => {
    const tr = e.target.closest("tr[data-og-key]");
    const key = tr ? tr.dataset.ogKey : "";
    $("wl-tbody").querySelectorAll("tr.og-group-hover").forEach((el) => {
      if (el.dataset.ogKey !== key) el.classList.remove("og-group-hover");
    });
    if (key) {
      $("wl-tbody").querySelectorAll("tr[data-og-key]").forEach((el) => {
        if (el.dataset.ogKey === key) el.classList.add("og-group-hover");
      });
    }
  });
  $("wl-tbody").addEventListener("mouseleave", () => {
    $("wl-tbody").querySelectorAll("tr.og-group-hover").forEach((el) => el.classList.remove("og-group-hover"));
  });

  // Multi-Photo Gallery Lightbox & Global Keyboard Shortcuts
  $("lightbox-close").addEventListener("click", () => $("lightbox").classList.add("hidden"));
  $("lightbox").addEventListener("click", (e) => {
    if (e.target === $("lightbox")) $("lightbox").classList.add("hidden");
  });
  $("lightbox-prev").addEventListener("click", () => stepLightbox(-1));
  $("lightbox-next").addEventListener("click", () => stepLightbox(1));
  $("lightbox-thumbs").addEventListener("click", (e) => {
    const thumb = e.target.closest("[data-lb-idx]");
    if (!thumb) return;
    state.lightboxState.index = Number(thumb.dataset.lbIdx) || 0;
    renderLightbox();
  });
  $("lightbox-set-cover").addEventListener("click", async () => {
    const lb = state.lightboxState;
    if (!lb.watchId || lb.index <= 0) return;
    const w = state.watches.find((x) => x.id === lb.watchId);
    if (!w) return;
    const photos = getWatchPhotos(w);
    if (lb.index >= photos.length) return;
    const [picked] = photos.splice(lb.index, 1);
    photos.unshift(picked);
    try {
      await commitTrackedChange({
        actionType: "Photo Sync",
        summary: `Set cover photo for ${w.model || w.orderId || "watch"}`,
        watchChanges: [{ id: w.id, before: cloneDoc(w), after: { ...cloneDoc(w), photos, photoUrl: photos[0] || "" } }],
        customDiffs: [{ field: "photoUrl", label: "Cover", before: `Photo #${lb.index + 1}`, after: "Set as #1 Cover" }]
      });
      lb.index = 0;
      renderLightbox();
      toast("Updated cover photo.", "success");
    } catch (err) {
      toast(`Failed to set cover: ${err.message}`, "error");
    }
  });
  $("lightbox-add-file").addEventListener("change", async (e) => {
    const files = [...(e.target.files || [])];
    const watchId = state.lightboxState.watchId;
    if (!files.length || !watchId) return;
    try {
      const urls = [];
      const bytesMap = {};
      for (let i = 0; i < files.length; i++) {
        $("lightbox-status").textContent = `Uploading ${i + 1}/${files.length}...`;
        const res = await uploadWatchPhoto(files[i], state.settings, (m) => ($("lightbox-status").textContent = m));
        urls.push(res.url);
        if (res.bytes) bytesMap[res.url] = res.bytes;
      }
      const added = await appendPhotosToWatch(watchId, urls, bytesMap, `Uploaded ${urls.length} photo(s)`);
      $("lightbox-status").textContent = `Added ${added} photo(s) to gallery!`;
      toast(`Added ${added} photo(s)!`, "success");
    } catch (err) {
      $("lightbox-status").textContent = `Error: ${err.message}`;
      toast(`Upload failed: ${err.message}`, "error");
    } finally {
      e.target.value = "";
    }
  });
  $("lightbox-paste-btn").addEventListener("click", async () => {
    const watchId = state.lightboxState.watchId;
    if (!watchId) return;
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = prompt("Paste photo URLs or Option 6A Bookmarklet JSON:") || "";
    }
    if (!text.trim()) return;
    const clip = extractPhotosFromClipboard("", text, upgradeYahooPhotoUrl);
    if (!clip.photos.length) return toast("No image URLs or Bookmarklet JSON found in clipboard.", "info");
    const w = state.watches.find((x) => x.id === watchId);
    const extraPatch = {};
    if (w && clip.isClip) {
      if (clip.purchaseDate && clip.purchaseDate !== w.purchaseDate) extraPatch.purchaseDate = clip.purchaseDate;
      if (clip.title && !w.listingTitle) extraPatch.listingTitle = clip.title;
      if (clip.model && !(w.model || "").trim()) extraPatch.model = clip.model;
    }
    $("lightbox-status").textContent = `Importing ${clip.photos.length} photo(s)...`;
    try {
      const added = await appendPhotosToWatch(watchId, clip.photos, {}, "Pasted photos", extraPatch);
      $("lightbox-status").textContent = `Added ${added} photo(s)${extraPatch.purchaseDate ? ` · Date ${extraPatch.purchaseDate}` : ""}!`;
      toast(`Added ${added} photo(s) to gallery!`, "success");
    } catch (err) {
      $("lightbox-status").textContent = `Paste failed: ${err.message}`;
      toast(err.message, "error");
    }
  });
  $("lightbox-fetch-photos").addEventListener("click", async (e) => {
    const watchId = state.lightboxState.watchId;
    const w = state.watches.find((x) => x.id === watchId);
    if (!w) return;
    await handleFetchDetailsForWatches([w], $("lightbox-status"), { triggerBtn: e.currentTarget, mode: "all", forcePhotos: true });
    renderLightbox();
  });
  $("lightbox-del-photo").addEventListener("click", async () => {
    const lb = state.lightboxState;
    if (!lb.watchId) return;
    const w = state.watches.find((x) => x.id === lb.watchId);
    if (!w) return;
    const photos = getWatchPhotos(w);
    if (!photos.length || lb.index >= photos.length) return;
    if (!confirm(`Remove photo #${lb.index + 1} from ${w.model || w.orderId || "this watch"}?`)) return;
    const removedUrl = photos[lb.index];
    photos.splice(lb.index, 1);
    const nextBytes = { ...(w.photoBytes || {}) };
    delete nextBytes[removedUrl];
    try {
      await commitTrackedChange({
        actionType: "Photo Sync",
        summary: `Removed photo from ${w.model || w.orderId || "watch"}`,
        watchChanges: [{ id: w.id, before: cloneDoc(w), after: { ...cloneDoc(w), photos, photoUrl: photos[0] || "", photoBytes: nextBytes } }],
        customDiffs: [{ field: "photos", label: "Gallery", before: `${photos.length + 1} photo(s)`, after: `${photos.length} photo(s)` }]
      });
      if (lb.index >= photos.length) lb.index = Math.max(0, photos.length - 1);
      renderLightbox();
      toast("Photo removed (Ctrl+Z to undo).", "info");
    } catch (err) {
      toast(`Failed to remove photo: ${err.message}`, "error");
    }
  });

  // Document Paste handler for Watch Modal & Gallery Lightbox
  document.addEventListener("paste", async (e) => {
    const lbOpen = !$("lightbox").classList.contains("hidden") && Boolean(state.lightboxState.watchId);
    const wfOpen = !$("watch-modal").classList.contains("hidden");
    if (!lbOpen && !wfOpen) return;

    const plainText = e.clipboardData?.getData("text/plain") || "";
    const htmlStr = e.clipboardData?.getData("text/html") || "";
    const isBookmarklet = plainText.includes("__watchListClip");
    const ae = document.activeElement;
    const inEditable =
      ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT" || ae.isContentEditable);
    if (inEditable && !isBookmarklet) return;

    const imageFiles = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
    if (imageFiles.length) {
      e.preventDefault();
      const targetStatus = lbOpen ? $("lightbox-status") : $("wf-upload-status");
      try {
        const urls = [];
        const bytesMap = {};
        for (const f of imageFiles) {
          targetStatus.textContent = "Uploading pasted image...";
          const res = await uploadWatchPhoto(f, state.settings, (m) => (targetStatus.textContent = m));
          urls.push(res.url);
          if (res.bytes) bytesMap[res.url] = res.bytes;
        }
        if (lbOpen) {
          const added = await appendPhotosToWatch(state.lightboxState.watchId, urls, bytesMap, "Pasted image");
          targetStatus.textContent = `Added ${added} pasted image(s)!`;
        } else {
          state.watchModalPhotos = [...new Set([...state.watchModalPhotos, ...urls])];
          Object.assign(state.watchModalPhotoBytes, bytesMap);
          renderWatchModalPhotosStrip();
          state.watchFormDirty = true;
          targetStatus.textContent = `Added ${urls.length} pasted image(s)!`;
        }
        toast(`Added ${urls.length} pasted image(s)!`, "success");
      } catch (err) {
        targetStatus.textContent = `Error: ${err.message}`;
        toast(err.message, "error");
      }
      return;
    }

    const clip = extractPhotosFromClipboard(htmlStr, plainText, upgradeYahooPhotoUrl);
    if (!clip.isClip && !clip.photos.length) return;
    e.preventDefault();
    if (lbOpen) {
      const watchId = state.lightboxState.watchId;
      const w = state.watches.find((x) => x.id === watchId);
      const extraPatch = {};
      if (w && clip.isClip) {
        if (clip.purchaseDate && clip.purchaseDate !== w.purchaseDate) extraPatch.purchaseDate = clip.purchaseDate;
        if (clip.title && !w.listingTitle) extraPatch.listingTitle = clip.title;
        if (clip.model && !(w.model || "").trim()) extraPatch.model = clip.model;
      }
      $("lightbox-status").textContent = `Importing ${clip.photos.length} photo(s)...`;
      const added = await appendPhotosToWatch(watchId, clip.photos, {}, "Pasted listing photos", extraPatch);
      $("lightbox-status").textContent = `Added ${added} photo(s)${extraPatch.purchaseDate ? ` · Date ${extraPatch.purchaseDate}` : ""}!`;
      toast(`Added ${added} photo(s)!`, "success");
    } else if (wfOpen) {
      const added = await applyClipToWatchModal(clip);
      toast(`Applied ${added} item(s) from clipboard!`, "success");
    }
  });

  // Global Keyboard Shortcuts (Lightbox arrows, Escape for popovers/lightbox, Ctrl/Cmd+Z & Ctrl/Cmd+Y)
  document.addEventListener("keydown", (e) => {
    const lbVisible = !$("lightbox").classList.contains("hidden");
    if (lbVisible && e.key === "ArrowLeft") {
      e.preventDefault();
      return stepLightbox(-1);
    }
    if (lbVisible && e.key === "ArrowRight") {
      e.preventDefault();
      return stepLightbox(1);
    }
    if (e.key === "Escape") {
      $("lightbox").classList.add("hidden");
      $("chip-popover").classList.add("hidden");
      $("note-popover").classList.add("hidden");
      $("cost-popover").classList.add("hidden");
      $("bk-split-popover").classList.add("hidden");
      $("theme-popover")?.classList.add("hidden");
      if (state.activeDrawer) closeDrawer();
      return;
    }

    if (e.ctrlKey || e.metaKey) {
      const ae = document.activeElement;
      const inEditable =
        ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT" || ae.isContentEditable);
      if (inEditable) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        performUndo();
      } else if (key === "y" || (key === "z" && e.shiftKey)) {
        e.preventDefault();
        performRedo();
      }
    }
  });

  // Bulk Batch Import Modal events
  $("bk-proxy").addEventListener("change", () => {
    delete $("bk-paste-zone").dataset.hasPasted;
    updateBulkPlatformUI();
  });

  $("bk-auto-shared").addEventListener("change", () => {
    const shared = refreshBulkSharedSplits();
    renderBulkStagingTable();
    if (shared.groupCount > 0) {
      $("bk-status-msg").textContent = $("bk-auto-shared").checked
        ? `Auto-split ${shared.groupCount} shared HK# order${shared.groupCount > 1 ? "s" : ""} (${shared.affectedRows} watches · Local/Fee equal, Disc proportional).`
        : `Showing raw unsplit values for ${shared.groupCount} shared HK# order${shared.groupCount > 1 ? "s" : ""}.`;
    }
  });

  $("btn-bk-fetch-meta").addEventListener("click", () => handleBulkFetchAll("meta"));
  $("btn-bk-fetch-all").addEventListener("click", () => handleBulkFetchAll("all"));

  $("bk-paste-zone").addEventListener("paste", (e) => {
    e.preventDefault();
    const htmlStr = e.clipboardData?.getData("text/html") || "";
    const plainText = e.clipboardData?.getData("text/plain") || "";

    // Check Option 6A Bookmarklet JSON clip FIRST
    const clip = extractPhotosFromClipboard(htmlStr, plainText, upgradeYahooPhotoUrl);
    if (clip.isClip) {
      applyClipToBulkRows(clip);
      return;
    }

    const { platform, items: parsed } = parseBulkPastedTableWithMeta(htmlStr, plainText, $("bk-proxy").value);
    updateBulkPlatformUI(platform);
    const zone = $("bk-paste-zone");
    zone.dataset.hasPasted = "1";
    zone.scrollTop = 0;
    zone.innerHTML = BULK_PASTE_HINTS[platform] || BULK_PASTE_HINTS.funbid;
    delete zone.dataset.hasPasted;

    if (!parsed.length) {
      const msg =
        platform === "buyee"
          ? "Buyee table detected — custom Buyee column format isn't configured yet. Share a Buyee sample and we'll add it, or upload a screenshot/PDF via AI."
          : "Could not detect rows — try selecting the whole Funbid table including prices.";
      $("bk-status-msg").textContent = msg;
      return toast(platform === "buyee" ? "Buyee table format not configured yet." : "No rows detected in pasted content.", "error");
    }
    state.bulkRows.push(...parsed);
    const shared = refreshBulkSharedSplits();
    const linkCount = parsed.filter((r) => Boolean(r.proxyUrl)).length;
    const sharedNote =
      shared.groupCount > 0 && $("bk-auto-shared").checked
        ? ` · Auto-split ${shared.groupCount} shared HK# order${shared.groupCount > 1 ? "s" : ""} (${shared.affectedRows} watches)`
        : "";
    $("bk-status-msg").textContent = `Parsed ${parsed.length} watches (${platform.toUpperCase()} · ${linkCount} links captured)${sharedNote}!`;
    recalculateBulkIntlSplit();
    toast(`Extracted ${parsed.length} watches (${linkCount} links)${sharedNote}!`, "success");
  });

  $("bk-file-input").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const geminiKey = localStorage.getItem("wl_gemini_api_key") || "";
    try {
      const parsed = await runBulkFileExtract(file, geminiKey, (msg) => ($("bk-status-msg").textContent = msg));
      if (!parsed.length) throw new Error("No watch rows extracted.");
      state.bulkRows.push(...parsed);
      const shared = refreshBulkSharedSplits();
      const sharedNote =
        shared.groupCount > 0 && $("bk-auto-shared").checked
          ? ` · Auto-split ${shared.groupCount} shared HK# order${shared.groupCount > 1 ? "s" : ""} (${shared.affectedRows} watches)`
          : "";
      $("bk-status-msg").textContent = `Extracted ${parsed.length} watches${sharedNote}!`;
      recalculateBulkIntlSplit();
      toast(`Extracted ${parsed.length} watches from ${file.name}${sharedNote}!`, "success");
    } catch (err) {
      $("bk-status-msg").textContent = err.message;
      toast(err.message, "error");
    } finally {
      e.target.value = "";
    }
  });

  $("btn-bk-add-row").addEventListener("click", () => {
    state.bulkRows.push({
      photoUrl: "", photos: [], orderId: "", model: "", purchaseDate: $("bk-date").value || todayISO(),
      weightKg: 0, foreignCurrency: "JPY", foreignPrice: 0,
      unitPriceHKD: 0, fxRate: 0, serviceFee: 15.6, serviceFeeCurrency: "HKD", tax: 0,
      localShipping: 0, intlShipping: 0, discount: 0, totalCost: 15.6, proxyUrl: "",
      itemGrade: "Pre-Owned", conditions: ["Watch Only", "Used Condition"], labelNotes: ""
    });
    renderBulkStagingTable();
  });
  $("btn-bk-clear").addEventListener("click", () => {
    state.bulkRows = [];
    $("bk-split-popover").classList.add("hidden");
    renderBulkStagingTable();
  });
  $("btn-bk-recalc-intl").addEventListener("click", recalculateBulkIntlSplit);
  const syncBulkRowEdit = (e) => {
    const inp = e.target.closest("[data-bk-field]");
    if (!inp) return;
    const tr = inp.closest("[data-bk-idx]");
    if (!tr) return;
    const idx = Number(tr.dataset.bkIdx);
    const field = inp.dataset.bkField;
    state.bulkRows[idx][field] = inp.type === "number" ? parseFloat(inp.value) || 0 : inp.value;
    recalcSingleBulkRow(state.bulkRows[idx]);
    const fxCell = tr.querySelector(".bk-fx-cell");
    const totCell = tr.querySelector(".bk-total-cell");
    if (fxCell) fxCell.textContent = state.bulkRows[idx].fxRate ? state.bulkRows[idx].fxRate.toFixed(5) : "—";
    if (totCell) totCell.textContent = formatHKD(state.bulkRows[idx].totalCost);
    updateBulkTotalsBar();
  };
  $("bk-tbody").addEventListener("input", syncBulkRowEdit);
  $("bk-tbody").addEventListener("change", syncBulkRowEdit);
  $("bk-tbody").addEventListener("click", (e) => {
    const splitBtn = e.target.closest("[data-bk-split]");
    if (splitBtn) {
      return openBulkSplitPopover(Number(splitBtn.dataset.bkSplit), splitBtn);
    }
    const del = e.target.closest("[data-bk-del]");
    if (!del) return;
    const idx = Number(del.dataset.bkDel);
    const removed = state.bulkRows[idx];
    state.bulkRows.splice(idx, 1);
    if (removed?.splitGroupId) {
      const remSibs = state.bulkRows.filter((r) => r.splitGroupId === removed.splitGroupId);
      if (remSibs.length === 1) {
        delete remSibs[0].splitGroupId;
        delete remSibs[0].splitCount;
        delete remSibs[0].splitIndex;
        delete remSibs[0]._splitOrigin;
      } else {
        remSibs.forEach((s, k) => {
          s.splitCount = remSibs.length;
          s.splitIndex = k + 1;
        });
      }
    }
    refreshBulkSharedSplits();
    $("bk-split-popover").classList.add("hidden");
    renderBulkStagingTable();
  });

  // Bulk Row Multi-Watch Split Popover events
  $("btn-close-bk-split").addEventListener("click", () => $("bk-split-popover").classList.add("hidden"));
  $("bk-split-popover").addEventListener("click", (e) => {
    const qBtn = e.target.closest("[data-bk-split-n]");
    if (!qBtn) return;
    splitBulkRow(state.bkSplitPopoverIdx, Number(qBtn.dataset.bkSplitN));
  });
  $("btn-bk-split-apply").addEventListener("click", () => {
    splitBulkRow(state.bkSplitPopoverIdx, Number($("bk-split-custom").value));
  });
  $("bk-split-custom").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      splitBulkRow(state.bkSplitPopoverIdx, Number($("bk-split-custom").value));
    }
  });
  $("btn-bk-unsplit").addEventListener("click", () => unsplitBulkRow(state.bkSplitPopoverIdx));

  $("btn-bk-commit").addEventListener("click", handleBulkCommit);

  // Watch form interactions (Condition Chips + Tag Manager + Others)
  $("wf-condition-picker").addEventListener("click", async (e) => {
    const delBtn = e.target.closest("[data-remove-tag]");
    if (delBtn) {
      e.stopPropagation();
      const rmTag = delBtn.dataset.removeTag;
      if (!confirm(`Remove condition tag "${rmTag}" from your tag list?`)) return;
      const next = getEffectiveConditionTags().filter((t) => t.tag !== rmTag);
      state.selectedConditions.delete(rmTag);
      try {
        await saveCustomConditionTags(next);
        toast(`Removed tag "${rmTag}"`, "info");
      } catch (err) {
        toast(`Failed to remove tag: ${err.message}`, "error");
      }
      return;
    }
    const btn = e.target.closest("[data-cond-tag]");
    if (!btn) return;
    const tag = btn.dataset.condTag;
    if (state.selectedConditions.has(tag)) state.selectedConditions.delete(tag);
    else state.selectedConditions.add(tag);
    state.watchFormDirty = true;
    syncConditionChipsUI();
    if (tag === "Others" && state.selectedConditions.has("Others")) {
      $("wf-others-text")?.focus();
    }
  });
  $("wf-condition-picker").addEventListener("dblclick", async (e) => {
    if (!state.tagManageMode) return;
    const btn = e.target.closest("[data-cond-tag]");
    if (!btn) return;
    const oldTag = btn.dataset.condTag;
    const newTag = prompt(`Rename condition tag "${oldTag}" to:`, oldTag);
    if (!newTag || !newTag.trim() || newTag.trim() === oldTag) return;
    const cleanNew = newTag.trim();
    const tags = getEffectiveConditionTags();
    if (tags.some((t) => t.tag.toLowerCase() === cleanNew.toLowerCase() && t.tag !== oldTag)) {
      return toast(`Tag "${cleanNew}" already exists.`, "info");
    }
    const next = tags.map((t) => (t.tag === oldTag ? { ...t, tag: cleanNew } : t));
    if (state.selectedConditions.has(oldTag)) {
      state.selectedConditions.delete(oldTag);
      state.selectedConditions.add(cleanNew);
    }
    try {
      await saveCustomConditionTags(next);
      toast(`Renamed tag to "${cleanNew}"`, "success");
    } catch (err) {
      toast(`Rename failed: ${err.message}`, "error");
    }
  });
  $("btn-toggle-manage-tags")?.addEventListener("click", () => {
    state.tagManageMode = !state.tagManageMode;
    $("wf-tag-manager")?.classList.toggle("hidden", !state.tagManageMode);
    $("btn-toggle-manage-tags")?.classList.toggle("is-active", state.tagManageMode);
    rebuildConditionPickers();
  });
  const addCustomConditionTag = async () => {
    const tag = ($("wf-new-tag-name")?.value || "").trim();
    const color = $("wf-new-tag-color")?.value || "blue";
    if (!tag) {
      $("wf-new-tag-name")?.focus();
      return toast("Enter a tag name first.", "info");
    }
    const tags = getEffectiveConditionTags();
    if (tags.some((t) => t.tag.toLowerCase() === tag.toLowerCase())) {
      return toast(`Tag "${tag}" already exists.`, "info");
    }
    const next = [...tags, { tag, color }];
    state.selectedConditions.add(tag);
    state.watchFormDirty = true;
    try {
      await saveCustomConditionTags(next);
      if ($("wf-new-tag-name")) $("wf-new-tag-name").value = "";
      toast(`Added condition tag "${tag}"!`, "success");
    } catch (err) {
      toast(`Failed to add tag: ${err.message}`, "error");
    }
  };
  $("btn-wf-add-tag")?.addEventListener("click", addCustomConditionTag);
  $("wf-new-tag-name")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addCustomConditionTag();
    }
  });
  $("btn-wf-reset-tags")?.addEventListener("click", async () => {
    if (!confirm("Reset condition tags back to the built-in default list?")) return;
    try {
      await saveCustomConditionTags(null);
      toast("Condition tags restored to defaults.", "info");
    } catch (err) {
      toast(`Reset failed: ${err.message}`, "error");
    }
  });
  const applyWatchModalOthers = () => {
    const txt = ($("wf-others-text")?.value || "").trim();
    if (!txt) return;
    state.selectedConditions.delete("Others");
    state.selectedConditions.add(`Others: ${txt}`);
    if ($("wf-others-text")) $("wf-others-text").value = "";
    state.watchFormDirty = true;
    syncConditionChipsUI();
  };
  $("btn-wf-apply-others")?.addEventListener("click", applyWatchModalOthers);
  $("wf-others-text")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      applyWatchModalOthers();
    }
  });
  $("btn-clear-chips").addEventListener("click", () => {
    state.selectedConditions.clear();
    state.watchFormDirty = true;
    syncConditionChipsUI();
  });
  $("wf-proxy").addEventListener("change", (e) => {
    applyProxyDefaults(e.target.value);
    recalculateWatchModal();
  });
  $("wf-fx").addEventListener("input", () => recalculateWatchModal("fx"));
  [
    "wf-foreign-price", "wf-unit-hkd", "wf-foreign-curr", "wf-qty", "wf-fee", "wf-fee-curr",
    "wf-tax", "wf-tax-curr", "wf-local-ship", "wf-local-curr", "wf-intl-ship",
    "wf-discount", "wf-discount-curr", "wf-sales-price", "wf-status"
  ].forEach((id) => {
    $(id).addEventListener("input", () => recalculateWatchModal(id));
    $(id).addEventListener("change", () => recalculateWatchModal(id));
  });

  $("btn-apply-tax10").addEventListener("click", () => {
    const unit = parseFloat($("wf-unit-hkd").value) || 0;
    if (unit > 0) {
      $("wf-tax").value = round2(unit * 0.1).toFixed(2);
      $("wf-tax-curr").value = "HKD";
      recalculateWatchModal();
    }
  });
  $("btn-lot-split-toggle").addEventListener("click", () => $("lot-split-helper").classList.toggle("hidden"));

  // Watch Modal Multi-Photo Gallery Controls
  $("wf-photo-url").addEventListener("input", (e) => updateWatchPreviewPhoto(e.target.value.trim()));
  $("wf-photo-url").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const u = e.target.value.trim();
    if (!u) return;
    const upgraded = upgradeYahooPhotoUrl(u);
    if (!state.watchModalPhotos.includes(upgraded)) {
      state.watchModalPhotos.push(upgraded);
      state.watchFormDirty = true;
    }
    renderWatchModalPhotosStrip();
  });
  $("wf-photos-strip").addEventListener("click", (e) => {
    const coverBtn = e.target.closest("[data-wf-photo-cover]");
    if (coverBtn) {
      const idx = Number(coverBtn.dataset.wfPhotoCover);
      if (idx > 0 && idx < state.watchModalPhotos.length) {
        const [picked] = state.watchModalPhotos.splice(idx, 1);
        state.watchModalPhotos.unshift(picked);
        state.watchFormDirty = true;
        renderWatchModalPhotosStrip();
      }
      return;
    }
    const delBtn = e.target.closest("[data-wf-photo-del]");
    if (delBtn) {
      const idx = Number(delBtn.dataset.wfPhotoDel);
      if (idx >= 0 && idx < state.watchModalPhotos.length) {
        const [removed] = state.watchModalPhotos.splice(idx, 1);
        delete state.watchModalPhotoBytes[removed];
        state.watchFormDirty = true;
        renderWatchModalPhotosStrip();
      }
      return;
    }
    const prevImg = e.target.closest("[data-wf-photo-preview]");
    if (prevImg) {
      const idx = Number(prevImg.dataset.wfPhotoPreview);
      if (state.watchModalPhotos[idx]) updateWatchPreviewPhoto(state.watchModalPhotos[idx]);
    }
  });
  $("wf-photo-file").addEventListener("change", async (e) => {
    const files = [...(e.target.files || [])];
    if (!files.length) return;
    try {
      let cloudCount = 0;
      for (let i = 0; i < files.length; i++) {
        $("wf-upload-status").textContent = files.length > 1 ? `Uploading ${i + 1}/${files.length}...` : "Uploading...";
        const res = await uploadWatchPhoto(files[i], state.settings, (msg) => ($("wf-upload-status").textContent = msg));
        state.watchModalPhotos.push(res.url);
        if (res.bytes) state.watchModalPhotoBytes[res.url] = res.bytes;
        if (res.provider === "cloudinary") cloudCount += 1;
      }
      renderWatchModalPhotosStrip();
      state.watchFormDirty = true;
      $("wf-upload-status").textContent = cloudCount
        ? `Uploaded ${cloudCount}/${files.length} photo(s) to Cloudinary!`
        : `Saved ${files.length} photo(s) (local WebP fallback)`;
      toast(`Uploaded ${files.length} photo(s)!`, "success");
    } catch (err) {
      $("wf-upload-status").textContent = `Error: ${err.message}`;
      toast(`Upload failed: ${err.message}`, "error");
    } finally {
      e.target.value = "";
    }
  });
  $("btn-wf-fetch-meta").addEventListener("click", async () => {
    const fetcherUrl = (state.settings.listingFetcherUrl || "").trim();
    if (!fetcherUrl) {
      return toast("Set up Option 6B Apps Script URL in Import & Settings → Section 6 (or use Option 6A Bookmarklet).", "info");
    }
    const orderId = $("wf-order-id").value.trim();
    const proxyUrl = $("wf-proxy-url").value.trim();
    if (!orderId && !proxyUrl) return toast("Enter an Order / Auction ID or Listing URL first.", "error");
    const btn = $("btn-wf-fetch-meta");
    btn.disabled = true;
    $("wf-upload-status").textContent = "Fetching Date & Model (0 photo uploads)...";
    try {
      const info = await fetchListingDetails(orderId, proxyUrl, fetcherUrl);
      await applyClipToWatchModal(info, { metaOnly: true, forceDate: true });
      const parts = [];
      if (info.purchaseDate) parts.push(info.purchaseDate);
      if (info.model) parts.push(info.model);
      toast(
        parts.length ? `Fetched ${parts.join(" · ")} (0 photo uploads)!` : "Listing fetched — no Date or Model found.",
        parts.length ? "success" : "info"
      );
    } catch (err) {
      $("wf-upload-status").textContent = `Fetch error: ${err.message}`;
      toast(`Fetch failed: ${err.message}`, "error");
    } finally {
      btn.disabled = false;
    }
  });
  $("btn-wf-fetch-link").addEventListener("click", async () => {
    const fetcherUrl = (state.settings.listingFetcherUrl || "").trim();
    if (!fetcherUrl) {
      return toast("Set up Option 6B Apps Script URL in Import & Settings → Section 6 (or use Option 6A Bookmarklet).", "info");
    }
    const orderId = $("wf-order-id").value.trim();
    const proxyUrl = $("wf-proxy-url").value.trim();
    if (!orderId && !proxyUrl) return toast("Enter an Order / Auction ID or Listing URL first.", "error");
    $("wf-upload-status").textContent = "Fetching Date, Model & all seller photos...";
    try {
      const info = await fetchListingDetails(orderId, proxyUrl, fetcherUrl);
      await applyClipToWatchModal(info);
      toast(`Fetched ${info.photos.length} photo(s)${info.purchaseDate ? ` · ${info.purchaseDate}` : ""}${info.model ? ` · ${info.model}` : ""}!`, "success");
    } catch (err) {
      $("wf-upload-status").textContent = `Fetch error: ${err.message}`;
      toast(`Fetch failed: ${err.message}`, "error");
    }
  });
  $("btn-wf-paste-photos").addEventListener("click", async () => {
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = prompt("Paste image URLs or Option 6A Bookmarklet JSON:") || "";
    }
    if (!text.trim()) return;
    const clip = extractPhotosFromClipboard("", text, upgradeYahooPhotoUrl);
    if (!clip.isClip && !clip.photos.length) return toast("No photo URLs or Bookmarklet JSON found in clipboard.", "info");
    await applyClipToWatchModal(clip);
    toast(`Applied ${clip.photos.length} photo(s) from clipboard!`, "success");
  });

  $("wf-ocr-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const geminiKey = localStorage.getItem("wl_gemini_api_key") || "";
      const parsed = geminiKey
        ? await runGeminiVisionOCR(file, geminiKey, (m) => ($("ocr-status").textContent = m))
        : await runBrowserOCR(file, (m) => ($("ocr-status").textContent = m));
      applyParsedOcrToForm(parsed);
      $("ocr-status").textContent = parsed.model ? `Detected ${parsed.model}!` : "OCR finished — verify fields";
      toast("Screenshot scanned & applied!", "success");
    } catch (err) {
      $("ocr-status").textContent = `OCR error: ${err.message}`;
      toast(`OCR failed: ${err.message}`, "error");
    } finally {
      e.target.value = "";
    }
  });

  $("btn-toggle-paste-box").addEventListener("click", () => {
    $("wf-paste-wrap").classList.toggle("hidden");
    $("wf-paste-text").focus();
  });
  $("btn-parse-paste").addEventListener("click", () => {
    const parsed = parseOrderText($("wf-paste-text").value);
    applyParsedOcrToForm(parsed);
    $("ocr-status").textContent = parsed.model ? `Parsed ${parsed.model}` : "Parsed order text";
    $("wf-paste-wrap").classList.add("hidden");
    toast("Order text parsed!", "success");
  });

  $("watch-form").addEventListener("submit", handleSaveWatch);
  $("btn-delete-watch").addEventListener("click", handleDeleteWatch);

  // Quick Sell & Batch Split
  $("sf-price").addEventListener("input", () => {
    const w = state.watches.find((x) => x.id === $("sf-watch-id").value);
    if (w) updateSellPreview(w.totalCost, $("sf-price").value);
  });
  $("sell-form").addEventListener("submit", handleConfirmSell);
  $("bs-batch").addEventListener("change", updateBatchSplitPreview);
  $("bs-total-intl").addEventListener("input", updateBatchSplitPreview);
  $("batch-split-form").addEventListener("submit", handleApplyBatchSplit);

  // Parts view
  $("parts-search").addEventListener("input", (e) => {
    state.partFilters.search = e.target.value;
    renderPartsView();
  });
  $("parts-filter-status").addEventListener("change", (e) => {
    state.partFilters.status = e.target.value;
    renderPartsView();
  });
  $("parts-filter-proxy").addEventListener("change", (e) => {
    state.partFilters.proxy = e.target.value;
    renderPartsView();
  });
  $("parts-tbody").addEventListener("click", (e) => {
    const edit = e.target.closest("[data-edit-part]");
    if (edit) return openPartModal(edit.dataset.editPart);
    const thumb = e.target.closest(".watch-thumb");
    if (thumb) return openLightbox(thumb.dataset.full || thumb.src, thumb.dataset.caption, "");
  });
  ["pf-foreign", "pf-total", "pf-curr"].forEach((id) => $(id).addEventListener("input", recalcPartFx));
  $("part-form").addEventListener("submit", handleSavePart);
  $("btn-delete-part").addEventListener("click", async () => {
    const id = $("pf-id").value;
    const p = state.parts.find((x) => x.id === id);
    if (!id || !p || !confirm("Delete this Band & Bezel record?")) return;
    try {
      await commitTrackedChange({
        actionType: "Watch Delete",
        summary: `Deleted part ${p.name || id}`,
        partChanges: [{ id, before: cloneDoc(p), after: null }]
      });
      closeModal("part-modal", true);
      toast("Part deleted (Ctrl+Z to undo).");
    } catch (err) {
      toast(`Delete failed: ${err.message}`, "error");
    }
  });

  // Labels view
  $("btn-load-batch-labels").addEventListener("click", () => {
    const b = $("label-batch-select").value;
    if (!b) return toast("Select a Batch # first.", "error");
    loadBatchIntoLabels(b);
  });
  $("btn-clear-labels").addEventListener("click", () => {
    state.labelQueue = [];
    renderLabelsView();
  });
  $("label-opt-cost").addEventListener("change", renderLabelsView);
  $("label-opt-qr").addEventListener("change", renderLabelsView);
  $("btn-print-labels").addEventListener("click", () => {
    if (!state.labelQueue.length) return toast("Load a batch or add watches to print first.", "error");
    window.print();
  });
  $("a4-preview-container").addEventListener("click", (e) => {
    const rem = e.target.closest("[data-remove-label]");
    if (rem) {
      state.labelQueue = state.labelQueue.filter((id) => id !== rem.dataset.removeLabel);
      renderLabelsView();
      renderWatchesView();
    }
  });

  // History tab: Change Log, Full Backup v2 & Restore
  $("log-search").addEventListener("input", (e) => {
    state.logFilters.search = e.target.value;
    renderHistoryView();
  });
  $("log-filter-type").addEventListener("change", (e) => {
    state.logFilters.type = e.target.value;
    renderHistoryView();
  });
  $("log-list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-revert-log]");
    if (btn) revertChangeLogEntry(btn.dataset.revertLog);
  });
  $("btn-history-export-json").addEventListener("click", () => {
    downloadFullBackup("watch-list-backup");
    toast("Exported full v2 backup (.json)!", "success");
  });
  $("restore-json-input").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    const box = $("restore-preview-box");
    const runBtn = $("btn-run-restore");
    state.pendingRestorePayload = null;
    runBtn.disabled = true;
    if (!file) {
      box.classList.add("hidden");
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const check = validateBackupPayload(parsed);
      if (!check.valid) throw new Error(check.error || "Invalid backup format.");
      state.pendingRestorePayload = parsed;
      box.textContent = `Ready (v${check.version}${check.exportedAt ? ` · ${check.exportedAt.slice(0, 10)}` : ""}): ${check.watchCount} watches, ${check.partCount} B&B${check.hasSettings ? ", settings" : ""}, ${check.logCount} logs.`;
      box.classList.remove("hidden");
      runBtn.disabled = false;
    } catch (err) {
      box.textContent = `Invalid backup JSON: ${err.message}`;
      box.classList.remove("hidden");
      toast(`Invalid backup: ${err.message}`, "error");
    }
  });
  $("btn-run-restore").addEventListener("click", async () => {
    const payload = state.pendingRestorePayload;
    if (!payload) return toast("Choose a valid backup .json file first.", "error");
    const wCount = Array.isArray(payload.watches) ? payload.watches.length : 0;
    const pCount = Array.isArray(payload.parts) ? payload.parts.length : 0;
    const ver = Number(payload.version) || 1;
    const mode = document.querySelector('input[name="restore-mode"]:checked')?.value || "merge";
    const warn =
      mode === "replace"
        ? `FULL REPLACE will roll back Firestore to match this backup (${wCount} watches, ${pCount} B&B).\n\nA safety backup of your current data will download automatically first. Continue?`
        : `Safe Merge will restore/update ${wCount} watches and ${pCount} B&B without deleting newer items. Continue?`;
    if (!confirm(warn)) return;

    if (mode === "replace") {
      downloadFullBackup("watch-list-safety-before-restore");
    }

    $("restore-progress-wrap").classList.remove("hidden");
    $("btn-run-restore").disabled = true;
    try {
      await restoreBackupToFirestore(fsApi, payload, mode, state.watches, state.parts, (msg, pct) => {
        $("restore-progress-text").textContent = msg;
        $("restore-progress-fill").style.width = `${pct}%`;
      });
      await recordChangeLog(
        fsApi,
        {
          actionType: "Restore",
          summary: `Restored backup (${mode}): ${wCount} watches, ${pCount} B&B`,
          diffs: [{ field: "_restore", label: "Restore Mode", before: "Current DB", after: `${mode} (v${ver})` }],
          beforeDocs: [],
          afterDocs: [],
          targetCount: wCount + pCount
        },
        state.changeLogs
      );
      state.pendingRestorePayload = null;
      $("restore-json-input").value = "";
      $("restore-preview-box").classList.add("hidden");
      toast("Backup restored!", "success");
      await loadAllData();
    } catch (err) {
      $("restore-progress-text").textContent = `Error: ${err.message}`;
      $("btn-run-restore").disabled = false;
      toast(`Restore failed: ${err.message}`, "error");
    }
  });

  // Settings: ZIP Import + Cell Notes Import + Photo Sync + Fetcher
  $("btn-run-zip-import").addEventListener("click", async () => {
    const file = $("zip-import-input").files?.[0];
    if (!file) return toast("Choose Watch List.zip first.", "error");
    $("import-progress-wrap").classList.remove("hidden");
    $("import-summary").classList.add("hidden");
    $("btn-run-zip-import").disabled = true;
    try {
      const res = await importWatchListZip(file, (msg, pct) => {
        $("import-progress-text").textContent = msg;
        $("import-progress-fill").style.width = `${pct}%`;
      });
      $("import-summary").textContent = `Imported ${res.watchCount} watches (${res.photoCount} photos, ${res.linkCount} links), ${res.partCount} Band & Bezel items, ${res.batchCount} batches!`;
      $("import-summary").classList.remove("hidden");
      toast("Migration complete!", "success");
      await loadAllData();
    } catch (err) {
      $("import-progress-text").textContent = `Error: ${err.message}`;
      toast(`Import failed: ${err.message}`, "error");
    } finally {
      $("btn-run-zip-import").disabled = false;
    }
  });

  $("btn-copy-apps-script").addEventListener("click", () => {
    navigator.clipboard.writeText($("apps-script-code").textContent);
    toast("Apps Script copied to clipboard!", "success");
  });

  $("btn-import-xlsx-notes").addEventListener("click", async () => {
    const file = $("xlsx-notes-input").files?.[0];
    if (!file) return toast("Choose your downloaded Watch List .xlsx file first.", "error");
    $("notes-import-status").textContent = "Reading .xlsx cell notes...";
    try {
      const res = await importCellNotesFromXlsx(file, state.watches, (msg) => ($("notes-import-status").textContent = msg));
      $("notes-import-status").textContent = `Merged ${res.updatedCount} Column C cell notes into Firestore!`;
      toast(`Imported ${res.updatedCount} cell notes!`, "success");
      await loadAllData();
    } catch (err) {
      $("notes-import-status").textContent = `Error: ${err.message}`;
      toast(err.message, "error");
    }
  });

  $("btn-import-json-notes").addEventListener("click", async () => {
    const raw = $("json-notes-input").value.trim();
    if (!raw) return toast("Paste the JSON output from Apps Script first.", "error");
    $("notes-import-status").textContent = "Merging JSON notes...";
    try {
      const res = await importCellNotesFromJson(raw, state.watches, (msg) => ($("notes-import-status").textContent = msg));
      $("notes-import-status").textContent = `Merged ${res.updatedCount} Column C cell notes into Firestore!`;
      $("json-notes-input").value = "";
      toast(`Imported ${res.updatedCount} cell notes!`, "success");
      await loadAllData();
    } catch (err) {
      $("notes-import-status").textContent = `Error: ${err.message}`;
      toast(err.message, "error");
    }
  });

  $("btn-save-settings").addEventListener("click", async () => {
    const newSettings = {
      cloudinaryCloudName: $("set-cloud-name").value.trim(),
      cloudinaryUploadPreset: $("set-upload-preset").value.trim(),
      cloudinaryFolder: $("set-cloud-folder").value.trim() || "watch-list",
      autoDeleteCloudinaryPhotos: $("set-auto-delete-cloud") ? Boolean($("set-auto-delete-cloud").checked) : true
    };
    try {
      const before = cloneDoc(state.settings);
      const after = { ...cloneDoc(state.settings), ...newSettings };
      await commitTrackedChange({
        actionType: "Settings",
        summary: "Updated Cloudinary settings",
        settingsChange: { before, after }
      });
      toast("Cloudinary settings saved & synced!", "success");
    } catch (err) {
      toast(`Save failed: ${err.message}`, "error");
    }
  });

  $("set-auto-delete-cloud")?.addEventListener("change", async (e) => {
    const enabled = Boolean(e.target.checked);
    try {
      const before = cloneDoc(state.settings);
      const after = { ...cloneDoc(state.settings), autoDeleteCloudinaryPhotos: enabled };
      await commitTrackedChange({
        actionType: "Settings",
        summary: `${enabled ? "Enabled" : "Disabled"} auto-delete Cloudinary photos on watch delete`,
        settingsChange: { before, after }
      });
      toast(
        enabled
          ? "Auto-delete unshared Cloudinary photos enabled."
          : "Auto-delete Cloudinary photos paused (watch deletes keep cloud files).",
        "info"
      );
    } catch (err) {
      toast(`Save failed: ${err.message}`, "error");
    }
  });

  $("cloudinary-usage-box").addEventListener("click", (e) => {
    if (e.target.closest("#btn-refresh-cloud-usage")) {
      refreshLiveCloudinaryUsage({ silent: false });
    }
  });

  $("btn-scan-cloud-cleanup")?.addEventListener("click", handleScanCloudinaryCleanup);
  $("cloud-cleanup-box")?.addEventListener("click", (e) => {
    if (e.target.closest("#btn-run-cloud-cleanup")) {
      handleRunCloudinaryCleanup();
    } else if (e.target.closest("#btn-close-cloud-cleanup")) {
      state.cloudCleanupScan = null;
      renderCloudinaryCleanupBox();
    }
  });

  $("btn-save-fetcher").addEventListener("click", async () => {
    const newSettings = { listingFetcherUrl: $("set-fetcher-url").value.trim() };
    try {
      const before = cloneDoc(state.settings);
      const after = { ...cloneDoc(state.settings), ...newSettings };
      await commitTrackedChange({
        actionType: "Settings",
        summary: "Updated Letao / Yahoo Fetcher URL",
        settingsChange: { before, after }
      });
      state.cloudinaryLiveUsage = null;
      state.cloudinaryLiveError = "";
      toast("Fetcher URL saved & synced!", "success");
      if (newSettings.listingFetcherUrl) {
        refreshLiveCloudinaryUsage({ silent: true });
      }
    } catch (err) {
      toast(`Save failed: ${err.message}`, "error");
    }
  });

  $("btn-copy-fetcher-script").addEventListener("click", () => {
    navigator.clipboard.writeText(APPS_SCRIPT_FETCHER_CODE);
    toast("Fetcher Apps Script copied to clipboard!", "success");
  });

  $("btn-copy-bookmarklet").addEventListener("click", () => {
    navigator.clipboard.writeText(buildBookmarkletHref());
    toast("Bookmarklet code copied to clipboard!", "success");
  });

  $("btn-sync-ext-photos").addEventListener("click", (e) => {
    handleSyncPhotosToCloudinary(state.watches, $("chk-sync-github-photos").checked, $("photo-sync-status"), { triggerBtn: e.currentTarget });
  });

  $("btn-clean-dup-models").addEventListener("click", handleCleanDuplicateModels);

  $("btn-save-gemini").addEventListener("click", () => {
    const key = $("set-gemini-key").value.trim();
    if (key) localStorage.setItem("wl_gemini_api_key", key);
    else localStorage.removeItem("wl_gemini_api_key");
    toast(key ? "Gemini AI key saved locally in this browser." : "Cleared local AI key.", "success");
  });

  $("btn-export-watches-csv").addEventListener("click", () => exportToCSV(state.watches, `watch-list-${todayISO()}.csv`));
  $("btn-export-parts-csv").addEventListener("click", () => exportToCSV(state.parts, `band-and-bezel-${todayISO()}.csv`));
  $("btn-export-json").addEventListener("click", () => {
    downloadFullBackup("watch-list-backup");
    toast("Exported full v2 backup (.json)!", "success");
  });

  // Floating 1-click Back-to-Top button (tracks both window scroll & inner table scroll box)
  const backToTopBtn = $("btn-back-to-top");
  const tblScrollEl = document.querySelector("#wl-table-shell .table-scroll");
  const updateBackToTopVisibility = () => {
    if (!backToTopBtn) return;
    const winScrolled = window.scrollY > 260;
    const tblScrolled = Boolean(tblScrollEl && tblScrollEl.scrollTop > 220);
    backToTopBtn.classList.toggle("hidden", !(winScrolled || tblScrolled));
  };
  window.addEventListener("scroll", updateBackToTopVisibility, { passive: true });
  tblScrollEl?.addEventListener("scroll", updateBackToTopVisibility, { passive: true });
  backToTopBtn?.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (tblScrollEl && tblScrollEl.scrollTop > 0) {
      tblScrollEl.scrollTo({ top: 0, behavior: "smooth" });
    }
  });
  updateBackToTopVisibility();
}

// ==================== BOOT ====================
initTheme();
initStaticControls();
wireEvents();

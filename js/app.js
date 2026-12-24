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
  PROXY_SERVICES,
  LIFECYCLE_STATUSES,
  SALES_CHANNELS,
  getTagColor,
  formatHKD,
  formatForeign,
  formatDateDisplay,
  computeWatchCosts,
  round2,
  round5,
  parseBatchSortKey
} from "./constants.js";

import { uploadWatchPhoto, isCloudinaryConfigured, getPhotoUrl } from "./cloudinary.js";
import { parseOrderText, runBrowserOCR, runGeminiVisionOCR, parseBulkPastedTable, runBulkFileExtract } from "./ocr.js";
import {
  importWatchListZip,
  importCellNotesFromXlsx,
  importCellNotesFromJson,
  exportToCSV,
  exportToJSON
} from "./importer.js";
import { renderA4PagesHTML } from "./labels.js";

// ==================== STATE ====================
const state = {
  user: null,
  activeTab: "watches",
  viewMode: "table",
  groupByBatch: true,
  collapsedBatches: new Set(),
  watches: [],
  parts: [],
  settings: {
    cloudinaryCloudName: "",
    cloudinaryUploadPreset: "",
    cloudinaryFolder: "watch-list"
  },
  filters: {
    search: "",
    batch: "",
    status: "",
    proxy: "",
    condition: "",
    sort: "batch-desc",
    page: 1,
    pageSize: 80
  },
  partFilters: {
    search: "",
    status: "",
    proxy: ""
  },
  labelQueue: [],
  selectedConditions: new Set(),
  // Inline chip popover state
  popoverWatchId: null,
  popoverConditions: new Set(),
  // Bulk import staging rows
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

function closeModal(id) {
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

// ==================== DARK / LIGHT THEME ====================
function initTheme() {
  const saved = localStorage.getItem("wl_theme");
  const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const theme = saved || (prefersDark ? "dark" : "light");
  applyTheme(theme);
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("wl_theme", theme);
  const btn = $("btn-theme-toggle");
  if (btn) btn.textContent = theme === "dark" ? "☀️" : "🌙";
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme") || "light";
  applyTheme(cur === "dark" ? "light" : "dark");
}

// ==================== STATIC CONTROLS ====================
function initStaticControls() {
  const filterStatus = $("wl-filter-status");
  const wfStatus = $("wf-status");
  LIFECYCLE_STATUSES.forEach((s) => {
    filterStatus.insertAdjacentHTML("beforeend", `<option value="${escHtml(s.value)}">${escHtml(s.label)}</option>`);
    wfStatus.insertAdjacentHTML("beforeend", `<option value="${escHtml(s.value)}">${escHtml(s.label)}</option>`);
  });

  const filterCond = $("wl-filter-condition");
  const picker = $("wf-condition-picker");
  const popList = $("chip-popover-list");
  ALL_CONDITION_TAGS.forEach(({ tag, color }) => {
    filterCond.insertAdjacentHTML("beforeend", `<option value="${escHtml(tag)}">${escHtml(tag)}</option>`);
    const btnHtml = `<button type="button" class="chip chip-${color} chip-toggle" data-cond-tag="${escHtml(tag)}">${escHtml(tag)}</button>`;
    picker.insertAdjacentHTML("beforeend", btnHtml);
    popList.insertAdjacentHTML("beforeend", btnHtml);
  });

  [$("wf-proxy"), $("pf-proxy"), $("bk-proxy")].forEach((sel) => {
    sel.innerHTML = `<option value="">— Select —</option>`;
    PROXY_SERVICES.forEach((p) => {
      sel.insertAdjacentHTML("beforeend", `<option value="${escHtml(p.name)}">${escHtml(p.name)}</option>`);
    });
  });
  $("bk-proxy").value = "Funbid (Yahoo)";

  [$("wf-sales-channel"), $("sf-channel")].forEach((sel) => {
    sel.innerHTML = `<option value="">— Select —</option>`;
    SALES_CHANNELS.forEach((c) => {
      sel.insertAdjacentHTML("beforeend", `<option value="${escHtml(c)}">${escHtml(c)}</option>`);
    });
  });

  const savedGemini = localStorage.getItem("wl_gemini_api_key") || "";
  if (savedGemini) $("set-gemini-key").value = savedGemini;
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

  await loadAllData();
  checkDeepLinkHash();
});

// ==================== FIRESTORE LOAD ====================
async function loadAllData() {
  try {
    const [watchSnap, partSnap, setSnap] = await Promise.all([
      getDocs(collection(db, "watches")),
      getDocs(collection(db, "parts")),
      getDoc(doc(db, "settings", "app"))
    ]);

    state.watches = watchSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.parts = partSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (setSnap.exists()) {
      state.settings = { ...state.settings, ...setSnap.data() };
    }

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

  const pill = $("cloudinary-status-pill");
  if (isCloudinaryConfigured(state.settings)) {
    pill.className = "chip chip-green";
    pill.textContent = `Connected: ${state.settings.cloudinaryCloudName}`;
  } else {
    pill.className = "chip chip-neutral";
    pill.textContent = "Not configured (using local WebP fallback)";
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
  $("hero-latest-batch").textContent = latestBatch ? `Latest Batch: #${latestBatch}` : "No batches yet";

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

// ==================== WATCH FILTERING & RENDERING ====================
function getFilteredWatches() {
  const { search, batch, status, proxy, condition, sort } = state.filters;
  const q = search.trim().toLowerCase();

  const list = state.watches.filter((w) => {
    if (batch && String(w.batchId || "").trim() !== batch) return false;
    if (status === "UNSOLD" && w.lifecycleStatus === "Sold") return false;
    if (status && status !== "UNSOLD" && w.lifecycleStatus !== status) return false;
    if (proxy && (w.proxyService || "") !== proxy) return false;
    if (condition && !(Array.isArray(w.conditions) && w.conditions.includes(condition))) return false;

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

function renderWatchRowHTML(w, inQueueSet) {
  const isSold = w.lifecycleStatus === "Sold";
  const thumb = w.photoUrl ? getPhotoUrl(w.photoUrl, "thumb") : "";
  const full = w.photoUrl ? getPhotoUrl(w.photoUrl, "full") : "";
  const condChips = (w.conditions || [])
    .map((c) => `<span class="chip chip-${getTagColor(c)}">${escHtml(c)}</span>`)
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

  const noteText = (w.labelNotes || w.cellNote || "").trim();
  const statusOptions = LIFECYCLE_STATUSES.map(
    (s) => `<option value="${escHtml(s.value)}" ${w.lifecycleStatus === s.value ? "selected" : ""}>${escHtml(s.label)}</option>`
  ).join("");

  return `
    <tr class="${isSold ? "row-sold" : ""}" data-watch-row="${escHtml(w.id)}">
      <td><span class="batch-pill">${w.batchId ? "#" + escHtml(w.batchId) : "—"}</span></td>
      <td>
        ${
          thumb
            ? `<img class="watch-thumb" src="${escHtml(thumb)}" data-full="${escHtml(full)}" data-caption="${escHtml(w.model)}" data-sub="#${escHtml(w.batchId || "—")} · ${escHtml(formatHKD(w.totalCost))}" alt="${escHtml(w.model)}" loading="lazy" />`
            : `<div class="watch-thumb-empty">No<br/>Img</div>`
        }
      </td>
      <td>
        <div>
          <span class="inline-cell model-cell-title" data-inline-edit="model" data-id="${escHtml(w.id)}" title="Click to edit model inline">${escHtml(w.model)}</span>
          ${w.modelUrl ? `<a href="${escHtml(w.modelUrl)}" target="_blank" rel="noopener" style="font-size:11px; margin-left:3px;">↗</a>` : ""}
        </div>
        <div class="model-cell-meta">
          ${
            w.orderId
              ? `<span class="order-id-pill inline-cell" data-inline-edit="orderId" data-id="${escHtml(w.id)}" title="Order / Auction ID — click to edit">${escHtml(w.orderId)}</span>`
              : `<span class="inline-cell" data-inline-edit="orderId" data-id="${escHtml(w.id)}" style="font-size:10px; color:var(--ink-muted);">+ Order ID</span>`
          }
          ${w.location ? `<span class="loc-badge">@${escHtml(w.location)}</span>` : ""}
          ${w.modNote ? `<span class="mod-badge">${escHtml(w.modNote)}</span>` : ""}
        </div>
        ${
          noteText
            ? `<div class="note-preview inline-cell" data-inline-edit="labelNotes" data-id="${escHtml(w.id)}" title="Cell Note / Label Remarks — click to edit">${escHtml(noteText)}</div>`
            : `<div class="inline-cell" data-inline-edit="labelNotes" data-id="${escHtml(w.id)}" style="font-size:10.5px; color:var(--ink-muted); margin-top:2px;">+ Add note/remark</div>`
        }
      </td>
      <td>
        <div style="font-size:11px; font-weight:700; color:var(--ink-secondary); margin-bottom:3px;">${escHtml(w.itemGrade || "Pre-Owned")}</div>
        <div class="chips-wrap inline-cell" data-open-chips="${escHtml(w.id)}" title="Click to toggle condition chips">
          ${condChips || `<span style="color:var(--ink-muted); font-size:11px;">+ Chips</span>`}
        </div>
      </td>
      <td>
        <div class="mono" style="font-size:11.5px;">${escHtml(formatDateDisplay(w.purchaseDate))}</div>
        <div style="font-size:11.5px; margin-top:2px;">${proxyHTML}</div>
      </td>
      <td class="col-num">
        <span class="inline-cell" data-inline-edit="foreignPrice" data-type="num" data-id="${escHtml(w.id)}" title="Click to edit original foreign price (recalculates Ex.Rate)">
          ${w.foreignPrice ? escHtml(formatForeign(w.foreignPrice, w.foreignCurrency || "JPY")) : w.weightGrams || "—"}
        </span>
      </td>
      <td class="col-num">
        <span class="inline-cell" data-inline-edit="unitPriceHKD" data-type="num" data-id="${escHtml(w.id)}" title="Click to edit actual paid HK$ (auto-calculates Ex.Rate = HK$/Foreign)">
          ${fmtShortMoney(w.unitPriceHKD)}
        </span>
      </td>
      <td class="col-num" style="font-size:11.5px; color:var(--ink-secondary);">
        ${w.fxRate ? Number(w.fxRate).toFixed(5) : "—"}
      </td>
      <td class="col-num" style="font-size:12px;">
        <span class="inline-cell" data-inline-edit="serviceFee" data-type="num" data-id="${escHtml(w.id)}" title="Click to edit Service Fee">
          ${fmtShortMoney(w.serviceFee, w.serviceFeeCurrency || "HKD")}
        </span>
      </td>
      <td class="col-num" style="font-size:12px;">
        <span class="inline-cell" data-inline-edit="tax" data-type="num" data-id="${escHtml(w.id)}" title="Click to edit Tax">
          ${fmtShortMoney(w.tax, w.taxCurrency || "HKD")}
        </span>
      </td>
      <td class="col-num" style="font-size:12px;">
        <span class="inline-cell" data-inline-edit="localShipping" data-type="num" data-id="${escHtml(w.id)}" title="Click to edit Local Shipping">
          ${fmtShortMoney(w.localShipping, w.localShippingCurrency || "HKD")}
        </span>
      </td>
      <td class="col-num" style="font-size:12px;">
        <span class="inline-cell" data-inline-edit="intlShipping" data-type="num" data-id="${escHtml(w.id)}" title="Click to edit Intl Shipping">
          ${fmtShortMoney(w.intlShipping)}
        </span>
      </td>
      <td class="col-num" style="font-size:12px; color:var(--profit);">
        <span class="inline-cell" data-inline-edit="discount" data-type="num" data-id="${escHtml(w.id)}" title="Click to edit Discount">
          ${Number(w.discount) ? "-" + fmtShortMoney(w.discount, w.discountCurrency || "HKD") : "—"}
        </span>
      </td>
      <td class="col-num" style="font-weight:800;">${formatHKD(w.totalCost)}</td>
      <td>
        <select class="inline-select chip chip-${(LIFECYCLE_STATUSES.find((s) => s.value === w.lifecycleStatus)?.color) || "green"}" data-inline-status="${escHtml(w.id)}">
          ${statusOptions}
        </select>
      </td>
      <td class="col-num">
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

function renderWatchesView() {
  const filtered = getFilteredWatches();
  renderWatchKPIs(filtered);

  const totalPages = Math.max(1, Math.ceil(filtered.length / state.filters.pageSize));
  if (state.filters.page > totalPages) state.filters.page = totalPages;
  const start = (state.filters.page - 1) * state.filters.pageSize;
  const pageItems = filtered.slice(start, start + state.filters.pageSize);

  $("wl-result-meta").textContent =
    filtered.length === state.watches.length
      ? `Showing ${pageItems.length} of ${filtered.length} watches`
      : `Filtered: ${filtered.length} of ${state.watches.length} watches`;

  const inQueueSet = new Set(state.labelQueue);

  if (state.viewMode === "table") {
    $("wl-table-shell").classList.remove("hidden");
    $("wl-grid-shell").classList.add("hidden");

    if (!pageItems.length) {
      $("wl-tbody").innerHTML = `<tr><td colspan="17"><div class="empty-state" style="border:none;">No watches match your filters. Try clearing search or import your <code>Watch List.zip</code> in <strong>Import &amp; Settings</strong>.</div></td></tr>`;
    } else if (state.groupByBatch) {
      // Group visible items by Batch ID with collapsible styled separator bars (like user's Week 48 sample!)
      const groups = [];
      const byBatchKey = new Map();
      for (const w of pageItems) {
        const key = String(w.batchId || "Unassigned").trim() || "Unassigned";
        if (!byBatchKey.has(key)) {
          const g = { batchId: key, items: [] };
          byBatchKey.set(key, g);
          groups.push(g);
        }
        byBatchKey.get(key).items.push(w);
      }

      const htmlParts = [];
      for (const g of groups) {
        const allInBatch = state.watches.filter((x) => (String(x.batchId || "Unassigned").trim() || "Unassigned") === g.batchId);
        const batchCost = allInBatch.reduce((s, x) => s + (Number(x.totalCost) || 0), 0);
        const batchSold = allInBatch.filter((x) => x.lifecycleStatus === "Sold").length;
        const primaryProxy = g.items[0]?.proxyService || "";
        const latestDate = g.items.map((x) => x.purchaseDate).filter(Boolean).sort().pop() || "";
        const isCollapsed = state.collapsedBatches.has(g.batchId);

        htmlParts.push(`
          <tr class="batch-group-row ${isCollapsed ? "collapsed" : ""}" data-batch-group="${escHtml(g.batchId)}">
            <td colspan="17">
              <div class="batch-group-inner">
                <div class="batch-group-left" data-toggle-batch="${escHtml(g.batchId)}">
                  <span class="batch-chevron">▼</span>
                  <span>📦 Batch #${escHtml(g.batchId)}${latestDate ? ` (${formatDateDisplay(latestDate)})` : ""}</span>
                  <span class="batch-count-pill">Total Watches: ${allInBatch.length}</span>
                  ${primaryProxy ? `<span class="batch-meta-pill">${escHtml(primaryProxy)}</span>` : ""}
                  <span class="batch-meta-pill">Cost: ${formatHKD(batchCost)}</span>
                  ${batchSold ? `<span class="batch-meta-pill" style="color:var(--profit);">Sold: ${batchSold}</span>` : ""}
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
          for (const w of g.items) {
            htmlParts.push(renderWatchRowHTML(w, inQueueSet));
          }
        }
      }
      $("wl-tbody").innerHTML = htmlParts.join("");
    } else {
      $("wl-tbody").innerHTML = pageItems.map((w) => renderWatchRowHTML(w, inQueueSet)).join("");
    }
    renderPagination($("wl-pagination"), filtered.length, totalPages);
  } else {
    $("wl-table-shell").classList.add("hidden");
    $("wl-grid-shell").classList.remove("hidden");

    if (!pageItems.length) {
      $("wl-grid").innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No watches match your filters.</div>`;
    } else {
      $("wl-grid").innerHTML = pageItems
        .map((w) => {
          const isSold = w.lifecycleStatus === "Sold";
          const thumb = w.photoUrl ? getPhotoUrl(w.photoUrl, "label") : "";
          const full = w.photoUrl ? getPhotoUrl(w.photoUrl, "full") : "";
          const condChips = (w.conditions || [])
            .slice(0, 4)
            .map((c) => `<span class="chip chip-${getTagColor(c)}">${escHtml(c)}</span>`)
            .join("");
          const profitVal = isSold
            ? w.netProfit != null
              ? Number(w.netProfit)
              : round2((Number(w.salesPrice) || 0) - (Number(w.totalCost) || 0))
            : null;
          const queued = inQueueSet.has(w.id);

          return `
            <article class="watch-card">
              <div class="watch-card-media" data-lightbox-src="${escHtml(full)}" data-caption="${escHtml(w.model)}" data-sub="#${escHtml(w.batchId || "—")} · ${escHtml(formatHKD(w.totalCost))}">
                ${thumb ? `<img src="${escHtml(thumb)}" alt="${escHtml(w.model)}" loading="lazy" />` : `<span style="color:var(--ink-muted); font-size:12px;">No Photo</span>`}
                <div class="watch-card-badges">
                  <span class="batch-pill">${w.batchId ? "#" + escHtml(w.batchId) : "—"}</span>
                  ${statusChipHTML(w.lifecycleStatus)}
                </div>
              </div>
              <div class="watch-card-body">
                <div>
                  <div class="model-cell-title">${escHtml(w.model)}</div>
                  <div style="font-size:11.5px; color:var(--ink-secondary); margin-top:2px;">
                    ${escHtml(w.itemGrade || "Pre-Owned")} · ${escHtml(formatDateDisplay(w.purchaseDate))} · ${
            w.proxyUrl
              ? `<a href="${escHtml(w.proxyUrl)}" target="_blank" rel="noopener">${escHtml(w.proxyService || "Link")} ↗</a>`
              : escHtml(w.proxyService || "—")
          }
                  </div>
                </div>
                <div class="model-cell-meta">
                  ${w.orderId ? `<span class="order-id-pill">${escHtml(w.orderId)}</span>` : ""}
                  ${w.location ? `<span class="loc-badge">@${escHtml(w.location)}</span>` : ""}
                  ${w.modNote ? `<span class="mod-badge">${escHtml(w.modNote)}</span>` : ""}
                </div>
                ${w.labelNotes ? `<div class="note-preview">${escHtml(w.labelNotes)}</div>` : ""}
                <div class="chips-wrap">${condChips}</div>
              </div>
              <div class="watch-card-footer">
                <div class="mono">
                  <div style="font-weight:700; font-size:14px;">${formatHKD(w.totalCost)}</div>
                  ${
                    isSold
                      ? `<div class="${profitVal >= 0 ? "profit-pos" : "profit-neg"}" style="font-size:11.5px;">Sold ${formatHKD(w.salesPrice)} (${profitVal >= 0 ? "+" : ""}${formatHKD(profitVal)})</div>`
                      : ""
                  }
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
    renderPagination($("wl-grid-pagination"), filtered.length, totalPages);
  }
}

function renderPagination(el, total, totalPages) {
  el.innerHTML = `
    <span>Page <strong>${state.filters.page}</strong> of <strong>${totalPages}</strong> (${total} items)</span>
    <div style="display:flex; gap:6px;">
      <button class="btn btn-xs" data-page-nav="prev" ${state.filters.page <= 1 ? "disabled" : ""} type="button">← Prev</button>
      <button class="btn btn-xs" data-page-nav="next" ${state.filters.page >= totalPages ? "disabled" : ""} type="button">Next →</button>
    </div>
  `;
}

// ==================== EXCEL-LIKE FAST INLINE CELL EDITING ====================
function startInlineEdit(cellEl) {
  if (cellEl.querySelector("input, textarea")) return;
  const watchId = cellEl.dataset.id;
  const field = cellEl.dataset.inlineEdit;
  const isNum = cellEl.dataset.type === "num";
  const w = state.watches.find((x) => x.id === watchId);
  if (!w) return;

  const currentVal = w[field] ?? "";
  const isMultiline = field === "labelNotes";

  const editor = document.createElement(isMultiline ? "textarea" : "input");
  editor.className = `inline-input ${isNum ? "num" : ""}`;
  if (!isMultiline) editor.type = isNum ? "number" : "text";
  if (isNum) editor.step = "any";
  if (isMultiline) editor.rows = 3;
  editor.value = isNum && Number(currentVal) === 0 ? "" : String(currentVal);

  const originalHTML = cellEl.innerHTML;
  cellEl.innerHTML = "";
  cellEl.appendChild(editor);
  editor.focus();
  if (!isMultiline) editor.select();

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
    const newVal = isNum ? (rawVal === "" ? 0 : parseFloat(rawVal) || 0) : rawVal;

    if (newVal === (isNum ? Number(currentVal) || 0 : String(currentVal))) {
      cellEl.innerHTML = originalHTML;
      return;
    }

    const updated = { ...w, [field]: newVal, useManualTotal: false };
    const patch = { [field]: newVal };

    if (field === "labelNotes") {
      patch.cellNote = newVal;
    }

    // Recalculate Ex.Rate = Unit HK$ / Foreign Price, Total Cost & Net Profit automatically!
    if (
      ["foreignPrice", "unitPriceHKD", "serviceFee", "tax", "localShipping", "intlShipping", "discount", "salesPrice"].includes(field)
    ) {
      if (field === "salesPrice" && newVal > 0 && updated.lifecycleStatus !== "Sold") {
        updated.lifecycleStatus = "Sold";
        patch.lifecycleStatus = "Sold";
        if (!updated.soldDate) patch.soldDate = todayISO();
      }
      const calc = computeWatchCosts(updated);
      patch.fxRate = calc.fxRate;
      patch.unitPriceHKD = calc.unitPriceHKD;
      patch.totalCost = calc.totalCost;
      patch.useManualTotal = false;
      patch.netProfit = calc.netProfit;
    }

    try {
      await updateDoc(doc(db, "watches", watchId), patch);
      Object.assign(w, patch);
      renderWatchesView();
      const row = document.querySelector(`[data-watch-row="${watchId}"] [data-inline-edit="${field}"]`);
      if (row) {
        row.classList.add("saved-flash");
        setTimeout(() => row.classList.remove("saved-flash"), 700);
      }
      toast(`Saved ${w.model}`, "success");
    } catch (err) {
      toast(`Save failed: ${err.message}`, "error");
      cellEl.innerHTML = originalHTML;
    }
  };

  editor.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    } else if (e.key === "Enter" && (!isMultiline || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      commit();
    }
  });
  editor.addEventListener("blur", commit);
}

// Inline Condition Chips Popover
function openChipPopover(watchId, anchorEl) {
  const w = state.watches.find((x) => x.id === watchId);
  if (!w) return;
  state.popoverWatchId = watchId;
  state.popoverConditions = new Set(w.conditions || []);

  document.querySelectorAll("#chip-popover-list [data-cond-tag]").forEach((btn) => {
    btn.classList.toggle("selected", state.popoverConditions.has(btn.dataset.condTag));
  });

  const pop = $("chip-popover");
  pop.classList.remove("hidden");
  const rect = anchorEl.getBoundingClientRect();
  let left = rect.left;
  let top = rect.bottom + 6;
  if (left + 350 > window.innerWidth) left = window.innerWidth - 360;
  if (top + 260 > window.innerHeight) top = Math.max(12, rect.top - 250);
  pop.style.left = `${Math.max(10, left)}px`;
  pop.style.top = `${top}px`;
}

// ==================== BULK BATCH IMPORT (10-20 WATCHES) ====================
function openBulkModal() {
  const maxBatch = Math.max(0, ...state.watches.map((w) => parseBatchSortKey(w.batchId)));
  $("bk-batch").value = maxBatch > 0 ? String(Math.floor(maxBatch) + 1) : "1";
  $("bk-date").value = todayISO();
  $("bk-intl-total").value = "";
  $("bk-status-msg").textContent = "";
  renderBulkStagingTable();
  openModal("bulk-modal");
}

function recalculateBulkIntlSplit() {
  const totalIntl = parseFloat($("bk-intl-total").value) || 0;
  const mode = $("bk-split-mode").value;
  if (!state.bulkRows.length) return;

  const totalWt = state.bulkRows.reduce((s, r) => s + (Number(r.weightKg) || 0), 0);
  state.bulkRows.forEach((r) => {
    if (totalIntl > 0) {
      if (mode === "weight" && totalWt > 0 && Number(r.weightKg) > 0) {
        r.intlShipping = round2((Number(r.weightKg) / totalWt) * totalIntl);
      } else {
        r.intlShipping = round2(totalIntl / state.bulkRows.length);
      }
    } else {
      r.intlShipping = 0;
    }
    recalcSingleBulkRow(r);
  });
  renderBulkStagingTable();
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
    tbody.innerHTML = `<tr><td colspan="16" style="text-align:center; padding:24px; color:var(--ink-muted);">Paste a Funbid table (Ctrl+V above) or upload a screenshot/PDF to load 10–20 watches at once.</td></tr>`;
    $("bk-totals").textContent = "0 watches staged";
    return;
  }

  let sumHKD = 0;
  tbody.innerHTML = state.bulkRows
    .map((r, idx) => {
      recalcSingleBulkRow(r);
      sumHKD += r.totalCost;
      return `
        <tr data-bk-idx="${idx}">
          <td class="mono">${idx + 1}</td>
          <td>${r.photoUrl ? `<img src="${escHtml(r.photoUrl)}" style="width:36px; height:36px; object-fit:contain; border-radius:4px; background:#fff;" />` : "—"}</td>
          <td><input type="text" data-bk-field="model" value="${escHtml(r.model)}" placeholder="e.g. DW-6300-1A" list="datalist-models" /></td>
          <td><input type="text" data-bk-field="orderId" value="${escHtml(r.orderId)}" placeholder="t1219..." /></td>
          <td><input type="number" step="0.001" class="num" data-bk-field="weightKg" value="${r.weightKg || ""}" /></td>
          <td><input type="number" step="1" class="num" data-bk-field="foreignPrice" value="${r.foreignPrice || ""}" /></td>
          <td><input type="number" step="0.01" class="num" data-bk-field="unitPriceHKD" value="${r.unitPriceHKD || ""}" /></td>
          <td class="col-num mono" style="font-size:11.5px; color:var(--ink-secondary);">${r.fxRate ? r.fxRate.toFixed(5) : "—"}</td>
          <td><input type="number" step="0.01" class="num" data-bk-field="serviceFee" value="${r.serviceFee || ""}" /></td>
          <td><input type="number" step="0.01" class="num" data-bk-field="tax" value="${r.tax || ""}" /></td>
          <td><input type="number" step="0.01" class="num" data-bk-field="localShipping" value="${r.localShipping || ""}" /></td>
          <td><input type="number" step="0.01" class="num" data-bk-field="intlShipping" value="${r.intlShipping || ""}" /></td>
          <td><input type="number" step="0.01" class="num" data-bk-field="discount" value="${r.discount || ""}" /></td>
          <td class="col-num mono" style="font-weight:700;">${formatHKD(r.totalCost)}</td>
          <td><input type="text" data-bk-field="labelNotes" value="${escHtml(r.labelNotes)}" placeholder="Notes / defects" /></td>
          <td><button type="button" class="btn btn-ghost btn-xs" data-bk-del="${idx}">✕</button></td>
        </tr>
      `;
    })
    .join("");

  $("bk-totals").textContent = `${state.bulkRows.length} watches staged · Total Batch Cost: ${formatHKD(sumHKD)}`;
}

async function handleBulkCommit() {
  if (!state.bulkRows.length) return toast("Add or extract at least 1 watch first.", "error");
  const batchId = $("bk-batch").value.trim().replace(/^#/, "");
  if (!batchId) return toast("Please enter a Target Batch ID #.", "error");

  const proxyService = $("bk-proxy").value || "Funbid (Yahoo)";
  const purchaseDate = $("bk-date").value || todayISO();
  const lifecycleStatus = $("bk-status").value || "In Transit";
  const maxSort = Math.max(0, ...state.watches.map((w) => Number(w.sortOrder) || 0));

  try {
    const batch = writeBatch(db);
    const created = [];

    state.bulkRows.forEach((r, idx) => {
      recalcSingleBulkRow(r);
      const id = `w_${Date.now()}_${idx}`;
      const docObj = {
        id,
        sortOrder: maxSort + idx + 1,
        batchId,
        photoUrl: r.photoUrl || "",
        model: (r.model || "").trim() || r.orderId || `Batch #${batchId} Watch ${idx + 1}`,
        orderId: r.orderId || "",
        itemGrade: r.itemGrade || "Pre-Owned",
        conditions: Array.isArray(r.conditions) ? r.conditions : ["Watch Only", "Used Condition"],
        location: "",
        modNote: "",
        labelNotes: r.labelNotes || "",
        cellNote: [r.orderId, r.labelNotes].filter(Boolean).join("\n"),
        purchaseDate,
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
      batch.set(doc(db, "watches", id), docObj);
      created.push(docObj);
    });

    await batch.commit();
    state.watches.push(...created);
    state.bulkRows = [];
    closeModal("bulk-modal");
    refreshDynamicFilterOptions();
    renderAll();
    toast(`Successfully added ${created.length} watches to Batch #${batchId}!`, "success");
  } catch (err) {
    toast(`Bulk save failed: ${err.message}`, "error");
  }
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
          <td class="col-num" style="font-weight:700;">${formatHKD(p.totalCost)}</td>
          <td>
            <span class="chip chip-${isSold ? "sold" : p.status === "Installed" ? "amber" : "green"}">${escHtml(p.status || "In Stock")}</span>
            ${p.linkedWatchModel ? `<div class="mod-badge">On ${escHtml(p.linkedWatchModel)}</div>` : ""}
          </td>
          <td class="col-num">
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
    .map(
      ([y, v]) => `
      <div class="bar-row">
        <strong class="mono">${escHtml(y)}</strong>
        <div class="bar-track"><div class="bar-fill accent" style="width:${(v.count / maxYearCount) * 100}%"></div></div>
        <span class="mono" style="text-align:right;">${v.count} (${formatHKD(v.cost).replace(/\.\d+$/, "")})</span>
      </div>`
    )
    .join("");

  const byProxy = {};
  state.watches.forEach((w) => {
    const p = w.proxyService || "Unspecified";
    byProxy[p] = (byProxy[p] || 0) + 1;
  });
  const proxies = Object.entries(byProxy).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const maxProxy = Math.max(1, ...proxies.map(([, c]) => c));
  $("chart-proxies").innerHTML = proxies
    .map(
      ([p, c]) => `
      <div class="bar-row">
        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escHtml(p)}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${(c / maxProxy) * 100}%"></div></div>
        <span class="mono" style="text-align:right;">${c}</span>
      </div>`
    )
    .join("");

  const byModel = {};
  state.watches.forEach((w) => {
    const m = (w.model || "").trim();
    if (m) byModel[m] = (byModel[m] || 0) + 1;
  });
  const topModels = Object.entries(byModel).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const maxModel = Math.max(1, ...topModels.map(([, c]) => c));
  $("chart-models").innerHTML = topModels
    .map(
      ([m, c]) => `
      <div class="bar-row">
        <span class="mono" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escHtml(m)}</span>
        <div class="bar-track"><div class="bar-fill profit" style="width:${(c / maxModel) * 100}%"></div></div>
        <span class="mono" style="text-align:right;">${c} pcs</span>
      </div>`
    )
    .join("");

  const byCond = {};
  state.watches.forEach((w) => {
    (w.conditions || []).forEach((c) => {
      byCond[c] = (byCond[c] || 0) + 1;
    });
  });
  const topConds = Object.entries(byCond).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const maxCond = Math.max(1, ...topConds.map(([, c]) => c));
  $("chart-conditions").innerHTML = topConds
    .map(
      ([c, n]) => `
      <div class="bar-row">
        <span class="chip chip-${getTagColor(c)}" style="justify-self:start;">${escHtml(c)}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${(n / maxCond) * 100}%"></div></div>
        <span class="mono" style="text-align:right;">${n}</span>
      </div>`
    )
    .join("");
}

function renderAll() {
  renderWatchesView();
  renderPartsView();
  renderLabelsView();
  renderAnalyticsView();
}

// ==================== WATCH ADD / EDIT MODAL ====================
function syncConditionChipsUI() {
  document.querySelectorAll("#wf-condition-picker [data-cond-tag]").forEach((btn) => {
    btn.classList.toggle("selected", state.selectedConditions.has(btn.dataset.condTag));
  });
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

// Primary workflow: Enter Actual Paid HK$ + Original Foreign Price -> Auto calculates Ex.Rate = Paid HK$ / Foreign Price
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
  $("wf-calc-fx").textContent =
    vals.foreignCurrency !== "HKD" && calc.fxRate > 0 ? `Effective Ex.Rate: ${calc.fxRate.toFixed(5)}` : "";
  $("wf-calc-profit").textContent =
    calc.netProfit != null
      ? `Net Profit: ${calc.netProfit >= 0 ? "+" : ""}${formatHKD(calc.netProfit)} (${calc.roiPct ?? 0}%)`
      : "";
}

function openWatchModal(watchId = null, prefillBatchId = null) {
  $("watch-form").reset();
  $("wf-paste-wrap").classList.add("hidden");
  $("lot-split-helper").classList.add("hidden");
  $("wf-lot-count").value = "1";
  $("wf-lot-models").value = "";
  $("ocr-status").textContent = "";
  $("wf-upload-status").textContent = "";
  state.selectedConditions.clear();

  if (watchId) {
    const w = state.watches.find((x) => x.id === watchId);
    if (!w) return;
    $("watch-modal-title").textContent = `Edit Watch — ${w.model}`;
    $("wf-id").value = w.id;
    $("wf-batch").value = w.batchId || "";
    $("wf-model").value = w.model || "";
    $("wf-order-id").value = w.orderId || "";
    $("wf-grade").value = w.itemGrade || "Pre-Owned";
    $("wf-date").value = w.purchaseDate || "";
    $("wf-status").value = w.lifecycleStatus || "In Stock";
    $("wf-proxy").value = w.proxyService || "";
    $("wf-proxy-url").value = w.proxyUrl || "";
    $("wf-photo-url").value = w.photoUrl || "";
    updateWatchPreviewPhoto(w.photoUrl || "");

    (w.conditions || []).forEach((c) => state.selectedConditions.add(c));
    $("wf-location").value = w.location || "";
    $("wf-mod-note").value = w.modNote || "";
    $("wf-label-notes").value = w.labelNotes || w.cellNote || "";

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
    updateWatchPreviewPhoto("");
    $("btn-delete-watch").classList.add("hidden");
  }

  syncConditionChipsUI();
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

  const labelNotes = $("wf-label-notes").value.trim();
  const orderId = $("wf-order-id").value.trim();

  const baseDoc = {
    batchId: $("wf-batch").value.trim().replace(/^#/, ""),
    photoUrl: $("wf-photo-url").value.trim(),
    model: $("wf-model").value.trim(),
    orderId,
    itemGrade: $("wf-grade").value,
    conditions: [...state.selectedConditions],
    location: $("wf-location").value.trim(),
    modNote: $("wf-mod-note").value.trim(),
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
      await updateDoc(doc(db, "watches", existingId), baseDoc);
      const idx = state.watches.findIndex((w) => w.id === existingId);
      if (idx >= 0) state.watches[idx] = { ...state.watches[idx], ...baseDoc };
      toast(`Updated ${baseDoc.model}`, "success");
    } else {
      const lotCount = Math.max(1, parseInt($("wf-lot-count").value || "1", 10) || 1);
      const extraModels = $("wf-lot-models").value.split(",").map((s) => s.trim()).filter(Boolean);
      const maxSort = Math.max(0, ...state.watches.map((w) => Number(w.sortOrder) || 0));

      const batch = writeBatch(db);
      const created = [];
      for (let i = 0; i < lotCount; i++) {
        const id = `w_${Date.now()}_${i}`;
        const modelName = i === 0 ? baseDoc.model : extraModels[i - 1] || `${baseDoc.model} (#${i + 1})`;
        const splitDoc =
          lotCount > 1
            ? {
                ...baseDoc,
                id,
                sortOrder: maxSort + i + 1,
                model: modelName,
                foreignPrice: round2(baseDoc.foreignPrice / lotCount),
                unitPriceHKD: round2(baseDoc.unitPriceHKD / lotCount),
                serviceFee: round2(baseDoc.serviceFee / lotCount),
                tax: round2(baseDoc.tax / lotCount),
                localShipping: round2(baseDoc.localShipping / lotCount),
                intlShipping: round2(baseDoc.intlShipping / lotCount),
                discount: round2(baseDoc.discount / lotCount),
                totalCost: round2(baseDoc.totalCost / lotCount)
              }
            : { ...baseDoc, id, sortOrder: maxSort + 1 };

        batch.set(doc(db, "watches", id), splitDoc);
        created.push(splitDoc);
      }
      await batch.commit();
      state.watches.push(...created);
      toast(lotCount > 1 ? `Added ${lotCount} watches (split lot)!` : `Added ${baseDoc.model}`, "success");
    }

    closeModal("watch-modal");
    refreshDynamicFilterOptions();
    renderAll();
  } catch (err) {
    toast(`Save failed: ${err.message}`, "error");
  }
}

async function handleDeleteWatch() {
  const id = $("wf-id").value;
  if (!id) return;
  const w = state.watches.find((x) => x.id === id);
  if (!confirm(`Delete ${w?.model || "this watch"} permanently?`)) return;

  try {
    await deleteDoc(doc(db, "watches", id));
    state.watches = state.watches.filter((x) => x.id !== id);
    state.labelQueue = state.labelQueue.filter((x) => x !== id);
    closeModal("watch-modal");
    refreshDynamicFilterOptions();
    renderAll();
    toast("Watch deleted.");
  } catch (err) {
    toast(`Delete failed: ${err.message}`, "error");
  }
}

// ==================== QUICK SELL & BATCH SPLIT ====================
function openSellModal(watchId) {
  const w = state.watches.find((x) => x.id === watchId);
  if (!w) return;
  $("sf-watch-id").value = w.id;
  $("sf-summary").innerHTML = `<strong>${escHtml(w.model)}</strong> · Batch #${escHtml(w.batchId || "—")} · Total Cost: <strong class="mono">${formatHKD(w.totalCost)}</strong>`;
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
    await updateDoc(doc(db, "watches", id), patch);
    Object.assign(w, patch);
    closeModal("sell-modal");
    renderAll();
    toast(`Sold ${w.model} for ${formatHKD(salesPrice)} (${netProfit >= 0 ? "+" : ""}${formatHKD(netProfit)})`, "success");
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
  const items = state.watches.filter((w) => String(w.batchId || "").trim() === b);
  const perWatch = items.length ? round2(total / items.length) : 0;
  $("bs-preview").textContent = `${items.length} watches in Batch #${b} → ${formatHKD(perWatch)} intl shipping per watch.`;
}

async function handleApplyBatchSplit(e) {
  e.preventDefault();
  const b = $("bs-batch").value;
  const total = parseFloat($("bs-total-intl").value) || 0;
  const newStatus = $("bs-new-status").value;
  const items = state.watches.filter((w) => String(w.batchId || "").trim() === b);
  if (!items.length) return;

  const share = round2(total / items.length);
  try {
    const batch = writeBatch(db);
    items.forEach((w) => {
      const oldIntl = Number(w.intlShipping) || 0;
      const newTotal = round2((Number(w.totalCost) || 0) - oldIntl + share);
      const patch = { intlShipping: share, totalCost: newTotal, manualTotalCost: newTotal };
      if (w.lifecycleStatus === "Sold") patch.netProfit = round2((Number(w.salesPrice) || 0) - newTotal);
      else if (newStatus) patch.lifecycleStatus = newStatus;
      batch.update(doc(db, "watches", w.id), patch);
      Object.assign(w, patch);
    });
    await batch.commit();
    closeModal("batch-split-modal");
    renderAll();
    toast(`Split ${formatHKD(total)} across ${items.length} watches in Batch #${b} (${formatHKD(share)} each).`, "success");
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
      await updateDoc(doc(db, "parts", id), payload);
      const idx = state.parts.findIndex((x) => x.id === id);
      if (idx >= 0) state.parts[idx] = { ...state.parts[idx], ...payload };
      toast("Part updated.", "success");
    } else {
      const newId = `bb_${Date.now()}`;
      const maxSort = Math.max(0, ...state.parts.map((x) => Number(x.sortOrder) || 0));
      const fullDoc = { id: newId, sortOrder: maxSort + 1, ...payload };
      await setDoc(doc(db, "parts", newId), fullDoc);
      state.parts.push(fullDoc);
      toast("Part added.", "success");
    }
    closeModal("part-modal");
    refreshDynamicFilterOptions();
    renderAll();
  } catch (err) {
    toast(`Save failed: ${err.message}`, "error");
  }
}

// ==================== HOVER PREVIEW & LIGHTBOX ====================
function showHoverPreview(imgEl, clientX, clientY) {
  if (window.innerWidth < 768) return;
  const full = imgEl.dataset.full || imgEl.src;
  if (!full) return;
  const box = $("hover-preview");
  $("hover-preview-img").src = full;
  $("hover-preview-caption").textContent = imgEl.dataset.caption || "";
  box.classList.remove("hidden");

  const pad = 18;
  let left = clientX + pad;
  let top = clientY - 120;
  if (left + 320 > window.innerWidth) left = clientX - 328;
  if (top < 12) top = 12;
  if (top + 320 > window.innerHeight) top = window.innerHeight - 330;
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
}

function hideHoverPreview() {
  $("hover-preview").classList.add("hidden");
}

function openLightbox(src, title, sub) {
  if (!src) return;
  hideHoverPreview();
  $("lightbox-img").src = src;
  $("lightbox-title").textContent = title || "";
  $("lightbox-sub").textContent = sub || "";
  $("lightbox-open-raw").href = src;
  $("lightbox").classList.remove("hidden");
}

function checkDeepLinkHash() {
  const m = window.location.hash.match(/#watch=([a-zA-Z0-9_-]+)/);
  if (m && state.watches.some((w) => w.id === m[1])) openWatchModal(m[1]);
}

function switchTab(tabName) {
  state.activeTab = tabName;
  ["watches", "parts", "labels", "analytics", "settings"].forEach((t) => {
    $(`view-${t}`).classList.toggle("hidden", t !== tabName);
  });
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  if (tabName === "labels") renderLabelsView();
  if (tabName === "analytics") renderAnalyticsView();
}

// ==================== EVENT WIRING ====================
function wireEvents() {
  $("btn-google-signin").addEventListener("click", handleSignIn);
  $("btn-signout").addEventListener("click", () => signOut(auth));
  $("btn-theme-toggle").addEventListener("click", toggleTheme);

  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll(".modal-backdrop").forEach((bd) => {
    bd.addEventListener("click", (e) => {
      if (e.target === bd) closeModal(bd.id);
    });
  });

  // Topbar & Hero CTAs
  $("btn-add-watch").addEventListener("click", () => openWatchModal(null));
  $("btn-add-part").addEventListener("click", () => openPartModal(null));
  $("btn-open-batch-split").addEventListener("click", () => openBatchSplitModal(""));
  $("btn-open-bulk").addEventListener("click", openBulkModal);
  $("btn-hero-bulk").addEventListener("click", openBulkModal);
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
  ["wl-filter-batch", "wl-filter-status", "wl-filter-proxy", "wl-filter-condition", "wl-sort"].forEach((id) => {
    $(id).addEventListener("change", () => {
      state.filters.batch = $("wl-filter-batch").value;
      state.filters.status = $("wl-filter-status").value;
      state.filters.proxy = $("wl-filter-proxy").value;
      state.filters.condition = $("wl-filter-condition").value;
      state.filters.sort = $("wl-sort").value;
      state.filters.page = 1;
      renderWatchesView();
    });
  });
  $("wl-group-batches").addEventListener("change", (e) => {
    state.groupByBatch = e.target.checked;
    renderWatchesView();
  });

  $("btn-reset-filters").addEventListener("click", () => {
    state.filters = { ...state.filters, search: "", batch: "", status: "", proxy: "", condition: "", sort: "batch-desc", page: 1 };
    $("wl-search").value = "";
    $("wl-filter-batch").value = "";
    $("wl-filter-status").value = "";
    $("wl-filter-proxy").value = "";
    $("wl-filter-condition").value = "";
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
    $("btn-view-table").classList.add("active");
    $("btn-view-grid").classList.remove("active");
    renderWatchesView();
  });
  $("btn-view-grid").addEventListener("click", () => {
    state.viewMode = "grid";
    $("btn-view-grid").classList.add("active");
    $("btn-view-table").classList.remove("active");
    renderWatchesView();
  });

  // Delegated interactions on Watch List (Batch header actions, Excel inline editing, row actions)
  $("view-watches").addEventListener("click", (e) => {
    // Batch group collapse/expand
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

    // Inline condition chips popover
    const openChips = e.target.closest("[data-open-chips]");
    if (openChips) return openChipPopover(openChips.dataset.openChips, openChips);

    // Inline text/number cell editing
    const inlineCell = e.target.closest("[data-inline-edit]");
    if (inlineCell) return startInlineEdit(inlineCell);

    const editBtn = e.target.closest("[data-edit-watch]");
    if (editBtn) return openWatchModal(editBtn.dataset.editWatch);

    const sellBtn = e.target.closest("[data-sell-watch]");
    if (sellBtn) return openSellModal(sellBtn.dataset.sellWatch);

    const labelBtn = e.target.closest("[data-toggle-label]");
    if (labelBtn) {
      const id = labelBtn.dataset.toggleLabel;
      state.labelQueue = state.labelQueue.includes(id)
        ? state.labelQueue.filter((x) => x !== id)
        : [...state.labelQueue, id];
      $("badge-labels").textContent = state.labelQueue.length;
      renderWatchesView();
      return;
    }

    const navBtn = e.target.closest("[data-page-nav]");
    if (navBtn) {
      state.filters.page += navBtn.dataset.pageNav === "next" ? 1 : -1;
      renderWatchesView();
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const thumb = e.target.closest(".watch-thumb");
    if (thumb) return openLightbox(thumb.dataset.full || thumb.src, thumb.dataset.caption, thumb.dataset.sub);

    const cardMedia = e.target.closest("[data-lightbox-src]");
    if (cardMedia && cardMedia.dataset.lightboxSrc) {
      return openLightbox(cardMedia.dataset.lightboxSrc, cardMedia.dataset.caption, cardMedia.dataset.sub);
    }
  });

  // Inline Status dropdown change right inside table row!
  $("view-watches").addEventListener("change", async (e) => {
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
    try {
      await updateDoc(doc(db, "watches", id), { lifecycleStatus: newStatus });
      w.lifecycleStatus = newStatus;
      renderWatchesView();
      toast(`${w.model} → ${newStatus}`, "success");
    } catch (err) {
      toast(`Status update failed: ${err.message}`, "error");
    }
  });

  // Inline Chip Popover events
  $("chip-popover-list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cond-tag]");
    if (!btn) return;
    const tag = btn.dataset.condTag;
    if (state.popoverConditions.has(tag)) state.popoverConditions.delete(tag);
    else state.popoverConditions.add(tag);
    btn.classList.toggle("selected", state.popoverConditions.has(tag));
  });
  $("btn-close-chip-popover").addEventListener("click", () => $("chip-popover").classList.add("hidden"));
  $("btn-save-chip-popover").addEventListener("click", async () => {
    const id = state.popoverWatchId;
    const w = state.watches.find((x) => x.id === id);
    if (!w) return;
    const conditions = [...state.popoverConditions];
    try {
      await updateDoc(doc(db, "watches", id), { conditions });
      w.conditions = conditions;
      $("chip-popover").classList.add("hidden");
      renderWatchesView();
      toast(`Updated condition chips for ${w.model}`, "success");
    } catch (err) {
      toast(`Failed to save chips: ${err.message}`, "error");
    }
  });

  // Bulk Batch Import Modal events
  $("bk-paste-zone").addEventListener("paste", (e) => {
    e.preventDefault();
    const htmlStr = e.clipboardData?.getData("text/html") || "";
    const plainText = e.clipboardData?.getData("text/plain") || "";
    const parsed = parseBulkPastedTable(htmlStr, plainText);
    if (!parsed.length) {
      $("bk-status-msg").textContent = "Could not detect rows — try selecting the whole Funbid table including prices.";
      return toast("No rows detected in pasted content.", "error");
    }
    state.bulkRows.push(...parsed);
    $("bk-status-msg").textContent = `Parsed ${parsed.length} watches from pasted table!`;
    recalculateBulkIntlSplit();
    toast(`Extracted ${parsed.length} watches! Fill Model numbers & save.`, "success");
  });

  $("bk-file-input").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const geminiKey = localStorage.getItem("wl_gemini_api_key") || "";
    try {
      const parsed = await runBulkFileExtract(file, geminiKey, (msg) => ($("bk-status-msg").textContent = msg));
      if (!parsed.length) throw new Error("No watch rows extracted.");
      state.bulkRows.push(...parsed);
      $("bk-status-msg").textContent = `Extracted ${parsed.length} watches!`;
      recalculateBulkIntlSplit();
      toast(`Extracted ${parsed.length} watches from ${file.name}!`, "success");
    } catch (err) {
      $("bk-status-msg").textContent = err.message;
      toast(err.message, "error");
    } finally {
      e.target.value = "";
    }
  });

  $("btn-bk-add-row").addEventListener("click", () => {
    state.bulkRows.push({
      photoUrl: "",
      orderId: "",
      model: "",
      weightKg: 0,
      foreignCurrency: "JPY",
      foreignPrice: 0,
      unitPriceHKD: 0,
      fxRate: 0,
      serviceFee: 15.6,
      serviceFeeCurrency: "HKD",
      tax: 0,
      localShipping: 0,
      intlShipping: 0,
      discount: 0,
      totalCost: 15.6,
      proxyUrl: "",
      itemGrade: "Pre-Owned",
      conditions: ["Watch Only", "Used Condition"],
      labelNotes: ""
    });
    renderBulkStagingTable();
  });
  $("btn-bk-clear").addEventListener("click", () => {
    state.bulkRows = [];
    renderBulkStagingTable();
  });
  $("btn-bk-recalc-intl").addEventListener("click", recalculateBulkIntlSplit);
  $("bk-tbody").addEventListener("input", (e) => {
    const inp = e.target.closest("[data-bk-field]");
    if (!inp) return;
    const tr = inp.closest("[data-bk-idx]");
    const idx = Number(tr.dataset.bkIdx);
    const field = inp.dataset.bkField;
    const isNum = inp.type === "number";
    state.bulkRows[idx][field] = isNum ? parseFloat(inp.value) || 0 : inp.value;
    recalcSingleBulkRow(state.bulkRows[idx]);
    // Update displayed fx & total without losing input focus
    const tds = tr.children;
    tds[7].textContent = state.bulkRows[idx].fxRate ? state.bulkRows[idx].fxRate.toFixed(5) : "—";
    tds[13].textContent = formatHKD(state.bulkRows[idx].totalCost);
    const sum = state.bulkRows.reduce((s, r) => s + (Number(r.totalCost) || 0), 0);
    $("bk-totals").textContent = `${state.bulkRows.length} watches staged · Total Batch Cost: ${formatHKD(sum)}`;
  });
  $("bk-tbody").addEventListener("click", (e) => {
    const del = e.target.closest("[data-bk-del]");
    if (!del) return;
    state.bulkRows.splice(Number(del.dataset.bkDel), 1);
    renderBulkStagingTable();
  });
  $("btn-bk-commit").addEventListener("click", handleBulkCommit);

  // Hover enlarge & Lightbox
  document.addEventListener("mouseover", (e) => {
    const thumb = e.target.closest(".watch-thumb");
    if (thumb) showHoverPreview(thumb, e.clientX, e.clientY);
  });
  document.addEventListener("mousemove", (e) => {
    const thumb = e.target.closest(".watch-thumb");
    if (thumb) showHoverPreview(thumb, e.clientX, e.clientY);
    else hideHoverPreview();
  });
  document.addEventListener("mouseout", (e) => {
    if (e.target.closest(".watch-thumb")) hideHoverPreview();
  });

  $("lightbox-close").addEventListener("click", () => $("lightbox").classList.add("hidden"));
  $("lightbox").addEventListener("click", (e) => {
    if (e.target === $("lightbox")) $("lightbox").classList.add("hidden");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      $("lightbox").classList.add("hidden");
      $("chip-popover").classList.add("hidden");
    }
  });

  // Watch form interactions
  $("wf-condition-picker").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cond-tag]");
    if (!btn) return;
    const tag = btn.dataset.condTag;
    if (state.selectedConditions.has(tag)) state.selectedConditions.delete(tag);
    else state.selectedConditions.add(tag);
    syncConditionChipsUI();
  });
  $("btn-clear-chips").addEventListener("click", () => {
    state.selectedConditions.clear();
    syncConditionChipsUI();
  });
  $("wf-proxy").addEventListener("change", (e) => {
    applyProxyDefaults(e.target.value);
    recalculateWatchModal();
  });
  $("wf-fx").addEventListener("input", () => recalculateWatchModal("fx"));
  [
    "wf-foreign-price",
    "wf-unit-hkd",
    "wf-foreign-curr",
    "wf-qty",
    "wf-fee",
    "wf-fee-curr",
    "wf-tax",
    "wf-tax-curr",
    "wf-local-ship",
    "wf-local-curr",
    "wf-intl-ship",
    "wf-discount",
    "wf-discount-curr",
    "wf-sales-price",
    "wf-status"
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

  $("wf-photo-url").addEventListener("input", (e) => updateWatchPreviewPhoto(e.target.value.trim()));
  $("wf-photo-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await uploadWatchPhoto(file, state.settings, (msg) => ($("wf-upload-status").textContent = msg));
      $("wf-photo-url").value = res.url;
      updateWatchPreviewPhoto(res.url);
      $("wf-upload-status").textContent = res.provider === "cloudinary" ? "Uploaded to Cloudinary!" : "Saved (local WebP fallback)";
      toast(res.provider === "cloudinary" ? "Photo uploaded to Cloudinary." : "Photo compressed.", "success");
    } catch (err) {
      $("wf-upload-status").textContent = `Error: ${err.message}`;
      toast(`Upload failed: ${err.message}`, "error");
    } finally {
      e.target.value = "";
    }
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
    if (!id || !confirm("Delete this Band & Bezel record?")) return;
    await deleteDoc(doc(db, "parts", id));
    state.parts = state.parts.filter((x) => x.id !== id);
    closeModal("part-modal");
    refreshDynamicFilterOptions();
    renderAll();
    toast("Part deleted.");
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

  // Settings: ZIP Import + Column C Cell Notes Import (.xlsx & JSON)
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
      $("notes-import-status").textContent = `Merged ${res.updatedCount} Column C cell notes (Order IDs & Label remarks) into Firestore!`;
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
      cloudinaryFolder: $("set-cloud-folder").value.trim() || "watch-list"
    };
    try {
      await setDoc(doc(db, "settings", "app"), newSettings, { merge: true });
      state.settings = { ...state.settings, ...newSettings };
      syncSettingsUI();
      toast("Cloudinary settings saved & synced!", "success");
    } catch (err) {
      toast(`Save failed: ${err.message}`, "error");
    }
  });

  $("btn-save-gemini").addEventListener("click", () => {
    const key = $("set-gemini-key").value.trim();
    if (key) localStorage.setItem("wl_gemini_api_key", key);
    else localStorage.removeItem("wl_gemini_api_key");
    toast(key ? "Gemini AI key saved locally in this browser." : "Cleared local AI key.", "success");
  });

  $("btn-export-watches-csv").addEventListener("click", () => exportToCSV(state.watches, `watch-list-${todayISO()}.csv`));
  $("btn-export-parts-csv").addEventListener("click", () => exportToCSV(state.parts, `band-and-bezel-${todayISO()}.csv`));
  $("btn-export-json").addEventListener("click", () =>
    exportToJSON({ exportedAt: new Date().toISOString(), watches: state.watches, parts: state.parts }, `watch-list-backup-${todayISO()}.json`)
  );
}

// ==================== BOOT ====================
initTheme();
initStaticControls();
wireEvents();

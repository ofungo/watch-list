// Shared domain constants matching the user's G-Shock Watch List & Band&Bezel workflow

export const APP_VERSION = "v2.8.0";
export const APP_BUILD_DATE = "2026-12-30";

export const LIGHT_THEME_PRESETS = [
  { id: "gshock-navy", name: "G-Shock Navy & Gold", topbar: "#0f2240", topbarEnd: "#1e3a5f", thead: "#1d4ed8", surface: "#ffffff", rowAlt: "#f8fafc", btn: "#2563eb", accent: "#b45309", pageBg: "#edf2f7" },
  { id: "tokyo-titanium", name: "Tokyo Titanium", topbar: "#1e293b", topbarEnd: "#334155", thead: "#334155", surface: "#ffffff", rowAlt: "#f1f5f9", btn: "#0284c7", accent: "#b45309", pageBg: "#eef2f6" },
  { id: "frogman-ocean", name: "Frogman Ocean", topbar: "#0f4c5c", topbarEnd: "#115e59", thead: "#0d9488", surface: "#ffffff", rowAlt: "#f0fdfa", btn: "#0f766e", accent: "#d97706", pageBg: "#ecf7f6" },
  { id: "mudman-sand", name: "Mudman Sand", topbar: "#3f382e", topbarEnd: "#57534e", thead: "#57534e", surface: "#fffdf9", rowAlt: "#faf6ee", btn: "#4d7c0f", accent: "#b45309", pageBg: "#f3efe6" },
  { id: "crimson-slate", name: "Crimson Slate", topbar: "#4c0519", topbarEnd: "#881337", thead: "#881337", surface: "#ffffff", rowAlt: "#fff5f7", btn: "#be123c", accent: "#b45309", pageBg: "#f7eff1" },
  { id: "clean-studio", name: "Clean Studio", topbar: "#ffffff", topbarEnd: "#ffffff", thead: "#e2e8f0", surface: "#ffffff", rowAlt: "#f8fafc", btn: "#0f172a", accent: "#b45309", pageBg: "#f1f5f9" }
];

export const DARK_THEME_PRESETS = [
  { id: "gshock-black-red", name: "G-Shock Black & Red", topbar: "#09090b", topbarEnd: "#1a0b0f", thead: "#261015", surface: "#121318", rowAlt: "#171920", btn: "#e11d2e", accent: "#fbbf24", pageBg: "#09090c", darkScheme: "black-red" },
  { id: "carbon-stealth", name: "Carbon Stealth", topbar: "#0b0f17", topbarEnd: "#111827", thead: "#182234", surface: "#111622", rowAlt: "#161d2c", btn: "#3b82f6", accent: "#fbbf24", pageBg: "#080c14", darkScheme: "midnight" },
  { id: "stealth-olive", name: "Rangeman Olive", topbar: "#101712", topbarEnd: "#1a241c", thead: "#1e2c20", surface: "#111813", rowAlt: "#172119", btn: "#65a30d", accent: "#facc15", pageBg: "#0a0f0b", darkScheme: "olive" },
  { id: "mrg-gold-noir", name: "MR-G Gold Noir", topbar: "#0c0a09", topbarEnd: "#1c1917", thead: "#292524", surface: "#141210", rowAlt: "#1c1917", btn: "#d97706", accent: "#fde047", pageBg: "#090807", darkScheme: "midnight" },
  { id: "midnight-indigo", name: "Midnight Indigo", topbar: "#0f172a", topbarEnd: "#1e1b4b", thead: "#1e1b4b", surface: "#0f1526", rowAlt: "#161e36", btn: "#6366f1", accent: "#fbbf24", pageBg: "#090d1a", darkScheme: "midnight" }
];

export const FONT_PRESETS = [
  { id: "jakarta", label: "Plus Jakarta Sans (Default)", css: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  { id: "system", label: "System UI / Inter (Crisp)", css: '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif' },
  { id: "notosans", label: "Noto Sans TC (繁中強化)", css: '"Noto Sans TC", "PingFang HK", "Microsoft JhengHei", "Plus Jakarta Sans", sans-serif' },
  { id: "mono", label: "JetBrains Mono (全等寬)", css: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace' }
];

export const FONT_SIZE_PRESETS = [
  { id: "s", label: "S", px: "12.5px", desc: "Compact (12.5px)" },
  { id: "m", label: "M", px: "13.5px", desc: "Default (13.5px)" },
  { id: "l", label: "L", px: "14.5px", desc: "Comfort (14.5px)" },
  { id: "xl", label: "XL", px: "15.5px", desc: "Large (15.5px)" }
];

export function isColorDark(hex) {
  const s = String(hex || "").trim().replace(/^#/, "");
  if (!/^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(s)) return false;
  const full = s.length === 3 ? s.split("").map((c) => c + c).join("") : s;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.56;
}

export const CONDITION_GROUPS = {
  completeness: {
    label: "Completeness",
    color: "green",
    tags: ["Watch Only", "w/ Box", "Full Set"]
  },
  wear: {
    label: "Wear Grade",
    color: "blue",
    tags: [
      "Like New Condition",
      "Little Used Condition",
      "Used Condition",
      "Heavy Used Condition"
    ]
  },
  bezelBand: {
    label: "Bezel / Band",
    color: "amber",
    tags: ["No Bezel", "Bezel Broken", "Bezel Degraded", "No Band", "Band Broken", "Band Degraded"]
  },
  screen: {
    label: "Glass / LCD",
    color: "red",
    tags: ["Faded LCD", "Scratched Glass", "No BackLight"]
  },
  critical: {
    label: "Function / Other",
    color: "dark",
    tags: ["Cannot Power On", "Others"]
  }
};

export const ALL_CONDITION_TAGS = Object.values(CONDITION_GROUPS).flatMap((g) =>
  g.tags.map((tag) => ({ tag, color: g.color, group: g.label }))
);

export const TAG_COLOR_MAP = Object.fromEntries(
  ALL_CONDITION_TAGS.map((t) => [t.tag.toLowerCase(), t.color])
);

export function getTagColor(tag) {
  const key = String(tag || "").trim().toLowerCase();
  if (TAG_COLOR_MAP[key]) return TAG_COLOR_MAP[key];
  if (key.includes("box") || key.includes("full") || key.includes("watch only")) return "green";
  if (key.includes("bezel") || key.includes("band")) return "amber";
  if (key.includes("lcd") || key.includes("glass") || key.includes("backlight")) return "red";
  if (key.includes("power") || key.includes("other") || key.includes("damage")) return "dark";
  if (key.includes("condition") || key.includes("new") || key.includes("used")) return "blue";
  return "neutral";
}

export const PROXY_SERVICES = [
  { name: "Funbid (Yahoo)", currency: "JPY", feeCurrency: "HKD", defaultFee: 15.6 },
  { name: "Funbid (Mercari)", currency: "JPY", feeCurrency: "HKD", defaultFee: 15.6 },
  { name: "Funbid (Rakuten)", currency: "JPY", feeCurrency: "HKD", defaultFee: 15.6 },
  { name: "Funbid (Rakuma)", currency: "JPY", feeCurrency: "HKD", defaultFee: 15.6 },
  { name: "Buyee (Yahoo)", currency: "JPY", feeCurrency: "JPY", defaultFee: 500 },
  { name: "Buyee (Mercari)", currency: "JPY", feeCurrency: "JPY", defaultFee: 500 },
  { name: "Buyee (Fleamarket)", currency: "JPY", feeCurrency: "JPY", defaultFee: 500 },
  { name: "Mercari (ofungo)", currency: "JPY", feeCurrency: "JPY", defaultFee: 0 },
  { name: "Mercari (meetfung)", currency: "JPY", feeCurrency: "JPY", defaultFee: 0 },
  { name: "Carousell", currency: "HKD", feeCurrency: "HKD", defaultFee: 0 },
  { name: "FB Group", currency: "HKD", feeCurrency: "HKD", defaultFee: 0 },
  { name: "WatchWAY", currency: "GBP", feeCurrency: "HKD", defaultFee: 0 },
  { name: "Tiktox", currency: "GBP", feeCurrency: "HKD", defaultFee: 0 },
  { name: "MY Shopee", currency: "MYR", feeCurrency: "HKD", defaultFee: 0 },
  { name: "Other", currency: "HKD", feeCurrency: "HKD", defaultFee: 0 }
];

export const LIFECYCLE_STATUSES = [
  { value: "Bidding", label: "Bidding", color: "neutral" },
  { value: "Ordered", label: "Ordered", color: "blue" },
  { value: "JP Warehouse", label: "JP Warehouse", color: "blue" },
  { value: "In Transit", label: "In Transit", color: "amber" },
  { value: "In Stock", label: "In Stock", color: "green" },
  { value: "Restoring", label: "Restoring", color: "amber" },
  { value: "Listed", label: "Listed", color: "blue" },
  { value: "Sold", label: "Sold", color: "sold" },
  { value: "Keeper", label: "Keeper", color: "dark" }
];

export const SALES_CHANNELS = [
  "Carousell",
  "FB Group",
  "Instagram",
  "Direct / Meetup",
  "eBay / Chrono24",
  "Other"
];

export const CURRENCY_SYMBOLS = {
  HKD: "$",
  JPY: "¥",
  GBP: "£",
  MYR: "RM",
  USD: "US$"
};

export function formatHKD(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return "$0.00";
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

export function formatForeign(val, currency = "JPY") {
  const n = Number(val);
  if (!Number.isFinite(n) || n === 0) return "";
  const sym = CURRENCY_SYMBOLS[currency] || "";
  const decimals = currency === "JPY" ? 0 : 2;
  return `${sym}${n.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })}`;
}

export function formatDateISO(dateStr) {
  if (!dateStr) return "";
  const s = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[-/\s]([A-Za-z]+)[-/\s](\d{4})$/);
  if (m) {
    const months = {
      jan: "01", january: "01", feb: "02", february: "02", mar: "03", march: "03",
      apr: "04", april: "04", may: "05", jun: "06", june: "06",
      jul: "07", july: "07", aug: "08", august: "08", sep: "09", sept: "09", september: "09",
      oct: "10", october: "10", nov: "11", november: "11", dec: "12", december: "12"
    };
    const mm = months[m[2].toLowerCase()];
    if (mm) return `${m[3]}-${mm}-${m[1].padStart(2, "0")}`;
  }
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return s;
}

export function formatDateDisplay(isoStr) {
  if (!isoStr) return "—";
  const m = String(isoStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoStr;
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthName = names[parseInt(m[2], 10) - 1] || m[2];
  return `${m[3]}-${monthName}-${m[1]}`;
}

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function round5(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100000) / 100000;
}

// Primary workflow: User enters Actual Paid HKD (unitPriceHKD) + Original Foreign Price (e.g. JPY),
// so Ex. Rate is auto-calculated as: Ex.Rate = unitPriceHKD / foreignPrice!
// Fallback: if unitPriceHKD is 0 but foreignPrice > 0 and fxRate > 0, computes unitPriceHKD = foreignPrice * fxRate.
export function computeWatchCosts(item) {
  const qty = Math.max(1, Number(item.qty) || 1);
  const foreignPrice = Number(item.foreignPrice) || 0;
  const foreignCurrency = item.foreignCurrency || "JPY";

  let unitPriceHKD = Number(item.unitPriceHKD) || 0;
  let fxRate = Number(item.fxRate) || 0;

  if (foreignCurrency === "HKD") {
    if (unitPriceHKD === 0 && foreignPrice > 0) unitPriceHKD = foreignPrice;
    fxRate = 1;
  } else if (unitPriceHKD > 0 && foreignPrice > 0) {
    // True effective exchange rate paid to Funbid / Buyee
    fxRate = round5(unitPriceHKD / foreignPrice);
  } else if (unitPriceHKD === 0 && foreignPrice > 0 && fxRate > 0) {
    unitPriceHKD = round2(foreignPrice * fxRate);
  }

  const feeRaw = Number(item.serviceFee) || 0;
  const feeHKD = item.serviceFeeCurrency === "JPY" && fxRate > 0 ? round2(feeRaw * fxRate) : feeRaw;

  const taxRaw = Number(item.tax) || 0;
  const taxHKD = item.taxCurrency === "JPY" && fxRate > 0 ? round2(taxRaw * fxRate) : taxRaw;

  const localRaw = Number(item.localShipping) || 0;
  const localHKD = item.localShippingCurrency === "JPY" && fxRate > 0 ? round2(localRaw * fxRate) : localRaw;

  const intlHKD = Number(item.intlShipping) || 0;

  const discRaw = Math.abs(Number(item.discount) || 0);
  const discHKD = item.discountCurrency === "JPY" && fxRate > 0 ? round2(discRaw * fxRate) : discRaw;

  const computedTotal = round2(unitPriceHKD + feeHKD + taxHKD + localHKD + intlHKD - discHKD);
  const totalCost =
    item.manualTotalCost != null && item.manualTotalCost !== "" && item.useManualTotal
      ? Number(item.manualTotalCost)
      : computedTotal;

  const salesPrice = Number(item.salesPrice) || 0;
  const isSold = item.lifecycleStatus === "Sold" || salesPrice > 0;
  const netProfit = isSold ? round2(salesPrice - totalCost) : null;
  const roiPct = isSold && totalCost > 0 ? round2((netProfit / totalCost) * 100) : null;

  return {
    qty,
    fxRate,
    unitPriceHKD,
    feeHKD,
    taxHKD,
    localHKD,
    intlHKD,
    discHKD,
    totalCost,
    netProfit,
    roiPct
  };
}

export function parseCellNote(rawNote) {
  const lines = String(rawNote || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return { orderId: "", labelBullets: [] };

  let orderId = "";
  const labelBullets = [];

  lines.forEach((line, idx) => {
    // First line like "b1241124919", "t1219043003", "HK406994", "m1232915820"
    if (
      idx === 0 &&
      !line.startsWith("-") &&
      !line.startsWith("•") &&
      /^[a-zA-Z]{0,4}\d{5,14}(?:\s*[/|-]\s*[a-zA-Z0-9]+)?$/.test(line)
    ) {
      orderId = line;
    } else {
      const cleaned = line.replace(/^[-•*]\s*/, "").trim();
      if (cleaned) labelBullets.push(cleaned);
    }
  });

  return { orderId, labelBullets };
}

export function parseBatchSortKey(batchId) {
  const s = String(batchId || "").replace(/^#/, "").trim();
  const num = parseFloat(s);
  if (!Number.isNaN(num)) return num;
  return -1;
}

// Custom bezel/band/dyed colorway presets matching user's Google Sheet Column C palette
export const CUSTOM_COLOR_PRESETS = [
  { hex: "", label: "None" },
  { hex: "#434343", label: "Black" },
  { hex: "#999999", label: "Grey" },
  { hex: "#cccccc", label: "Light Grey" },
  { hex: "#f3f3f3", label: "Clear" },
  { hex: "#ff0000", label: "Red" },
  { hex: "#cc4125", label: "Brown-Red" },
  { hex: "#e06666", label: "Orange-Red" },
  { hex: "#ead1dc", label: "Pink" },
  { hex: "#ffef2e", label: "Yellow" },
  { hex: "#e3f781", label: "Yellow-Green" },
  { hex: "#b6d7a8", label: "Green" },
  { hex: "#ace6de", label: "Tiffany" },
  { hex: "#acdeff", label: "Light Blue" },
  { hex: "#3c78d8", label: "Blue" },
  { hex: "#d9d2e9", label: "Purple" }
];

export function hexToRgba(hex, alpha = 0.14) {
  const clean = String(hex || "").replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return "transparent";
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Build automatic Custom Bezel / Band label, e.g. "Custom Yellow Bezel", "Custom T.Blue Bezel", "Custom Red B&B"
export function buildCustomModLabel({ part = "", colorName = "", transparent = false, extraNote = "" } = {}) {
  const partMap = { bezel: "Bezel", band: "Band", both: "B&B" };
  const partLabel = partMap[String(part || "").toLowerCase()] || "";
  const rawName = String(colorName || "").trim();
  const isClearName = /^(clear|transparent|none)$/i.test(rawName);
  let colorPart = "";
  if (transparent) {
    colorPart = !rawName || isClearName ? "Transparent" : `T.${rawName}`;
  } else if (rawName && !/^none$/i.test(rawName)) {
    colorPart = /^clear$/i.test(rawName) ? "Transparent" : rawName;
  }

  let base = "";
  if (partLabel && colorPart) base = `Custom ${colorPart} ${partLabel}`;
  else if (partLabel) base = `Custom ${partLabel}`;
  else if (colorPart) base = `Custom ${colorPart}`;

  const extra = String(extraNote || "").trim();
  if (base && extra) return `${base} · ${extra}`;
  return base || extra;
}

// Infer structured custom mod state from a watch document (backwards compatible with legacy modNote/customColor)
export function inferCustomModFromWatch(w, colorPresets = CUSTOM_COLOR_PRESETS) {
  const modNote = String(w?.modNote || "").trim();
  const colorHex = String(w?.customColor || "").trim();
  if (w?.customPart !== undefined || w?.customColorName !== undefined || w?.customTransparent !== undefined) {
    return {
      part: String(w.customPart || ""),
      colorHex,
      colorName: String(w.customColorName || ""),
      transparent: Boolean(w.customTransparent),
      extraNote: String(w.customExtraNote || "")
    };
  }
  const lower = modNote.toLowerCase();
  let part = "";
  if (/\bb\s*&\s*b\b|\bbezel\s*(?:&|and)\s*band\b/i.test(modNote) || (lower.includes("bezel") && (lower.includes("band") || lower.includes("strap")))) {
    part = "both";
  } else if (lower.includes("bezel")) {
    part = "bezel";
  } else if (lower.includes("band") || lower.includes("strap")) {
    part = "band";
  }
  const transparent = /\bt\.[a-z]|\btransparent\b|\bskeleton\b/i.test(modNote);
  const presetMatch = colorHex
    ? colorPresets.find((p) => p.hex && p.hex.toLowerCase() === colorHex.toLowerCase())
    : null;
  const colorName = presetMatch ? presetMatch.label : "";
  const autoCheck = buildCustomModLabel({ part, colorName, transparent });
  let extraNote = "";
  if (modNote) {
    if (autoCheck && modNote.toLowerCase() === autoCheck.toLowerCase()) {
      extraNote = "";
    } else if (autoCheck && modNote.toLowerCase().startsWith(`${autoCheck.toLowerCase()} · `)) {
      extraNote = modNote.slice(autoCheck.length + 3).trim();
    } else {
      extraNote = modNote;
    }
  }
  return { part, colorHex, colorName, transparent, extraNote };
}

// Return replacement reason when a Bezel/Band defect condition chip is superseded by a Custom Bezel or Custom Band
export function getSupersededConditionReason(tag, w) {
  const t = String(tag || "").trim().toLowerCase();
  if (!t) return "";
  const part = String(w?.customPart || "").toLowerCase();
  const modNote = String(w?.modNote || "").toLowerCase();
  const hasCustomBezel =
    part === "bezel" ||
    part === "both" ||
    (!part && (/\bbezel\b/.test(modNote) || /\bb\s*&\s*b\b/.test(modNote)));
  const hasCustomBand =
    part === "band" ||
    part === "both" ||
    (!part && (/\bband\b|\bstrap\b/.test(modNote) || /\bb\s*&\s*b\b/.test(modNote)));

  const defectRe = /(broken|\bno\b|degrad|crack|miss|yellow|damag|worn|peel|rot|melt|hydroly|torn|split)/i;
  if (hasCustomBezel && /\bbezel\b/i.test(t) && defectRe.test(t)) {
    return "Replaced by Custom Bezel";
  }
  if (hasCustomBand && /\b(?:band|strap)\b/i.test(t) && defectRe.test(t)) {
    return "Replaced by Custom Band";
  }
  return "";
}


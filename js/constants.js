// Shared domain constants matching the user's G-Shock Watch List & Band&Bezel workflow

export const APP_VERSION = "v2.6.0";
export const APP_BUILD_DATE = "2026-12-28";

export const LIGHT_THEME_PRESETS = [
  { id: "gshock-navy", name: "G-Shock Navy & Gold", topbar: "#0f2240", topbarEnd: "#1e3a5f", thead: "#dce8fb", accent: "#f59e0b" },
  { id: "ocean-cobalt", name: "Ocean Cobalt", topbar: "#1d4ed8", topbarEnd: "#1e3a8a", thead: "#dbeafe", accent: "#f59e0b" },
  { id: "emerald-tactical", name: "Tactical Emerald", topbar: "#0f766e", topbarEnd: "#115e59", thead: "#d1fae5", accent: "#f59e0b" },
  { id: "crimson-carbon", name: "Crimson Carbon", topbar: "#881337", topbarEnd: "#4c0519", thead: "#ffe4e6", accent: "#f59e0b" },
  { id: "amber-slate", name: "Amber Slate", topbar: "#292524", topbarEnd: "#44403c", thead: "#fef3c7", accent: "#f59e0b" },
  { id: "classic-snow", name: "Classic Snow", topbar: "#ffffff", topbarEnd: "#ffffff", thead: "#f8fafc", accent: "#0f172a" }
];

export const DARK_THEME_PRESETS = [
  { id: "gshock-black-red", name: "G-Shock Black & Red", topbar: "#0b0b0f", topbarEnd: "#1a0b0f", thead: "#1d1014", accent: "#e11d2e", darkScheme: "black-red" },
  { id: "midnight-blue", name: "Midnight Blue", topbar: "#121824", topbarEnd: "#121824", thead: "#182132", accent: "#2563eb", darkScheme: "midnight" },
  { id: "stealth-olive", name: "Rangeman Olive", topbar: "#111813", topbarEnd: "#1a241c", thead: "#1b261d", accent: "#f59e0b", darkScheme: "olive" }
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
    tags: ["No Bezel", "Bezel Broken", "No Band", "Band Broken"]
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
  { hex: "#434343", label: "Black Bezel" },
  { hex: "#999999", label: "Grey / Metal" },
  { hex: "#cccccc", label: "Light Grey" },
  { hex: "#f3f3f3", label: "Transparent" },
  { hex: "#ff0000", label: "Red" },
  { hex: "#cc4125", label: "Brown-Red" },
  { hex: "#e06666", label: "Orange-Red" },
  { hex: "#ead1dc", label: "Pink" },
  { hex: "#ffef2e", label: "Yellow" },
  { hex: "#e3f781", label: "Yellow-Green" },
  { hex: "#b6d7a8", label: "Green" },
  { hex: "#ace6de", label: "Tiffany" },
  { hex: "#acdeff", label: "Light Blue" },
  { hex: "#3c78d8", label: "Deep Blue" },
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


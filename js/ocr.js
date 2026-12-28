// Single-Watch OCR + Bulk Batch Importer (Funbid/Buyee Screenshot, PDF, or Copy-Paste Table)
import { round2, round5 } from "./constants.js";

export const GEMINI_MODELS = ["gemini-helium", "gemini-4-hydrogen", "gemini-3.8-flash"];

let tesseractPromise = null;

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!tesseractPromise) {
    tesseractPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
      s.onload = () => resolve(window.Tesseract);
      s.onerror = () => reject(new Error("Failed to load Tesseract.js OCR library"));
      document.head.appendChild(s);
    });
  }
  return tesseractPromise;
}

const MODEL_REGEX = /\b((?:GW[FNBXSM]?|DW[FX]?|GA[BSW]?|GB[DX]?|GD|GL[XS]?|GM[ABWS]?|GR|GS|GST|MTG|MRG|GWG|GG|GN|GPW|GPR|GXW?|AWG|AW|BG[DW]?|BGA|BGD|PRT|PRW|PRG|SGW|W|A|F|CA|DBC|MDV|EF[RS]?|OCW)[-\s]?\d{2,4}[A-Z]{0,4}(?:-[0-9A-Z]{1,5})?)\b/i;

function extractNum(str) {
  const m = String(str || "").match(/([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)/);
  return m ? parseFloat(m[1].replace(/,/g, "")) : 0;
}

function extractDualHKDAndJPY(cellText) {
  const s = String(cellText || "");
  const hkdM = s.match(/([0-9,.]+)\s*(?:港幣|HKD)/i) || s.match(/(?:HK\$|\$)\s*([0-9,.]+)/i);
  const jpyM = s.match(/(?:日幣|¥|￥)\s*([0-9,.]+)\s*円?/i) || s.match(/([0-9,.]+)\s*円/i);
  return {
    hkd: hkdM ? parseFloat(hkdM[1].replace(/,/g, "")) || 0 : 0,
    jpy: jpyM ? parseFloat(jpyM[1].replace(/,/g, "")) || 0 : 0
  };
}

// ==================== SINGLE ORDER PARSER ====================
export function parseOrderText(rawText) {
  const text = String(rawText || "").trim();
  const result = {
    rawText: text,
    model: "",
    orderId: "",
    proxyService: "",
    proxyUrl: "",
    purchaseDate: "",
    foreignCurrency: "JPY",
    foreignPrice: "",
    unitPriceHKD: "",
    fxRate: "",
    serviceFee: "",
    serviceFeeCurrency: "HKD",
    localShipping: "",
    tax: "",
    discount: "",
    itemGrade: "Pre-Owned",
    conditions: [],
    notes: ""
  };

  if (!text) return result;
  const lower = text.toLowerCase();

  const urlMatch = text.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch) result.proxyUrl = urlMatch[0];

  const orderMatch = text.match(/\b((?:HK|HJS)\d{5,9}|[a-z]\d{9,11})\b/i);
  if (orderMatch) result.orderId = orderMatch[1];

  if (lower.includes("funbid") || lower.includes("letao") || lower.includes("港幣")) {
    if (lower.includes("mercari") || lower.includes("メルカリ")) result.proxyService = "Funbid (Mercari)";
    else if (lower.includes("rakuten") || lower.includes("楽天")) result.proxyService = "Funbid (Rakuten)";
    else result.proxyService = "Funbid (Yahoo)";
    result.serviceFeeCurrency = "HKD";
  } else if (lower.includes("buyee")) {
    result.proxyService = lower.includes("mercari") ? "Buyee (Mercari)" : "Buyee (Yahoo)";
    result.serviceFeeCurrency = "JPY";
  } else if (lower.includes("mercari") || lower.includes("メルカリ")) {
    result.proxyService = "Mercari (ofungo)";
    result.serviceFeeCurrency = "JPY";
  } else if (lower.includes("carousell")) {
    result.proxyService = "Carousell";
    result.foreignCurrency = "HKD";
  } else if (lower.includes("facebook") || lower.includes("fb group")) {
    result.proxyService = "FB Group";
    result.foreignCurrency = "HKD";
  }

  const modelMatch = text.match(MODEL_REGEX);
  if (modelMatch) result.model = modelMatch[1].toUpperCase().replace(/\s+/g, "-");

  const isoDate = text.match(/\b(202\d)[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoDate) result.purchaseDate = `${isoDate[1]}-${isoDate[2].padStart(2, "0")}-${isoDate[3].padStart(2, "0")}`;

  const dual = extractDualHKDAndJPY(text);
  if (dual.jpy > 0) result.foreignPrice = String(dual.jpy);
  if (dual.hkd > 0) result.unitPriceHKD = String(dual.hkd);
  if (dual.hkd > 0 && dual.jpy > 0) {
    result.fxRate = String(round5(dual.hkd / dual.jpy));
  }

  const feeMatch = text.match(/(?:service\s*fee|代購費|手續費|服務費)[:\s]*(?:HK\$|\$|¥|￥)?\s*([0-9,.]+)/i);
  if (feeMatch) result.serviceFee = feeMatch[1].replace(/,/g, "");

  const shipMatch = text.match(/(?:local\s*shipping|日本運費|國內運費|送料)[:\s]*(?:HK\$|\$|¥|￥)?\s*([0-9,.]+)/i);
  if (shipMatch) result.localShipping = shipMatch[1].replace(/,/g, "");

  const discMatch = text.match(/(?:discount|coupon|折扣|優惠|折抵)[:\s]*-?(?:HK\$|\$|¥|￥)?\s*([0-9,.]+)/i);
  if (discMatch) result.discount = discMatch[1].replace(/,/g, "");

  if (lower.includes("brand new") || lower.includes("未使用") || lower.includes("新品")) {
    result.itemGrade = "Brand New";
  }
  if (lower.includes("full set") || (lower.includes("box") && lower.includes("manual"))) result.conditions.push("Full Set");
  else if (lower.includes("box") || lower.includes("箱付")) result.conditions.push("w/ Box");
  else result.conditions.push("Watch Only");

  if (lower.includes("no bezel") || lower.includes("ベゼルなし")) result.conditions.push("No Bezel");
  if (lower.includes("bezel broken") || lower.includes("加水分解")) result.conditions.push("Bezel Broken");
  if (lower.includes("junk") || lower.includes("ジャンク") || lower.includes("不動")) result.conditions.push("Cannot Power On");

  return result;
}

export async function runBrowserOCR(imageFile, onProgress) {
  const notify = (msg) => typeof onProgress === "function" && onProgress(msg);
  notify("Loading OCR engine...");
  const Tesseract = await loadTesseract();
  notify("Scanning screenshot (EN + JP)...");
  const res = await Tesseract.recognize(imageFile, "eng+jpn", {
    logger: (m) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") {
        notify(`Reading text... ${Math.round(m.progress * 100)}%`);
      }
    }
  });
  return parseOrderText(res?.data?.text || "");
}

export async function runGeminiVisionOCR(imageFile, apiKey, onProgress) {
  const notify = (msg) => typeof onProgress === "function" && onProgress(msg);
  notify("Analyzing screenshot with Gemini Vision...");
  const base64 = await fileToBase64(imageFile);

  const prompt = `Extract watch purchase order details from this screenshot (Funbid, Buyee, Mercari, Yahoo Auctions JP, Carousell, or Facebook).
Return ONLY valid JSON:
{
  "model": "G-Shock or Casio model number e.g. DW-6300-1A",
  "orderId": "Order or Auction ID e.g. b1241124919 or HK406994",
  "proxyService": "One of: Funbid (Yahoo), Funbid (Mercari), Buyee (Yahoo), Buyee (Mercari), Carousell, FB Group, Mercari (ofungo), Other",
  "purchaseDate": "YYYY-MM-DD",
  "foreignCurrency": "JPY or HKD or GBP or MYR",
  "foreignPrice": "numeric JPY price e.g. 7500",
  "unitPriceHKD": "numeric actual HKD paid e.g. 395.30",
  "serviceFee": "numeric string",
  "serviceFeeCurrency": "HKD or JPY",
  "tax": "numeric string",
  "localShipping": "numeric string",
  "discount": "numeric string",
  "itemGrade": "Pre-Owned or Brand New",
  "conditions": ["subset of: Watch Only, w/ Box, Full Set, Like New Condition, Little Used Condition, Used Condition, Heavy Used Condition, No Bezel, Bezel Broken, No Band, Band Broken, Faded LCD, Scratched Glass, No BackLight, Cannot Power On, Others"],
  "notes": "any extra edition or defect details"
}`;

  const parsed = await callGeminiJSON(apiKey, prompt, imageFile.type || "image/jpeg", base64, notify);
  const out = { ...parseOrderText(""), ...parsed };
  const hkd = parseFloat(out.unitPriceHKD) || 0;
  const foreign = parseFloat(out.foreignPrice) || 0;
  if (hkd > 0 && foreign > 0) out.fxRate = String(round5(hkd / foreign));
  return out;
}

// ==================== BULK BATCH IMPORTER (10-20 WATCHES AT ONCE) ====================

function extractCellLines(td) {
  if (!td) return [];
  const doc = td.ownerDocument;
  const clone = td.cloneNode(true);
  const makeNl = () => (doc && typeof doc.createTextNode === "function" ? doc.createTextNode("\n") : "\n");

  if (typeof clone.querySelectorAll === "function") {
    for (const br of [...clone.querySelectorAll("br")]) {
      if (typeof br.replaceWith === "function") {
        br.replaceWith(makeNl());
      } else if (br.parentNode && typeof br.parentNode.insertBefore === "function") {
        br.parentNode.insertBefore(makeNl(), br);
        br.parentNode.removeChild(br);
      }
    }
    for (const blk of [...clone.querySelectorAll("div, p, li")]) {
      if (blk.parentNode && typeof blk.parentNode.insertBefore === "function") {
        blk.parentNode.insertBefore(makeNl(), blk);
        blk.parentNode.insertBefore(makeNl(), blk.nextSibling || null);
      }
    }
  }

  return String(clone.textContent || "")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function cleanFunbidItemId(val) {
  const s = String(val || "").trim();
  const glued = s.match(/^HK\d+([a-z]?\d{8,12}|m\d{8,13})$/i);
  if (glued) return glued[1];
  return s;
}

function resolveFunbidUrl(href) {
  const raw = String(href || "").trim();
  if (!raw || /^(?:javascript:|#)/i.test(raw)) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith("//")) return `https:${raw}`;
  if (raw.startsWith("/")) return `https://www.letao.com.hk${raw}`;
  return raw;
}

function extractFunbidIdAndLink(td, tr) {
  const lines = extractCellLines(td);
  const isHkOrder = (s) => /^HK\d+$/i.test(String(s || "").trim());
  const isItemHref = (href) => /item\.php|aID=|auctions\.yahoo|mercari|rakuten/i.test(href);

  const cellLinks = td && typeof td.querySelectorAll === "function"
    ? [...td.querySelectorAll("a[href]")].filter((a) => resolveFunbidUrl(a.getAttribute("href")))
    : [];

  let funbidOrderNo = lines.find((line) => isHkOrder(line)) || "";
  if (!funbidOrderNo && lines[0]) {
    const leadHk = lines[0].match(/^(HK\d+)/i);
    if (leadHk) funbidOrderNo = leadHk[1];
  }

  let itemLink =
    cellLinks.find((a) => {
      const txt = String(a.textContent || "").trim();
      return txt && !isHkOrder(txt);
    }) ||
    cellLinks.find((a) => isItemHref(resolveFunbidUrl(a.getAttribute("href")))) ||
    null;

  if (!itemLink && tr && typeof tr.querySelectorAll === "function") {
    itemLink =
      [...tr.querySelectorAll("a[href]")].find((a) => isItemHref(resolveFunbidUrl(a.getAttribute("href")))) ||
      null;
  }

  const itemHref = resolveFunbidUrl(itemLink?.getAttribute("href") || "");
  let itemId = "";

  if (lines.length >= 2) {
    const secondCandidate = !isHkOrder(lines[1]) ? lines[1] : lines.find((line) => !isHkOrder(line)) || "";
    itemId = cleanFunbidItemId(secondCandidate);
  } else if (itemLink) {
    const linkText = String(itemLink.textContent || "").trim();
    if (linkText && !isHkOrder(linkText)) itemId = cleanFunbidItemId(linkText);
  }

  if (!itemId && lines.length === 1) {
    const cleaned = cleanFunbidItemId(lines[0]);
    if (cleaned !== lines[0]) itemId = cleaned;
    else if (!isHkOrder(lines[0])) itemId = lines[0];
  }

  if (!itemId && itemHref) {
    const aidMatch = itemHref.match(/[?&]aID=([a-z]?\d{8,12})/i);
    if (aidMatch) itemId = aidMatch[1];
  }

  const proxyUrl =
    itemHref ||
    (itemId && /^[a-z]?\d{8,12}$/i.test(itemId) ? `https://page.auctions.yahoo.co.jp/jp/auction/${itemId}` : "");

  return {
    orderId: itemId || funbidOrderNo,
    funbidOrderNo,
    proxyUrl
  };
}

export function detectBulkPlatform(htmlStr, plainText, selectedProxy = "") {
  const combined = `${htmlStr || ""}\n${plainText || ""}`;
  if (/包裹編號|Fun\s*Dollar|letao\.com|funbid|港幣|\bHK\d{5,8}\b/i.test(combined)) {
    return "funbid";
  }
  if (/buyee\.jp|\bbuyee\b|Inspection\s*Plan|Standard\s*Plan|Lite\s*Plan/i.test(combined)) {
    return "buyee";
  }
  return /buyee/i.test(String(selectedProxy || "")) ? "buyee" : "funbid";
}

let bulkSrcSeq = 0;
function makeSourceRowId() {
  bulkSrcSeq += 1;
  return `src_${Date.now()}_${bulkSrcSeq}_${Math.random().toString(36).slice(2, 6)}`;
}

export function splitEqualExact(total, count, decimals = 2) {
  const n = Math.floor(Number(count) || 0);
  if (n <= 0) return [];
  const factor = Math.pow(10, decimals);
  const num = Number(total) || 0;
  const sign = num < 0 ? -1 : 1;
  const units = Math.round(Math.abs(num) * factor);
  const base = Math.floor(units / n);
  const rem = units - base * n;
  return Array.from({ length: n }, (_, i) => {
    const val = (sign * (base + (i < rem ? 1 : 0))) / factor;
    return Number(val.toFixed(decimals));
  });
}

export function splitProportionalExact(total, weights, decimals = 2) {
  const n = Array.isArray(weights) ? weights.length : 0;
  if (n === 0) return [];
  const cleanW = weights.map((w) => Math.max(0, Number(w) || 0));
  const weightSum = cleanW.reduce((s, w) => s + w, 0);
  if (weightSum <= 0) return splitEqualExact(total, n, decimals);

  const factor = Math.pow(10, decimals);
  const num = Number(total) || 0;
  const sign = num < 0 ? -1 : 1;
  const totalUnits = Math.round(Math.abs(num) * factor);

  const floors = [];
  const fracs = [];
  for (let i = 0; i < n; i++) {
    const quota = (cleanW[i] / weightSum) * totalUnits;
    const fl = Math.floor(quota);
    floors.push(fl);
    fracs.push({ i, frac: quota - fl });
  }

  const leftover = totalUnits - floors.reduce((s, v) => s + v, 0);
  fracs.sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < leftover; k++) {
    floors[fracs[k].i] += 1;
  }

  return floors.map((u) => Number(((sign * u) / factor).toFixed(decimals)));
}

export function applyFunbidSharedOrderSplits(rows, enabled = true) {
  if (!Array.isArray(rows) || !rows.length) return { groupCount: 0, affectedRows: 0 };

  // Reset shared-order metadata on all rows first
  for (const r of rows) {
    r.sharedOrderId = "";
    r.sharedOrderSize = 0;
    r.sharedOrderIndex = 0;
    r.sharedOrderApplied = false;
  }

  // Group rows by normalized HK# order number (only rows with raw Funbid snapshot)
  const byOrder = new Map();
  for (const r of rows) {
    const hkNo = String(r.funbidOrderNo || "").trim().toUpperCase();
    if (!/^HK\d+$/i.test(hkNo) || !r._rawShared) continue;
    if (!byOrder.has(hkNo)) byOrder.set(hkNo, []);
    byOrder.get(hkNo).push(r);
  }

  let groupCount = 0;
  let affectedRows = 0;

  for (const [hkNo, groupRows] of byOrder.entries()) {
    // Sub-group by _sourceRowId so manual ÷N splits still count as one Funbid slot
    const slots = [];
    const slotMap = new Map();
    for (const r of groupRows) {
      const sKey = r._sourceRowId || makeSourceRowId();
      if (!r._sourceRowId) r._sourceRowId = sKey;
      if (!slotMap.has(sKey)) {
        const slot = { rawShared: r._rawShared, subRows: [] };
        slotMap.set(sKey, slot);
        slots.push(slot);
      }
      slotMap.get(sKey).subRows.push(r);
    }

    if (slots.length < 2) continue;

    groupCount += 1;
    affectedRows += groupRows.length;

    const totalLocal = round2(slots.reduce((s, sl) => s + (Number(sl.rawShared.localShipping) || 0), 0));
    const totalFee = round2(slots.reduce((s, sl) => s + (Number(sl.rawShared.serviceFee) || 0), 0));
    const totalDisc = round2(slots.reduce((s, sl) => s + Math.abs(Number(sl.rawShared.discount) || 0), 0));
    const slotWeights = slots.map((sl) => sl.subRows.reduce((s, r) => s + (Number(r.unitPriceHKD) || 0), 0));

    // Option 2B: Local$ & Fee$ equal split; Disc$ proportional by Paid HK$
    const slotLocals = enabled
      ? splitEqualExact(totalLocal, slots.length, 2)
      : slots.map((sl) => Number(sl.rawShared.localShipping) || 0);
    const slotFees = enabled
      ? splitEqualExact(totalFee, slots.length, 2)
      : slots.map((sl) => Number(sl.rawShared.serviceFee) || 0);
    const slotDiscs = enabled
      ? splitProportionalExact(totalDisc, slotWeights, 2)
      : slots.map((sl) => Math.abs(Number(sl.rawShared.discount) || 0));

    let runningIdx = 0;
    slots.forEach((slot, sIdx) => {
      const sub = slot.subRows;
      const locals = sub.length > 1 ? splitEqualExact(slotLocals[sIdx], sub.length, 2) : [slotLocals[sIdx]];
      const fees = sub.length > 1 ? splitEqualExact(slotFees[sIdx], sub.length, 2) : [slotFees[sIdx]];
      const discs = sub.length > 1 ? splitEqualExact(slotDiscs[sIdx], sub.length, 2) : [slotDiscs[sIdx]];

      sub.forEach((r, k) => {
        runningIdx += 1;
        r.localShipping = locals[k];
        r.serviceFee = fees[k];
        r.discount = Math.abs(discs[k]);

        if (r._splitOrigin) {
          r._splitOrigin.localShipping = slotLocals[sIdx];
          r._splitOrigin.serviceFee = slotFees[sIdx];
          r._splitOrigin.discount = Math.abs(slotDiscs[sIdx]);
        }

        const hkd = Number(r.unitPriceHKD) || 0;
        const jpy = Number(r.foreignPrice) || 0;
        r.fxRate = hkd > 0 && jpy > 0 ? round5(hkd / jpy) : 0;
        r.totalCost = round2(
          hkd + (Number(r.serviceFee) || 0) + (Number(r.tax) || 0) + (Number(r.localShipping) || 0) + (Number(r.intlShipping) || 0) - Math.abs(Number(r.discount) || 0)
        );
        r.sharedOrderId = hkNo;
        r.sharedOrderSize = groupRows.length;
        r.sharedOrderIndex = runningIdx;
        r.sharedOrderApplied = Boolean(enabled);
      });
    });
  }

  return { groupCount, affectedRows };
}

function parseFunbidBulkTable(htmlStr, plainText) {
  const items = [];

  // Prefer HTML table parsing when available (preserves images, links & exact columns!)
  if (htmlStr && /<tr[\s>]/i.test(htmlStr)) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlStr, "text/html");
    const trs = [...doc.querySelectorAll("tr")];

    for (const tr of trs) {
      const tds = [...tr.querySelectorAll("td")];
      if (tds.length < 6) continue;

      const cellTexts = tds.map((td) => (td.textContent || "").replace(/\s+/g, " ").trim());
      // Skip header or total summary row ("共 10 件")
      if (cellTexts.some((t) => /包裹編號|第一次付款|得標價|共\s*\d+\s*件/.test(t))) continue;

      // Funbid Consolidated Parcel Table layout (12-13 cols):
      // Col0: 包裹編號 | Col1: 圖像 | Col2: 訂單/商品ID | Col3: 重量(kg) | Col4: 得標價(HKD+JPY)
      // Col5: 代工費 | Col6: Fun Dollar折抵 | Col7: 活動折扣 | Col8: 日本消費稅 | Col9: 日本運費 | Col10: 日本手續費 | Col11: 其他 | Col12: 總計
      const imgEl = tr.querySelector("img");
      const { orderId, funbidOrderNo, proxyUrl } = extractFunbidIdAndLink(tds[2], tr);

      const weightKg = parseFloat(cellTexts[3]) || 0;
      const bid = extractDualHKDAndJPY(cellTexts[4]);
      if (bid.hkd === 0 && bid.jpy === 0) continue;

      const proxySvcFee = extractNum(cellTexts[5]);
      const funDollar = extractNum(cellTexts[6]);
      const promoDisc = extractNum(cellTexts[7]);
      const tax = extractDualHKDAndJPY(cellTexts[8]).hkd || extractNum(cellTexts[8]);
      const localShip = extractDualHKDAndJPY(cellTexts[9]).hkd || extractNum(cellTexts[9]);
      const jpHandling = extractDualHKDAndJPY(cellTexts[10]).hkd || extractNum(cellTexts[10]);
      const otherFee = extractDualHKDAndJPY(cellTexts[11]).hkd || extractNum(cellTexts[11]);

      const serviceFee = round2(proxySvcFee + jpHandling + otherFee);
      const discount = round2(funDollar + promoDisc);
      const fxRate = bid.hkd > 0 && bid.jpy > 0 ? round5(bid.hkd / bid.jpy) : 0;
      const totalCost = round2(bid.hkd + serviceFee + tax + localShip - discount);

      items.push({
        platform: "funbid",
        _sourceRowId: makeSourceRowId(),
        _rawShared: { localShipping: localShip, serviceFee, discount },
        parcelNo: cellTexts[0] || "",
        photoUrl: imgEl?.getAttribute("src") || "",
        orderId,
        funbidOrderNo,
        model: "",
        weightKg,
        foreignCurrency: "JPY",
        foreignPrice: bid.jpy,
        unitPriceHKD: bid.hkd,
        fxRate,
        serviceFee,
        serviceFeeCurrency: "HKD",
        tax,
        localShipping: localShip,
        intlShipping: 0,
        discount,
        totalCost,
        proxyUrl,
        itemGrade: "Pre-Owned",
        conditions: ["Watch Only", "Used Condition"],
        labelNotes: ""
      });
    }
  }

  // Fallback: Plain text line parser (tab-separated copy-paste / OCR)
  if (items.length === 0 && plainText) {
    const lines = plainText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      if (/包裹編號|得標價|共\s*\d+\s*件/.test(line)) continue;
      const dual = extractDualHKDAndJPY(line);
      if (dual.hkd > 0 || dual.jpy > 0) {
        const gluedM = line.match(/\b(HK\d+)([a-z]?\d{8,12}|m\d{8,13})\b/i);
        const aucM = gluedM ? [gluedM[2], gluedM[2]] : line.match(/\b([a-z]\d{8,12}|\d{9,11}|m\d{8,13})\b/i);
        const hkM = gluedM ? [gluedM[1], gluedM[1]] : line.match(/\b(HK\d{5,8})\b/i);
        const itemId = aucM ? cleanFunbidItemId(aucM[1]) : "";
        const funbidOrderNo = hkM ? hkM[1] : "";
        const wM = line.match(/\b(0\.\d{2,3}|[1-9]\.\d{2,3})\b/);
        const modelM = line.match(MODEL_REGEX);
        const fxRate = dual.hkd > 0 && dual.jpy > 0 ? round5(dual.hkd / dual.jpy) : 0;
        items.push({
          platform: "funbid",
          _sourceRowId: makeSourceRowId(),
          _rawShared: { localShipping: 0, serviceFee: 0, discount: 0 },
          parcelNo: "",
          photoUrl: "",
          orderId: itemId || funbidOrderNo,
          funbidOrderNo,
          model: modelM ? modelM[1].toUpperCase() : "",
          weightKg: wM ? parseFloat(wM[1]) : 0,
          foreignCurrency: "JPY",
          foreignPrice: dual.jpy,
          unitPriceHKD: dual.hkd,
          fxRate,
          serviceFee: 0,
          serviceFeeCurrency: "HKD",
          tax: 0,
          localShipping: 0,
          intlShipping: 0,
          discount: 0,
          totalCost: dual.hkd,
          proxyUrl: itemId && /^[a-z]?\d{8,12}$/i.test(itemId) ? `https://page.auctions.yahoo.co.jp/jp/auction/${itemId}` : "",
          itemGrade: "Pre-Owned",
          conditions: ["Watch Only", "Used Condition"],
          labelNotes: ""
        });
      }
    }
  }

  return items;
}

// Placeholder parser isolated for Buyee until user shares a Buyee shipment table sample
function parseBuyeeBulkTable(_htmlStr, plainText) {
  const items = [];
  if (!plainText) return items;

  const lines = plainText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const dual = extractDualHKDAndJPY(line);
    const idM = line.match(/\b([a-z]\d{9,11}|m\d{9,12})\b/i);
    if (!idM || dual.jpy <= 0) continue;

    const modelM = line.match(MODEL_REGEX);
    const fxRate = dual.hkd > 0 && dual.jpy > 0 ? round5(dual.hkd / dual.jpy) : 0;
    const itemId = idM[1];
    items.push({
      platform: "buyee",
      parcelNo: "",
      photoUrl: "",
      orderId: itemId,
      funbidOrderNo: "",
      model: modelM ? modelM[1].toUpperCase() : "",
      weightKg: 0,
      foreignCurrency: "JPY",
      foreignPrice: dual.jpy,
      unitPriceHKD: dual.hkd,
      fxRate,
      serviceFee: 0,
      serviceFeeCurrency: "JPY",
      tax: 0,
      localShipping: 0,
      intlShipping: 0,
      discount: 0,
      totalCost: dual.hkd,
      proxyUrl: /^m\d+/i.test(itemId)
        ? `https://jp.mercari.com/item/${itemId}`
        : `https://page.auctions.yahoo.co.jp/jp/auction/${itemId}`,
      itemGrade: "Pre-Owned",
      conditions: ["Watch Only", "Used Condition"],
      labelNotes: ""
    });
  }

  return items;
}

// 1. Parse pasted Funbid / Buyee HTML Table or Tab-separated text (Ctrl+C -> Ctrl+V from browser!)
export function parseBulkPastedTableWithMeta(htmlStr, plainText, selectedProxy = "") {
  const platform = detectBulkPlatform(htmlStr, plainText, selectedProxy);
  const items =
    platform === "buyee"
      ? parseBuyeeBulkTable(htmlStr, plainText)
      : parseFunbidBulkTable(htmlStr, plainText);
  return { platform, items };
}

export function parseBulkPastedTable(htmlStr, plainText, selectedProxy = "") {
  return parseBulkPastedTableWithMeta(htmlStr, plainText, selectedProxy).items;
}

// 2. Upload Funbid/Buyee Consolidated Screenshot OR PDF -> Extract ALL 10-20 rows!
export async function runBulkFileExtract(file, geminiApiKey, onProgress) {
  const notify = (msg) => typeof onProgress === "function" && onProgress(msg);
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

  if (geminiApiKey) {
    notify(`Extracting all watches from ${isPdf ? "PDF" : "screenshot"} via Gemini Vision AI...`);
    const base64 = await fileToBase64(file);

    const prompt = `This image or PDF is a consolidated Japanese proxy watch shipment table (such as Funbid / Letao or Buyee) containing multiple watches (often 5-25 rows).
Extract EVERY single watch row (ignore the header row and bottom "共 N 件" summary total row).
For Funbid tables:
- parcelNo: 包裹編號 (e.g. "223922")
- orderId: ONLY the 2nd line Yahoo/Mercari item ID under 訂單/商品ID (e.g. "q1245534401", "t1219043003", "1219363164", "m1234567890"). NEVER include or concatenate the Funbid "HK..." order number!
- funbidOrderNo: HK order code on the 1st line only (e.g. "HK453507", "HK406994")
- weightKg: number from 重量(kg) (e.g. 0.074)
- unitPriceHKD: HKD amount from 得標價 (e.g. 53.6)
- foreignPrice: JPY amount from 得標價 (e.g. 1000)
- discount: SUM of Fun Dollar折抵 + 活動折扣 in HKD (e.g. 30 + 1.7 = 31.7)
- tax: HKD amount from 日本消費稅 (0 if --)
- localShipping: HKD amount from 日本運費 (0 if --)
- serviceFee: SUM of 代工(服務)費 + 日本手續費 + 其他費用 in HKD (e.g. 0 + 16.1 = 16.1)
- model: If a Casio/G-Shock model number is written in text, extract it; otherwise empty string "".

Return ONLY a valid JSON array of objects:
[
  {
    "parcelNo": "",
    "orderId": "",
    "funbidOrderNo": "",
    "model": "",
    "weightKg": 0,
    "foreignPrice": 0,
    "unitPriceHKD": 0,
    "serviceFee": 0,
    "tax": 0,
    "localShipping": 0,
    "discount": 0
  }
]`;

    const arr = await callGeminiJSON(
      geminiApiKey,
      prompt,
      isPdf ? "application/pdf" : file.type || "image/png",
      base64,
      notify
    );
    if (!Array.isArray(arr)) throw new Error("AI did not return a row list.");

    return arr.map((r) => {
      const unitPriceHKD = Number(r.unitPriceHKD) || 0;
      const foreignPrice = Number(r.foreignPrice) || 0;
      const serviceFee = Number(r.serviceFee) || 0;
      const tax = Number(r.tax) || 0;
      const localShipping = Number(r.localShipping) || 0;
      const discount = Math.abs(Number(r.discount) || 0);
      const fxRate = unitPriceHKD > 0 && foreignPrice > 0 ? round5(unitPriceHKD / foreignPrice) : 0;
      const totalCost = round2(unitPriceHKD + serviceFee + tax + localShipping - discount);
      const cleanedId = cleanFunbidItemId(r.orderId);
      const funbidOrderNo = String(r.funbidOrderNo || "").trim();
      const orderId = cleanedId || funbidOrderNo;

      return {
        platform: "funbid",
        _sourceRowId: makeSourceRowId(),
        _rawShared: { localShipping, serviceFee, discount },
        parcelNo: String(r.parcelNo || ""),
        photoUrl: "",
        orderId,
        funbidOrderNo,
        model: String(r.model || ""),
        weightKg: Number(r.weightKg) || 0,
        foreignCurrency: "JPY",
        foreignPrice,
        unitPriceHKD,
        fxRate,
        serviceFee,
        serviceFeeCurrency: "HKD",
        tax,
        localShipping,
        intlShipping: 0,
        discount,
        totalCost,
        proxyUrl: orderId && /^[a-z]?\d{8,12}$/i.test(orderId) ? `https://page.auctions.yahoo.co.jp/jp/auction/${orderId}` : "",
        itemGrade: "Pre-Owned",
        conditions: ["Watch Only", "Used Condition"],
        labelNotes: ""
      };
    });
  }

  // Without Gemini API key: PDF requires Gemini Vision; images fall back to Tesseract.js
  if (isPdf) {
    throw new Error("PDF extraction requires a free Gemini API Key in Import & Settings (or copy-paste the table directly from Funbid!).");
  }

  notify("Loading free browser OCR (for 10-20 row tables, Gemini Vision key or Ctrl+C/V table paste is much faster & more accurate)...");
  const Tesseract = await loadTesseract();
  const res = await Tesseract.recognize(file, "eng+chi_tra", {
    logger: (m) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") {
        notify(`OCR scanning table... ${Math.round(m.progress * 100)}%`);
      }
    }
  });
  return parseBulkPastedTable("", res?.data?.text || "");
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function stripJsonCodeFences(raw) {
  return String(raw || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

async function callGeminiJSON(apiKey, prompt, mimeType, base64, onProgress) {
  const notify = (msg) => typeof onProgress === "function" && onProgress(msg);
  let lastError = null;

  for (let i = 0; i < GEMINI_MODELS.length; i++) {
    const model = GEMINI_MODELS[i];
    notify(i === 0 ? `Scanning with ${model}...` : `Trying fallback model ${model}...`);

    for (let attempt = 0; attempt < 2; attempt++) {
      const generationConfig =
        attempt === 0
          ? { responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "low" } }
          : { responseMimeType: "application/json" };

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [{ text: prompt }, { inline_data: { mime_type: mimeType, data: base64 } }]
              }
            ],
            generationConfig
          })
        }
      );

      const text = await res.text();
      let data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = {};
      }

      if (!res.ok) {
        const msg = data?.error?.message || `Gemini API error (${res.status})`;
        if (attempt === 0 && res.status === 400 && /thinkingConfig|thinkingLevel/i.test(msg)) {
          continue;
        }
        const retryable =
          [404, 429, 500, 503].includes(res.status) ||
          /quota|rate.?limit|not found|overloaded|unavailable|exhausted/i.test(msg);
        if (retryable) {
          lastError = new Error(`${model}: ${msg}`);
          break;
        }
        throw new Error(msg);
      }

      const parts = data?.candidates?.[0]?.content?.parts || [];
      const nonThoughtText = parts
        .filter((p) => !p?.thought && typeof p?.text === "string")
        .map((p) => p.text)
        .join("\n")
        .trim();
      const raw = nonThoughtText || parts?.[0]?.text || "[]";
      return JSON.parse(stripJsonCodeFences(raw));
    }
  }

  throw new Error(
    `All Gemini models failed (${GEMINI_MODELS.join(" → ")}). Last error: ${lastError?.message || "Unknown error"}`
  );
}

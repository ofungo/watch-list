// 1-Click Watch List.zip Migration Importer + CSV/JSON Backup Exporter
// Parses Google Sheets HTML export ("Watch List.html" & "Band&Bezel.html") in-browser
// and links all 594 optimized WebP photos hosted on GitHub Pages via photos/manifest.json

import { formatDateISO, round2 } from "./constants.js";
import { db, doc, writeBatch } from "./firebase-config.js";

let jsZipPromise = null;
function loadJSZip() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  if (!jsZipPromise) {
    jsZipPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";
      s.onload = () => resolve(window.JSZip);
      s.onerror = () => reject(new Error("Failed to load JSZip library"));
      document.head.appendChild(s);
    });
  }
  return jsZipPromise;
}

function parseMoneyField(raw) {
  const s = String(raw || "").trim();
  if (!s || s === "-" || s === "—") return { amount: 0, currency: "HKD", isWeight: false, raw: s };
  if (/^\d+(?:\.\d+)?g$/i.test(s)) return { amount: 0, currency: "WEIGHT", isWeight: true, raw: s };

  let currency = "HKD";
  if (s.includes("¥") || s.includes("￥")) currency = "JPY";
  else if (s.includes("£")) currency = "GBP";
  else if (/^RM/i.test(s)) currency = "MYR";
  else if (/^US\$/i.test(s)) currency = "USD";

  const cleaned = s.replace(/[^0-9.\-]/g, "");
  const num = parseFloat(cleaned);
  return { amount: Number.isFinite(num) ? num : 0, currency, isWeight: false, raw: s };
}

function expandHtmlTableToGrid(htmlString) {
  const parser = new DOMParser();
  const docHtml = parser.parseFromString(htmlString, "text/html");

  // Detect grey-highlighted CSS classes (used for @Custom Bezel rows)
  const greyClasses = new Set();
  docHtml.querySelectorAll("style").forEach((st) => {
    const css = st.textContent || "";
    const matches = css.matchAll(/\.waffle\s+\.(s\d+)\{[^}]*background-color:\s*([^;\}]+)/gi);
    for (const m of matches) {
      const bg = m[2].trim().toLowerCase();
      // Grey highlight shades used in sheet (e.g. #999999, #b7b7b7, #cccccc, #666666, #808080)
      if (/^#([6-9a-c])\1\1\1\1\1$/.test(bg) || bg === "#999999" || bg === "#b7b7b7" || bg === "#8e8e8e") {
        greyClasses.add(m[1]);
      }
    }
  });

  const rows = [...docHtml.querySelectorAll("table tbody tr")];
  const grid = [];
  const spanCarry = new Map();

  for (const tr of rows) {
    const cells = [...tr.children].slice(1); // drop <th> row header
    const out = [];
    let cIdx = 0;
    let srcIdx = 0;

    while (srcIdx < cells.length || spanCarry.has(cIdx)) {
      if (spanCarry.has(cIdx)) {
        const entry = spanCarry.get(cIdx);
        out.push(entry.cell);
        if (entry.rem > 1) {
          spanCarry.set(cIdx, { rem: entry.rem - 1, cell: entry.cell });
        } else {
          spanCarry.delete(cIdx);
        }
        cIdx++;
      } else {
        const el = cells[srcIdx++];
        const rowspan = parseInt(el.getAttribute("rowspan") || "1", 10);
        const colspan = parseInt(el.getAttribute("colspan") || "1", 10);

        // Extract text preserving <br> as newline
        const clone = el.cloneNode(true);
        clone.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
        const text = (clone.textContent || "").replace(/\u200b/g, "").trim();

        const imgEl = el.querySelector("img");
        const imgSrc = imgEl ? imgEl.getAttribute("src") || "" : "";
        const linkEl = el.querySelector("a");
        const href = linkEl ? linkEl.getAttribute("href") || "" : "";
        const classList = (el.getAttribute("class") || "").split(/\s+/);
        const isGrey = classList.some((c) => greyClasses.has(c));

        const cellData = { text, imgSrc, href, isGrey };
        for (let k = 0; k < colspan; k++) {
          out.push(cellData);
          if (rowspan > 1) {
            spanCarry.set(cIdx, { rem: rowspan - 1, cell: cellData });
          }
          cIdx++;
        }
      }
    }
    grid.push(out);
  }
  return grid;
}

function splitModelAndAnnotations(rawModel) {
  const lines = String(rawModel || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return { model: "", location: "", modNote: "", extraNotes: "" };

  const model = lines[0];
  let location = "";
  const mods = [];
  const others = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^@\s*cabinet$/i.test(line)) {
      location = "Cabinet";
    } else if (line.startsWith("@")) {
      const cleaned = line.replace(/^@\s*/, "").trim();
      if (/bezel|b&b|band|dyed|custom|custome/i.test(cleaned)) {
        mods.push(cleaned.replace(/custome/gi, "Custom"));
      } else if (/cabinet|box|drawer|shelf/i.test(cleaned)) {
        location = cleaned;
      } else {
        others.push(cleaned);
      }
    } else if (/^w\//i.test(line)) {
      mods.push(line);
    } else {
      others.push(line);
    }
  }

  return {
    model,
    location,
    modNote: mods.join(" · "),
    extraNotes: others.join(" · ")
  };
}

function parseWatchListGrid(grid, photoManifest) {
  const watches = [];
  const batchMap = new Map();
  let lastBatchId = "";

  // Rows start at index 2 (Row 3 in sheet; Row 0 = headers, Row 1 = spacer)
  for (let i = 2; i < grid.length; i++) {
    const row = grid[i];
    if (!row || row.length < 18) continue;

    // Stop before footer summary rows
    const discountLabel = row[16]?.text || "";
    if (discountLabel.includes("Watch List") || discountLabel.includes("Band & Bezel")) break;
    if (i > 670) break;

    const rawBatch = (row[0]?.text || "").trim();
    if (rawBatch) lastBatchId = rawBatch;

    const rawModel = row[2]?.text || "";
    const totalCell = parseMoneyField(row[17]?.text);
    const condText = row[5]?.text || "";

    // Skip blank separator rows
    if (!rawModel && totalCell.amount === 0 && !condText) continue;

    const batchId = rawBatch || lastBatchId || "";
    const parsedModel = splitModelAndAnnotations(rawModel);

    // Map embedded photo to GitHub Pages WebP path via manifest
    const imgSrc = row[1]?.imgSrc || "";
    const photoUrl = imgSrc && photoManifest[imgSrc] ? `./${photoManifest[imgSrc]}` : "";

    const itemGrade = row[4]?.text || "Pre-Owned";
    const conditions = condText
      ? condText.split(",").map((s) => s.trim()).filter(Boolean)
      : [];

    const purchaseDate = formatDateISO(row[6]?.text || "");
    const proxyService = row[7]?.text || "";
    const proxyUrl = row[7]?.href || "";
    const modelUrl = row[2]?.href || "";

    const fxRate = parseFloat(row[8]?.text) || 0;
    const jpField = parseMoneyField(row[9]?.text);
    const qty = Math.max(1, parseInt(row[10]?.text || "1", 10) || 1);
    const unitField = parseMoneyField(row[11]?.text);
    const feeField = parseMoneyField(row[12]?.text);
    const taxField = parseMoneyField(row[13]?.text);
    const localField = parseMoneyField(row[14]?.text);
    const intlField = parseMoneyField(row[15]?.text);
    const discField = parseMoneyField(row[16]?.text);

    const saleStatusRaw = (row[18]?.text || "").trim();
    const salePriceField = parseMoneyField(row[19]?.text);
    const netProfitField = parseMoneyField(row[20]?.text);

    const isSold = saleStatusRaw.toLowerCase() === "sold" || salePriceField.amount > 0;
    const lifecycleStatus = isSold
      ? "Sold"
      : parsedModel.location === "Cabinet"
        ? "Keeper"
        : "In Stock";

    // Build initial custom label notes from modNote / extraNotes if present
    const labelExtra = [parsedModel.modNote, parsedModel.extraNotes].filter(Boolean).join("\n");

    const rowNumber = i + 1;
    const id = `w_${String(rowNumber).padStart(4, "0")}`;

    const watchDoc = {
      id,
      sortOrder: rowNumber,
      batchId,
      photoUrl,
      model: parsedModel.model || `(Row ${rowNumber})`,
      rawModel,
      modelUrl,
      itemGrade: itemGrade === "Brand New" ? "Brand New" : "Pre-Owned",
      conditions,
      location: parsedModel.location,
      modNote: parsedModel.modNote,
      notes: parsedModel.extraNotes,
      labelNotes: labelExtra,
      hasCustomHighlight: Boolean(row[2]?.isGrey || parsedModel.modNote),
      purchaseDate,
      proxyService,
      proxyUrl,
      fxRate,
      foreignCurrency: jpField.currency === "WEIGHT" ? "HKD" : jpField.amount > 0 ? jpField.currency : "JPY",
      foreignPrice: jpField.isWeight ? 0 : jpField.amount,
      weightGrams: jpField.isWeight ? jpField.raw : "",
      qty,
      unitPriceHKD: unitField.amount,
      serviceFee: feeField.amount,
      serviceFeeCurrency: feeField.currency === "JPY" ? "JPY" : "HKD",
      tax: taxField.amount,
      taxCurrency: taxField.currency === "JPY" ? "JPY" : "HKD",
      localShipping: localField.amount,
      localShippingCurrency: localField.currency === "JPY" ? "JPY" : "HKD",
      intlShipping: intlField.amount,
      discount: Math.abs(discField.amount),
      discountCurrency: discField.currency === "JPY" ? "JPY" : "HKD",
      totalCost: totalCell.amount,
      useManualTotal: true, // Preserve exact historical total from Google Sheet
      manualTotalCost: totalCell.amount,
      autoCalcUnit: false,
      lifecycleStatus,
      salesPrice: isSold ? salePriceField.amount : 0,
      netProfit: isSold ? (netProfitField.amount || round2(salePriceField.amount - totalCell.amount)) : null,
      soldDate: "",
      salesChannel: "",
      buyer: "",
      importedFromSheet: true
    };

    watches.push(watchDoc);

    if (batchId) {
      if (!batchMap.has(batchId)) {
        batchMap.set(batchId, {
          id: `batch_${batchId.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
          batchId,
          proxyService,
          fxRate,
          status: "Arrived",
          watchCount: 0,
          totalIntlShipping: 0,
          latestDate: purchaseDate
        });
      }
      const b = batchMap.get(batchId);
      b.watchCount += 1;
      b.totalIntlShipping = round2(b.totalIntlShipping + intlField.amount);
      if (purchaseDate && (!b.latestDate || purchaseDate > b.latestDate)) {
        b.latestDate = purchaseDate;
      }
    }
  }

  return { watches, batches: [...batchMap.values()] };
}

function parseBandBezelGrid(grid, photoManifest) {
  const parts = [];
  let lastBatchId = "";

  for (let i = 2; i < grid.length; i++) {
    const row = grid[i];
    if (!row || row.length < 17) continue;

    const item = (row[2]?.text || "").trim();
    const totalCell = parseMoneyField(row[16]?.text);
    // Stop when reaching the raw Shopee URL notes section below row 108
    if (i > 110 && !item) continue;
    if (!item || item.startsWith("http") || item.startsWith("===")) continue;
    if (totalCell.amount === 0 && !(row[6]?.text || "").trim()) continue;

    const rawBatch = (row[0]?.text || "").trim();
    if (rawBatch) lastBatchId = rawBatch;

    const imgSrc = row[1]?.imgSrc || "";
    const photoUrl = imgSrc && photoManifest[imgSrc] ? `./${photoManifest[imgSrc]}` : "";

    const fxRate = parseFloat(row[7]?.text) || 0;
    const jpField = parseMoneyField(row[8]?.text);
    const qty = Math.max(1, parseInt(row[9]?.text || "1", 10) || 1);
    const unitField = parseMoneyField(row[10]?.text);
    const feeField = parseMoneyField(row[11]?.text);
    const taxField = parseMoneyField(row[12]?.text);
    const localField = parseMoneyField(row[13]?.text);
    const intlField = parseMoneyField(row[14]?.text);
    const discField = parseMoneyField(row[15]?.text);
    const saleStatusRaw = (row[17]?.text || "").trim();
    const salePriceField = parseMoneyField(row[18]?.text);
    const revenueField = parseMoneyField(row[19]?.text);

    // Detect foreign price/currency (MY Shopee RM in col 8, WatchWAY £ in col 10, JPY in col 8)
    let foreignCurrency = "HKD";
    let foreignPrice = 0;
    let unitPriceHKD = unitField.amount;

    if (jpField.amount > 0 && !jpField.isWeight) {
      foreignCurrency = jpField.currency;
      foreignPrice = jpField.amount;
    } else if (unitField.currency !== "HKD" && unitField.amount > 0) {
      foreignCurrency = unitField.currency;
      foreignPrice = unitField.amount;
      unitPriceHKD = fxRate > 0 ? round2(unitField.amount * fxRate) : totalCell.amount;
    }

    const isSold = saleStatusRaw.toLowerCase() === "sold" || salePriceField.amount > 0;
    const rowNumber = i + 1;

    parts.push({
      id: `bb_${String(rowNumber).padStart(4, "0")}`,
      sortOrder: rowNumber,
      batchId: rawBatch || lastBatchId || "",
      photoUrl,
      name: item,
      itemGrade: row[4]?.text || "Brand New",
      purchaseDate: formatDateISO(row[5]?.text || ""),
      proxyService: row[6]?.text || "",
      proxyUrl: row[6]?.href || "",
      fxRate,
      foreignCurrency,
      foreignPrice,
      qty,
      unitPriceHKD,
      serviceFee: feeField.amount,
      tax: taxField.amount,
      localShipping: localField.amount,
      intlShipping: intlField.amount,
      discount: Math.abs(discField.amount),
      totalCost: totalCell.amount,
      status: isSold ? "Sold" : "In Stock",
      salesPrice: isSold ? salePriceField.amount : 0,
      netProfit: isSold ? (revenueField.amount || round2(salePriceField.amount - totalCell.amount)) : null,
      linkedWatchId: "",
      linkedWatchModel: "",
      notes: ""
    });
  }

  return parts;
}

export async function importWatchListZip(zipFile, onProgress) {
  const notify = (msg, pct) => typeof onProgress === "function" && onProgress(msg, pct);

  notify("Loading ZIP parser...", 5);
  const JSZip = await loadJSZip();

  notify("Loading GitHub Pages photo manifest...", 10);
  let photoManifest = {};
  try {
    const mRes = await fetch("./photos/manifest.json");
    if (mRes.ok) photoManifest = await mRes.json();
  } catch (err) {
    console.warn("Could not load photos/manifest.json:", err);
  }

  notify("Reading Watch List.zip...", 18);
  const zip = await JSZip.loadAsync(zipFile);

  const wlEntry = zip.file("Watch List.html") || Object.values(zip.files).find((f) => f.name.endsWith("Watch List.html"));
  const bbEntry = zip.file("Band&Bezel.html") || Object.values(zip.files).find((f) => f.name.endsWith("Band&Bezel.html"));

  if (!wlEntry) {
    throw new Error("Could not find 'Watch List.html' inside the ZIP file. Make sure you exported via File → Download → Web Page (.html).");
  }

  notify("Parsing Watch List tab (660+ watches & hyperlinks)...", 30);
  const wlHtml = await wlEntry.async("string");
  const wlGrid = expandHtmlTableToGrid(wlHtml);
  const { watches, batches } = parseWatchListGrid(wlGrid, photoManifest);

  let parts = [];
  if (bbEntry) {
    notify("Parsing Band&Bezel tab...", 42);
    const bbHtml = await bbEntry.async("string");
    const bbGrid = expandHtmlTableToGrid(bbHtml);
    parts = parseBandBezelGrid(bbGrid, photoManifest);
  }

  // Batch-write to Cloud Firestore (max 500 ops per commit; use 350 for safety)
  const ops = [
    ...watches.map((w) => ({ col: "watches", id: w.id, data: w })),
    ...parts.map((p) => ({ col: "parts", id: p.id, data: p })),
    ...batches.map((b) => ({ col: "batches", id: b.id, data: b }))
  ];

  const CHUNK = 350;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const slice = ops.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const op of slice) {
      batch.set(doc(db, op.col, op.id), op.data, { merge: true });
    }
    const pct = 45 + Math.round(((i + slice.length) / ops.length) * 55);
    notify(`Saving to Firestore (${Math.min(i + slice.length, ops.length)} / ${ops.length} records)...`, pct);
    await batch.commit();
  }

  const withPhotos = watches.filter((w) => w.photoUrl).length;
  const withLinks = watches.filter((w) => w.proxyUrl).length;

  notify("Import complete!", 100);
  return {
    watchCount: watches.length,
    photoCount: withPhotos,
    linkCount: withLinks,
    partCount: parts.length,
    batchCount: batches.length
  };
}

// Export watches or parts as portable CSV
export function exportToCSV(rows, filename) {
  if (!rows || !rows.length) return;
  const headers = Object.keys(rows[0]);
  const esc = (v) => {
    const s = Array.isArray(v) ? v.join(", ") : v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [
    headers.join(","),
    ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))
  ].join("\r\n");

  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportToJSON(payload, filename) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

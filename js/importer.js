// 1-Click Watch List.zip Migration Importer + Column C Cell Notes Importer (.xlsx & JSON) + CSV/JSON Exporter

import { formatDateISO, parseCellNote, round2, round5 } from "./constants.js";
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

  const greyClasses = new Set();
  docHtml.querySelectorAll("style").forEach((st) => {
    const css = st.textContent || "";
    const matches = css.matchAll(/\.waffle\s+\.(s\d+)\{[^}]*background-color:\s*([^;\}]+)/gi);
    for (const m of matches) {
      const bg = m[2].trim().toLowerCase();
      if (/^#([6-9a-c])\1\1\1\1\1$/.test(bg) || bg === "#999999" || bg === "#b7b7b7" || bg === "#8e8e8e") {
        greyClasses.add(m[1]);
      }
    }
  });

  const rows = [...docHtml.querySelectorAll("table tbody tr")];
  const grid = [];
  const spanCarry = new Map();

  for (const tr of rows) {
    const cells = [...tr.children].slice(1);
    const out = [];
    let cIdx = 0;
    let srcIdx = 0;

    while (srcIdx < cells.length || spanCarry.has(cIdx)) {
      if (spanCarry.has(cIdx)) {
        const entry = spanCarry.get(cIdx);
        out.push(entry.cell);
        if (entry.rem > 1) spanCarry.set(cIdx, { rem: entry.rem - 1, cell: entry.cell });
        else spanCarry.delete(cIdx);
        cIdx++;
      } else {
        const el = cells[srcIdx++];
        const rowspan = parseInt(el.getAttribute("rowspan") || "1", 10);
        const colspan = parseInt(el.getAttribute("colspan") || "1", 10);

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
          if (rowspan > 1) spanCarry.set(cIdx, { rem: rowspan - 1, cell: cellData });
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

  return { model, location, modNote: mods.join(" · "), extraNotes: others.join(" · ") };
}

function parseWatchListGrid(grid, photoManifest) {
  const watches = [];
  const batchMap = new Map();
  let lastBatchId = "";

  for (let i = 2; i < grid.length; i++) {
    const row = grid[i];
    if (!row || row.length < 18) continue;

    const discountLabel = row[16]?.text || "";
    if (discountLabel.includes("Watch List") || discountLabel.includes("Band & Bezel")) break;
    if (i > 670) break;

    const rawBatch = (row[0]?.text || "").trim();
    if (rawBatch) lastBatchId = rawBatch;

    const rawModel = row[2]?.text || "";
    const totalCell = parseMoneyField(row[17]?.text);
    const condText = row[5]?.text || "";
    if (!rawModel && totalCell.amount === 0 && !condText) continue;

    const batchId = rawBatch || lastBatchId || "";
    const parsedModel = splitModelAndAnnotations(rawModel);

    const imgSrc = row[1]?.imgSrc || "";
    const photoUrl = imgSrc && photoManifest[imgSrc] ? `./${photoManifest[imgSrc]}` : "";

    const itemGrade = row[4]?.text || "Pre-Owned";
    const conditions = condText ? condText.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const purchaseDate = formatDateISO(row[6]?.text || "");
    const proxyService = row[7]?.text || "";
    const proxyUrl = row[7]?.href || "";
    const modelUrl = row[2]?.href || "";

    const jpField = parseMoneyField(row[9]?.text);
    const qty = Math.max(1, parseInt(row[10]?.text || "1", 10) || 1);
    const unitField = parseMoneyField(row[11]?.text);
    const feeField = parseMoneyField(row[12]?.text);
    const taxField = parseMoneyField(row[13]?.text);
    const localField = parseMoneyField(row[14]?.text);
    const intlField = parseMoneyField(row[15]?.text);
    const discField = parseMoneyField(row[16]?.text);

    const parsedFx = parseFloat(row[8]?.text) || 0;
    const foreignPrice = jpField.isWeight ? 0 : jpField.amount;
    const fxRate = parsedFx || (unitField.amount > 0 && foreignPrice > 0 ? round5(unitField.amount / foreignPrice) : 0);

    const saleStatusRaw = (row[18]?.text || "").trim();
    const salePriceField = parseMoneyField(row[19]?.text);
    const netProfitField = parseMoneyField(row[20]?.text);
    const isSold = saleStatusRaw.toLowerCase() === "sold" || salePriceField.amount > 0;

    // Extract Yahoo/Mercari auction ID from proxyUrl if available
    const urlIdMatch = proxyUrl.match(/(?:aID=|auction\/|item\/|order=)([a-zA-Z0-9_-]{6,20})/i);
    const orderId = urlIdMatch ? urlIdMatch[1] : "";

    const sheetRowNum = i; // Note: index 2 in grid = Row 2 in Google Sheet (Row 1 = header, index 1 = freezebar spacer)
    const docRowNum = i + 1; // Preserve exact deterministic ID w_0003..w_0665 matching existing imports
    const id = `w_${String(docRowNum).padStart(4, "0")}`;

    watches.push({
      id,
      sortOrder: docRowNum,
      sheetRow: sheetRowNum,
      batchId,
      photoUrl,
      model: parsedModel.model || `(Row ${sheetRowNum})`,
      rawModel,
      modelUrl,
      orderId,
      itemGrade: itemGrade === "Brand New" ? "Brand New" : "Pre-Owned",
      conditions,
      location: parsedModel.location,
      modNote: parsedModel.modNote,
      notes: parsedModel.extraNotes,
      labelNotes: [parsedModel.modNote, parsedModel.extraNotes].filter(Boolean).join("\n"),
      hasCustomHighlight: Boolean(row[2]?.isGrey || parsedModel.modNote),
      purchaseDate,
      proxyService,
      proxyUrl,
      fxRate,
      foreignCurrency: jpField.currency === "WEIGHT" ? "HKD" : jpField.amount > 0 ? jpField.currency : "JPY",
      foreignPrice,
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
      useManualTotal: true,
      manualTotalCost: totalCell.amount,
      lifecycleStatus: isSold ? "Sold" : parsedModel.location === "Cabinet" ? "Keeper" : "In Stock",
      salesPrice: isSold ? salePriceField.amount : 0,
      netProfit: isSold ? (netProfitField.amount || round2(salePriceField.amount - totalCell.amount)) : null,
      soldDate: "",
      salesChannel: "",
      buyer: "",
      importedFromSheet: true
    });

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
      if (purchaseDate && (!b.latestDate || purchaseDate > b.latestDate)) b.latestDate = purchaseDate;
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
    throw new Error("Could not find 'Watch List.html' inside the ZIP file.");
  }

  notify("Parsing Watch List tab...", 30);
  const wlGrid = expandHtmlTableToGrid(await wlEntry.async("string"));
  const { watches, batches } = parseWatchListGrid(wlGrid, photoManifest);

  let parts = [];
  if (bbEntry) {
    notify("Parsing Band&Bezel tab...", 42);
    const bbGrid = expandHtmlTableToGrid(await bbEntry.async("string"));
    parts = parseBandBezelGrid(bbGrid, photoManifest);
  }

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

  notify("Import complete!", 100);
  return {
    watchCount: watches.length,
    photoCount: watches.filter((w) => w.photoUrl).length,
    linkCount: watches.filter((w) => w.proxyUrl).length,
    partCount: parts.length,
    batchCount: batches.length
  };
}

// ==================== COLUMN C CELL NOTES IMPORTER (.xlsx OR Apps Script JSON) ====================
// Google Sheets HTML export omits cell notes (black triangle). Excel (.xlsx) & Apps Script preserve 100% of them!

export async function importCellNotesFromXlsx(xlsxFile, existingWatches, onProgress) {
  const notify = (msg, pct) => typeof onProgress === "function" && onProgress(msg, pct);
  notify("Loading .xlsx reader...", 10);
  const JSZip = await loadJSZip();
  const zip = await JSZip.loadAsync(xlsxFile);

  notify("Reading Column C notes from xl/comments*.xml...", 30);
  const commentFiles = Object.keys(zip.files).filter((n) => /^xl\/comments\d*\.xml$/i.test(n));
  if (!commentFiles.length) {
    throw new Error("No cell comments/notes XML found in this .xlsx file.");
  }

  // Pick the comments file belonging to Sheet 1 (Watch List -> comments1.xml) or largest C-column note count
  const parser = new DOMParser();
  let bestNotesByRow = {};
  let bestCount = 0;

  for (const cf of commentFiles) {
    const xmlStr = await zip.file(cf).async("string");
    const xmlDoc = parser.parseFromString(xmlStr, "application/xml");
    const comments = [...xmlDoc.querySelectorAll("comment")];
    const map = {};
    let cCount = 0;
    for (const cm of comments) {
      const ref = cm.getAttribute("ref") || "";
      const m = ref.match(/^C(\d+)$/i);
      if (!m) continue;
      const rowNum = parseInt(m[1], 10);
      // Concatenate all <t> text nodes inside <text>
      const txt = [...cm.querySelectorAll("text t")].map((t) => t.textContent || "").join("").trim();
      if (txt) {
        map[rowNum] = txt;
        cCount++;
      }
    }
    if (cCount > bestCount) {
      bestCount = cCount;
      bestNotesByRow = map;
    }
  }

  if (bestCount === 0) {
    throw new Error("No Column C cell notes found inside the .xlsx file.");
  }

  return await mergeCellNotesToFirestore(bestNotesByRow, existingWatches, notify);
}

export async function importCellNotesFromJson(jsonText, existingWatches, onProgress) {
  const notify = (msg, pct) => typeof onProgress === "function" && onProgress(msg, pct);
  let raw;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new Error("Invalid JSON. Please paste the full JSON output from Apps Script.");
  }
  const map = {};
  if (Array.isArray(raw)) {
    raw.forEach((item) => {
      if (item && item.row && item.note) map[Number(item.row)] = String(item.note).trim();
    });
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      const rowNum = parseInt(String(k).replace(/^C/i, ""), 10);
      if (Number.isFinite(rowNum) && String(v || "").trim()) map[rowNum] = String(v).trim();
    }
  }
  if (!Object.keys(map).length) throw new Error("No valid row notes found in JSON.");
  return await mergeCellNotesToFirestore(map, existingWatches, notify);
}

async function mergeCellNotesToFirestore(notesBySheetRow, existingWatches, notify) {
  // Match Google Sheet row number (e.g. Row 638) -> Firestore watch ID
  // Note: In Watch List.html, index 0 = Row 1 (Header), index 1 = freezebar, index 2 = Sheet Row 2 -> doc id w_0003 (sortOrder = sheetRow + 1)!
  const byDocId = new Map(existingWatches.map((w) => [w.id, w]));
  const updates = [];

  for (const [rowKey, noteText] of Object.entries(notesBySheetRow)) {
    const sheetRow = Number(rowKey);
    // Check w_(sheetRow+1) first (standard HTML export offset with freeze spacer), fallback to w_(sheetRow)
    const candA = `w_${String(sheetRow + 1).padStart(4, "0")}`;
    const candB = `w_${String(sheetRow).padStart(4, "0")}`;
    const target = byDocId.get(candA) || byDocId.get(candB);
    if (!target) continue;

    const parsed = parseCellNote(noteText);
    const labelNotes = parsed.labelBullets.length
      ? parsed.labelBullets.map((b) => `- ${b}`).join("\n")
      : noteText;

    const patch = {
      cellNote: noteText,
      labelNotes,
      orderId: parsed.orderId || target.orderId || ""
    };
    updates.push({ id: target.id, patch });
  }

  if (!updates.length) {
    throw new Error("Could not match any notes to existing watches. Import Watch List.zip first.");
  }

  const CHUNK = 350;
  for (let i = 0; i < updates.length; i += CHUNK) {
    const slice = updates.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    slice.forEach((u) => batch.set(doc(db, "watches", u.id), u.patch, { merge: true }));
    const pct = 45 + Math.round(((i + slice.length) / updates.length) * 55);
    notify(`Merging ${Math.min(i + slice.length, updates.length)} / ${updates.length} cell notes into Firestore...`, pct);
    await batch.commit();
  }

  notify("Cell notes merged!", 100);
  return { totalFound: Object.keys(notesBySheetRow).length, updatedCount: updates.length };
}

export function exportToCSV(rows, filename) {
  if (!rows || !rows.length) return;
  const headers = Object.keys(rows[0]);
  const esc = (v) => {
    const s = Array.isArray(v) ? v.join(", ") : v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.join(","), ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))].join("\r\n");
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

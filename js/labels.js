// Exact A4 Portrait 2x9 (18 cards/page) Cut-Out Label Generator
// Matches user's Copy_of_Watch_List_-_#88.pdf layout 1-to-1
// Prioritizes Column C Cell Notes / Label Notes when present (just like Google Sheet #88 tab!)

import { getPhotoUrl } from "./cloudinary.js";
import { parseCellNote } from "./constants.js";

function escHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildLabelBulletLines(watch) {
  // If user has explicit Label Notes / Column C Cell Note bullet lines (e.g. "- w/ Tin Can Only\n- B&B turned yellow\n- Used Condition"),
  // use those exact bullets cleanly just like the #88 Google Sheet tab!
  const rawNote = (watch.labelNotes || watch.cellNote || "").trim();
  if (rawNote) {
    const parsed = parseCellNote(rawNote);
    if (parsed.labelBullets.length > 0) {
      // Include modNote if not already represented
      const out = [...parsed.labelBullets];
      if (watch.modNote) {
        const modClean = watch.modNote.trim();
        if (modClean && !out.some((b) => b.toLowerCase().includes(modClean.toLowerCase()))) {
          out.splice(Math.min(1, out.length), 0, modClean);
        }
      }
      return out;
    }
  }

  // Fallback: build from structured condition chips + modNote
  const bullets = [];
  const conds = Array.isArray(watch.conditions) ? watch.conditions : [];
  const completeness = conds.filter((c) => /watch only|box|full set/i.test(c));
  const wear = conds.filter((c) => /condition/i.test(c));
  const defects = conds.filter((c) => !completeness.includes(c) && !wear.includes(c) && c !== "Others");

  completeness.forEach((c) => bullets.push(c));
  defects.forEach((c) => bullets.push(c));

  if (watch.modNote) {
    watch.modNote
      .split(/\n|·/)
      .map((s) => s.trim().replace(/^[-•]\s*/, ""))
      .filter(Boolean)
      .forEach((line) => {
        if (!bullets.includes(line)) bullets.push(line);
      });
  }

  wear.forEach((c) => bullets.push(c));
  return bullets;
}

export function renderLabelCardHTML(watch, options = {}) {
  const { showCost = true, showQr = false, editable = false } = options;
  const batchPrefix = watch.batchId ? `#${String(watch.batchId).replace(/^#/, "")}` : "#—";
  const proxy = watch.proxyService || "";
  const headerLine = proxy ? `${batchPrefix} - ${proxy}` : batchPrefix;
  const modelLine = `${watch.itemGrade || "Pre-Owned"} / ${watch.model || ""}`;
  const bullets = buildLabelBulletLines(watch);
  const costVal = Number(watch.totalCost) || 0;
  const costText = `$ ${costVal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const imgSrc = watch.photoUrl ? getPhotoUrl(watch.photoUrl, "label") : "";

  const qrHtml = showQr
    ? `<img class="label-qr" alt="QR" src="https://api.qrserver.com/v1/create-qr-code/?size=72x72&margin=0&data=${encodeURIComponent(
        `${window.location.origin}${window.location.pathname}#watch=${watch.id}`
      )}" />`
    : "";

  const cardClasses = ["a4-label-card"];
  if (showQr) cardClasses.push("has-qr");
  if (bullets.length >= 4 || (showQr && bullets.length >= 3)) cardClasses.push("is-dense");

  return `
    <div class="${cardClasses.join(" ")}" data-watch-id="${escHtml(watch.id)}">
      <div class="a4-label-photo">
        ${
          imgSrc
            ? `<img src="${escHtml(imgSrc)}" alt="${escHtml(watch.model)}" loading="lazy" />`
            : `<div class="a4-label-nophoto">No Photo</div>`
        }
      </div>
      <div class="a4-label-body">
        <div class="a4-label-top">
          <div class="a4-label-header">${escHtml(headerLine)}</div>
          <div class="a4-label-model">${escHtml(modelLine)}</div>
        </div>
        <div class="a4-label-bullets">
          ${bullets.map((b) => `<div>- ${escHtml(b)}</div>`).join("")}
        </div>
        <div class="a4-label-footer">
          ${showCost ? `<span class="a4-label-cost">${escHtml(costText)}</span>` : `<span></span>`}
        </div>
      </div>
      ${qrHtml}
      ${
        editable
          ? `<button type="button" class="label-remove-btn no-print" data-remove-label="${escHtml(watch.id)}" title="Remove from print queue">×</button>`
          : ""
      }
    </div>
  `;
}

export function renderA4PagesHTML(watches, options = {}) {
  const PER_PAGE = 18;
  if (!watches.length) {
    return `<div class="empty-state">Select a batch (e.g. <strong>#88</strong>) or click <strong>🖨 Print Batch</strong> on any batch header bar to preview A4 cut-out labels.</div>`;
  }

  const pages = [];
  for (let i = 0; i < watches.length; i += PER_PAGE) {
    const slice = watches.slice(i, i + PER_PAGE);
    const pageNum = Math.floor(i / PER_PAGE) + 1;
    const totalPages = Math.ceil(watches.length / PER_PAGE);

    pages.push(`
      <div class="a4-sheet-wrapper">
        <div class="a4-page-meta no-print">Page ${pageNum} of ${totalPages} · ${slice.length} labels (A4 Portrait 2×9 cut-out grid)</div>
        <div class="a4-sheet">
          ${slice.map((w) => renderLabelCardHTML(w, options)).join("")}
        </div>
      </div>
    `);
  }
  return pages.join("");
}

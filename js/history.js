// Change Log, Session Undo/Redo Stack, Full Backup (.json) & Safe Merge / Full Replace Restore
// Pure ES module (no Firebase CDN imports) so unit tests run directly in Node.

const DIFF_FIELDS = [
  { key: "model", label: "Model" },
  { key: "batchId", label: "Batch" },
  { key: "lifecycleStatus", label: "Status" },
  { key: "purchaseDate", label: "Date" },
  { key: "proxyService", label: "Proxy" },
  { key: "location", label: "Location" },
  { key: "itemGrade", label: "Grade" },
  { key: "conditions", label: "Conditions" },
  { key: "customColor", label: "Color" },
  { key: "modNote", label: "Mod Note" },
  { key: "orderId", label: "Order ID" },
  { key: "labelNotes", label: "Notes" },
  { key: "foreignPrice", label: "Foreign Price" },
  { key: "unitPriceHKD", label: "Paid HK$" },
  { key: "serviceFee", label: "Fee" },
  { key: "tax", label: "Tax" },
  { key: "localShipping", label: "Local Ship" },
  { key: "intlShipping", label: "Intl Ship" },
  { key: "discount", label: "Discount" },
  { key: "totalCost", label: "Total Cost" },
  { key: "salesPrice", label: "Sales Price" },
  { key: "soldDate", label: "Sold Date" },
  { key: "salesChannel", label: "Channel" },
  { key: "photoUrl", label: "Cover Photo" },
  { key: "photos", label: "Photos" }
];

function fmtDiffVal(key, val) {
  if (key === "photos") return Array.isArray(val) ? `${val.length} photo(s)` : val ? "1 photo" : "0 photos";
  if (key === "photoUrl") return val ? (String(val).includes("res.cloudinary.com") ? "Cloudinary" : String(val).slice(0, 36)) : "—";
  if (Array.isArray(val)) return val.length ? val.join(", ") : "—";
  if (val == null || val === "") return "—";
  if (["unitPriceHKD", "serviceFee", "tax", "localShipping", "intlShipping", "discount", "totalCost", "salesPrice"].includes(key)) {
    const n = Number(val);
    return Number.isFinite(n) ? `$${n.toFixed(2)}` : String(val);
  }
  return String(val);
}

export function createUndoRedoManager(maxSize = 40) {
  const undoStack = [];
  const redoStack = [];
  return {
    push(entry) {
      undoStack.push(entry);
      if (undoStack.length > maxSize) undoStack.shift();
      redoStack.length = 0;
    },
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    peekUndo: () => undoStack[undoStack.length - 1] || null,
    peekRedo: () => redoStack[redoStack.length - 1] || null,
    popUndo() {
      const entry = undoStack.pop() || null;
      if (entry) redoStack.push(entry);
      return entry;
    },
    popRedo() {
      const entry = redoStack.pop() || null;
      if (entry) undoStack.push(entry);
      return entry;
    },
    clear() {
      undoStack.length = 0;
      redoStack.length = 0;
    },
    counts: () => ({ undo: undoStack.length, redo: redoStack.length })
  };
}

export function buildDiffSummary(beforeObj, afterObj) {
  if (!beforeObj && afterObj) return [{ field: "_doc", label: "Created", before: "—", after: afterObj.model || afterObj.orderId || afterObj.id || "Record" }];
  if (beforeObj && !afterObj) return [{ field: "_doc", label: "Deleted", before: beforeObj.model || beforeObj.orderId || beforeObj.id || "Record", after: "Removed" }];
  if (!beforeObj && !afterObj) return [];

  const diffs = [];
  for (const { key, label } of DIFF_FIELDS) {
    const bv = beforeObj[key];
    const av = afterObj[key];
    const bNorm = Array.isArray(bv) ? JSON.stringify(bv) : bv ?? "";
    const aNorm = Array.isArray(av) ? JSON.stringify(av) : av ?? "";
    if (String(bNorm) !== String(aNorm)) {
      diffs.push({
        field: key,
        label,
        before: fmtDiffVal(key, bv),
        after: fmtDiffVal(key, av)
      });
    }
  }
  return diffs;
}

// Strip oversized inline data URLs before persisting changeLog snapshots to Firestore (1MB doc limit)
function sanitizeSnapshotForLog(data) {
  if (!data || typeof data !== "object") return data;
  const copy = JSON.parse(JSON.stringify(data));
  if (typeof copy.photoUrl === "string" && copy.photoUrl.startsWith("data:") && copy.photoUrl.length > 15000) {
    copy.photoUrl = "";
  }
  if (Array.isArray(copy.photos)) {
    copy.photos = copy.photos.filter((u) => !(typeof u === "string" && u.startsWith("data:") && u.length > 15000));
  }
  return copy;
}

function makeDocRef(fsApi, col, id) {
  if (col === "settings") return fsApi.doc(fsApi.db, "settings", id || "app");
  return fsApi.doc(fsApi.db, col, id);
}

export async function applyDocSnapshots(fsApi, snapshots) {
  if (!Array.isArray(snapshots) || !snapshots.length) return;
  const CHUNK = 350;
  for (let i = 0; i < snapshots.length; i += CHUNK) {
    const slice = snapshots.slice(i, i + CHUNK);
    const batch = fsApi.writeBatch(fsApi.db);
    for (const s of slice) {
      const ref = makeDocRef(fsApi, s.col, s.id);
      if (s.data === null) batch.delete(ref);
      else batch.set(ref, s.data);
    }
    await batch.commit();
  }
}

export async function loadChangeLogs(fsApi, maxEntries = 500) {
  const snap = await fsApi.getDocs(fsApi.collection(fsApi.db, "changeLogs"));
  const logs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  logs.sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
  return logs.slice(0, maxEntries);
}

export async function recordChangeLog(fsApi, entry, currentLogs = [], maxEntries = 500) {
  const id = `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const sanitizeList = (list) =>
    (Array.isArray(list) ? list.slice(0, 80) : []).map((s) => ({
      col: s.col,
      id: s.id,
      data: sanitizeSnapshotForLog(s.data)
    }));

  const docObj = {
    id,
    timestamp: new Date().toISOString(),
    actionType: entry.actionType || "Edit",
    summary: String(entry.summary || "Updated records"),
    targetCount: Number(entry.targetCount) || (Array.isArray(entry.afterDocs) ? entry.afterDocs.length : 1),
    diffs: Array.isArray(entry.diffs) ? entry.diffs.slice(0, 25) : [],
    canRevert: Array.isArray(entry.beforeDocs) && entry.beforeDocs.length > 0 && entry.beforeDocs.length <= 80,
    beforeDocs: entry.beforeDocs && entry.beforeDocs.length <= 80 ? sanitizeList(entry.beforeDocs) : [],
    afterDocs: entry.afterDocs && entry.afterDocs.length <= 80 ? sanitizeList(entry.afterDocs) : []
  };

  // Guard total serialized size so a huge batch never fails Firestore's 1MB document cap
  const approxBytes = JSON.stringify(docObj).length;
  if (approxBytes > 750000) {
    docObj.beforeDocs = [];
    docObj.afterDocs = [];
    docObj.canRevert = false;
  }

  await fsApi.setDoc(fsApi.doc(fsApi.db, "changeLogs", id), docObj);

  // Trim oldest logs beyond maxEntries in the background
  if (currentLogs.length >= maxEntries) {
    const excess = currentLogs.slice(maxEntries - 1);
    const batch = fsApi.writeBatch(fsApi.db);
    excess.forEach((old) => {
      if (old?.id) batch.delete(fsApi.doc(fsApi.db, "changeLogs", old.id));
    });
    batch.commit().catch(() => {});
  }

  return docObj;
}

export function buildFullBackupPayload({ watches, parts, settings, changeLogs }) {
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    watches: Array.isArray(watches) ? watches : [],
    parts: Array.isArray(parts) ? parts : [],
    settings: settings && typeof settings === "object" ? settings : null,
    changeLogs: Array.isArray(changeLogs) ? changeLogs.slice(0, 500) : []
  };
}

export function validateBackupPayload(raw) {
  if (!raw || typeof raw !== "object") {
    return { valid: false, error: "File is not a valid JSON object." };
  }
  const hasWatches = Array.isArray(raw.watches);
  const hasParts = Array.isArray(raw.parts);
  if (!hasWatches && !hasParts) {
    return { valid: false, error: "Backup JSON must contain a 'watches' or 'parts' array." };
  }

  const watches = hasWatches ? raw.watches : [];
  const parts = hasParts ? raw.parts : [];

  for (const w of watches) {
    if (!w || typeof w !== "object" || !String(w.id || "").trim()) {
      return { valid: false, error: "One or more watches are missing a valid string 'id'." };
    }
  }
  for (const p of parts) {
    if (!p || typeof p !== "object" || !String(p.id || "").trim()) {
      return { valid: false, error: "One or more parts are missing a valid string 'id'." };
    }
  }

  return {
    valid: true,
    error: "",
    version: Number(raw.version) || 1,
    exportedAt: raw.exportedAt || "",
    watchCount: watches.length,
    partCount: parts.length,
    hasSettings: Boolean(raw.settings && typeof raw.settings === "object"),
    logCount: Array.isArray(raw.changeLogs) ? raw.changeLogs.length : 0
  };
}

export async function restoreBackupToFirestore(fsApi, payload, mode, currentWatches = [], currentParts = [], onProgress) {
  const notify = (msg, pct) => typeof onProgress === "function" && onProgress(msg, pct);
  const ops = [];

  const nextWatches = Array.isArray(payload.watches) ? payload.watches : [];
  const nextParts = Array.isArray(payload.parts) ? payload.parts : [];

  nextWatches.forEach((w) => ops.push({ col: "watches", id: String(w.id), data: w }));
  nextParts.forEach((p) => ops.push({ col: "parts", id: String(p.id), data: p }));
  if (payload.settings && typeof payload.settings === "object") {
    ops.push({ col: "settings", id: "app", data: payload.settings });
  }

  let deletedCount = 0;
  if (mode === "replace") {
    const keepW = new Set(nextWatches.map((w) => String(w.id)));
    const keepP = new Set(nextParts.map((p) => String(p.id)));
    currentWatches.forEach((w) => {
      if (!keepW.has(String(w.id))) {
        ops.push({ col: "watches", id: String(w.id), data: null });
        deletedCount += 1;
      }
    });
    currentParts.forEach((p) => {
      if (!keepP.has(String(p.id))) {
        ops.push({ col: "parts", id: String(p.id), data: null });
        deletedCount += 1;
      }
    });
  }

  const CHUNK = 350;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const slice = ops.slice(i, i + CHUNK);
    const batch = fsApi.writeBatch(fsApi.db);
    slice.forEach((op) => {
      const ref = makeDocRef(fsApi, op.col, op.id);
      if (op.data === null) batch.delete(ref);
      else batch.set(ref, op.data);
    });
    const pct = ops.length ? Math.round(((i + slice.length) / ops.length) * 100) : 100;
    notify(`Restoring ${Math.min(i + slice.length, ops.length)} / ${ops.length} records...`, pct);
    await batch.commit();
  }

  notify("Restore complete!", 100);
  return {
    watchCount: nextWatches.length,
    partCount: nextParts.length,
    deletedCount,
    hasSettings: Boolean(payload.settings)
  };
}

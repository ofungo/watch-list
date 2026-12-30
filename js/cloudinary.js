// Cloudinary Unsigned Upload + Remote URL Sync + Variable 1..N Gallery Helper + Dynamic Usage Stats
// Works seamlessly on mobile camera/gallery & desktop drag-and-drop

const EST_BYTES_PER_CLOUDINARY_ASSET = 130 * 1024; // ~130 KB conservative estimate when byte size wasn't recorded
const CLOUDINARY_FREE_CREDITS = 25;
const GITHUB_PAGES_PHOTOS_BASE = "https://ofungo.github.io/watch-list/";

export async function compressImageFile(file, maxDim = 900, quality = 0.84) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, width, height);

      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error("Image compression failed"));
            return;
          }
          const reader = new FileReader();
          reader.onloadend = () => {
            resolve({ blob, dataUrl: reader.result, width, height });
          };
          reader.readAsDataURL(blob);
        },
        "image/webp",
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read image file"));
    };
    img.src = url;
  });
}

export function isCloudinaryConfigured(settings) {
  return Boolean(
    settings &&
    String(settings.cloudinaryCloudName || "").trim() &&
    String(settings.cloudinaryUploadPreset || "").trim()
  );
}

export function upgradeYahooPhotoUrl(url) {
  const s = String(url || "").trim();
  if (!s) return "";
  try {
    const decoded = s.includes("%2F") || s.includes("%2f") ? decodeURIComponent(s) : s;
    const m = decoded.match(/auc-pctr\.c\.yimg\.jp\/i\/(auctions\.c\.yimg\.jp\/images\.auctions\.yahoo\.co\.jp\/[^\s"'?]+)/i);
    if (m) return `https://${m[1]}`;
    const direct = s.match(/https?:\/\/(auctions\.c\.yimg\.jp\/images\.auctions\.yahoo\.co\.jp\/[^\s"'?]+)/i);
    if (direct) return `https://${direct[1]}`;
  } catch {
    // ignore malformed URI sequence
  }
  return s;
}

export function isExternalPhotoUrl(url) {
  const s = String(url || "").trim();
  if (!/^https?:\/\//i.test(s)) return false;
  if (/res\.cloudinary\.com/i.test(s)) return false;
  if (/ofungo\.github\.io\/watch-list\/photos\//i.test(s)) return false;
  return true;
}

export function isGithubPhotoUrl(url) {
  const s = String(url || "").trim();
  return /^(?:\.\/)?photos\//i.test(s) || /ofungo\.github\.io\/watch-list\/photos\//i.test(s);
}

// Returns deduplicated photo list (0, 1, 3, 6, 7, N...) with cover photoUrl always first
export function getWatchPhotos(w) {
  const rawList = [w?.photoUrl, ...(Array.isArray(w?.photos) ? w.photos : [])];
  const out = [];
  const seen = new Set();
  for (const raw of rawList) {
    const s = String(raw || "").trim();
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

export async function uploadWatchPhoto(file, settings, onStatus) {
  const notify = (msg) => typeof onStatus === "function" && onStatus(msg);

  // If Cloudinary is configured, upload directly to Cloudinary via unsigned preset
  if (isCloudinaryConfigured(settings)) {
    notify("Optimizing photo...");
    const { blob } = await compressImageFile(file, 1200, 0.88);
    const cloudName = settings.cloudinaryCloudName.trim();
    const preset = settings.cloudinaryUploadPreset.trim();
    const folder = (settings.cloudinaryFolder || "watch-list").trim();

    notify("Uploading to Cloudinary...");
    const formData = new FormData();
    formData.append("file", blob, `watch_${Date.now()}.webp`);
    formData.append("upload_preset", preset);
    if (folder) formData.append("folder", folder);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`, {
      method: "POST",
      body: formData
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error?.message || `Cloudinary upload failed (${res.status})`);
    }
    return {
      url: data.secure_url,
      publicId: data.public_id,
      bytes: Number(data.bytes) || blob.size || 0,
      provider: "cloudinary"
    };
  }

  // Fallback: compress to compact WebP data URL so uploads still work before Cloudinary is set up
  notify("Compressing photo (local WebP fallback — configure Cloudinary in Settings for CDN URLs)...");
  const { dataUrl } = await compressImageFile(file, 640, 0.78);
  return {
    url: dataUrl,
    publicId: "",
    bytes: dataUrl.length,
    provider: "inline-webp"
  };
}

export async function uploadPhotoFromUrl(imageUrl, settings, onStatus) {
  const notify = (msg) => typeof onStatus === "function" && onStatus(msg);
  if (!isCloudinaryConfigured(settings)) {
    throw new Error("Cloudinary is not configured in Import & Settings.");
  }

  const raw = String(imageUrl || "").trim();
  const upgraded = upgradeYahooPhotoUrl(raw);
  const candidates = upgraded && upgraded !== raw ? [upgraded, raw] : [raw];

  const cloudName = settings.cloudinaryCloudName.trim();
  const preset = settings.cloudinaryUploadPreset.trim();
  const folder = (settings.cloudinaryFolder || "watch-list").trim();
  let lastErr = null;

  for (const candidate of candidates) {
    try {
      notify("Syncing remote photo to Cloudinary...");
      const formData = new FormData();
      formData.append("file", candidate);
      formData.append("upload_preset", preset);
      if (folder) formData.append("folder", folder);

      const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`, {
        method: "POST",
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || `Cloudinary URL upload failed (${res.status})`);
      return {
        url: data.secure_url,
        publicId: data.public_id,
        bytes: Number(data.bytes) || 0,
        provider: "cloudinary"
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("Cloudinary remote upload failed.");
}

export async function syncPhotosListToCloudinary(urls, settings, options = {}) {
  const {
    includeGithub = false,
    urlCache = new Map(),
    inFlight = new Map(),
    baseHref = GITHUB_PAGES_PHOTOS_BASE,
    concurrency = 3,
    onStatus
  } = options;

  const list = (urls || []).map((raw) => String(raw || "").trim()).filter(Boolean);
  const resolved = new Array(list.length);
  const bytesByUrl = {};
  let syncedCount = 0;
  let failedCount = 0;
  let addedBytes = 0;

  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, list.length || 1));

  async function processOne(idx) {
    const u = list[idx];

    if (u.startsWith("data:") || /res\.cloudinary\.com/i.test(u)) {
      resolved[idx] = u;
      return;
    }

    const isGh = isGithubPhotoUrl(u);
    const isExt = isExternalPhotoUrl(u);
    if (!isExt && !(includeGithub && isGh)) {
      resolved[idx] = u;
      return;
    }

    const fetchUrl = isGh && !/^https?:\/\//i.test(u)
      ? `${baseHref.replace(/\/$/, "")}/${u.replace(/^\.?\//, "")}`
      : u;

    if (urlCache.has(fetchUrl)) {
      const cached = urlCache.get(fetchUrl);
      resolved[idx] = cached.url;
      if (cached.bytes) bytesByUrl[cached.url] = cached.bytes;
      syncedCount += 1;
      return;
    }

    try {
      let promise = inFlight.get(fetchUrl);
      const isOwner = !promise;
      if (!promise) {
        promise = uploadPhotoFromUrl(fetchUrl, settings, onStatus);
        inFlight.set(fetchUrl, promise);
      }
      const uploaded = await promise;
      if (isOwner) {
        urlCache.set(fetchUrl, { url: uploaded.url, bytes: uploaded.bytes || 0 });
        if (uploaded.bytes) addedBytes += uploaded.bytes;
      }
      resolved[idx] = uploaded.url;
      if (uploaded.bytes) bytesByUrl[uploaded.url] = uploaded.bytes;
      syncedCount += 1;
    } catch {
      failedCount += 1;
      resolved[idx] = u;
    } finally {
      inFlight.delete(fetchUrl);
    }
  }

  async function worker() {
    while (cursor < list.length) {
      const idx = cursor++;
      await processOne(idx);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const outUrls = [];
  for (const url of resolved) {
    if (url && !outUrls.includes(url)) outUrls.push(url);
  }

  return {
    photos: outUrls,
    photoUrl: outUrls[0] || "",
    bytesByUrl,
    syncedCount,
    failedCount,
    addedBytes
  };
}

export function computeCloudinaryUsageStats(watches = [], parts = [], _settings = {}) {
  const seen = new Set();
  const knownBytes = new Map();

  const registerBytes = (mapObj) => {
    if (!mapObj || typeof mapObj !== "object") return;
    for (const [k, v] of Object.entries(mapObj)) {
      const n = Number(v) || 0;
      if (k && n > 0 && !knownBytes.has(k)) knownBytes.set(k, n);
    }
  };

  for (const w of watches) {
    registerBytes(w.photoBytes);
    for (const u of getWatchPhotos(w)) seen.add(u);
  }
  for (const p of parts) {
    registerBytes(p.photoBytes);
    const u = String(p.photoUrl || "").trim();
    if (u) seen.add(u);
  }

  let cloudinaryCount = 0;
  let githubCount = 0;
  let externalCount = 0;
  let inlineCount = 0;
  let exactTrackedCount = 0;
  let storageBytes = 0;

  for (const u of seen) {
    if (/res\.cloudinary\.com/i.test(u)) {
      cloudinaryCount += 1;
      if (knownBytes.has(u)) {
        storageBytes += knownBytes.get(u);
        exactTrackedCount += 1;
      } else {
        storageBytes += EST_BYTES_PER_CLOUDINARY_ASSET;
      }
    } else if (isGithubPhotoUrl(u)) {
      githubCount += 1;
    } else if (u.startsWith("data:")) {
      inlineCount += 1;
    } else if (/^https?:\/\//i.test(u)) {
      externalCount += 1;
    }
  }

  const totalPhotos = cloudinaryCount + githubCount + externalCount + inlineCount;
  const storageMB = Math.round((storageBytes / (1024 * 1024)) * 100) / 100;
  const storageGB = storageBytes / (1024 * 1024 * 1024);
  const storageCredits = storageGB;
  const estTransformCredits = (cloudinaryCount * 2) / 1000;
  const estTotalCredits = Math.round((storageCredits + estTransformCredits) * 100) / 100;
  const creditLimit = CLOUDINARY_FREE_CREDITS;
  const creditPct = Math.min(100, Math.round((estTotalCredits / creditLimit) * 1000) / 10);
  const storagePct = Math.min(100, Math.round((storageGB / creditLimit) * 1000) / 10);

  return {
    cloudinaryCount,
    githubCount,
    externalCount,
    inlineCount,
    totalPhotos,
    exactTrackedCount,
    estimatedCount: cloudinaryCount - exactTrackedCount,
    storageBytes,
    storageMB,
    storageGB,
    storageCredits,
    estTransformCredits,
    estTotalCredits,
    creditsRemaining: Math.max(0, Math.round((creditLimit - estTotalCredits) * 100) / 100),
    creditLimit,
    creditPct,
    storagePct
  };
}

// Optimize Cloudinary URLs for crisp fast thumbnails vs large lightbox view
export function getPhotoUrl(url, variant = "thumb") {
  if (!url) return "";
  if (url.includes("res.cloudinary.com") && url.includes("/image/upload/")) {
    const transform =
      variant === "thumb"
        ? "c_limit,w_260,h_260,f_auto,q_auto"
        : variant === "label"
          ? "c_limit,w_400,h_400,f_auto,q_auto"
          : "c_limit,w_1400,h_1400,f_auto,q_auto";
    return url.replace("/image/upload/", `/image/upload/${transform}/`);
  }
  return url;
}

// Extract Cloudinary public_id (e.g. "watch-list/abc123") from any Cloudinary delivery URL
export function extractCloudinaryPublicId(url) {
  const s = String(url || "").trim();
  if (!/res\.cloudinary\.com/i.test(s) || !s.includes("/image/upload/")) return "";
  try {
    const afterUpload = s.split("/image/upload/")[1].split(/[?#]/)[0];
    const parts = afterUpload.split("/").filter(Boolean);
    // Skip transformation segments (e.g. c_limit,w_260 or f_auto) and version segment (v12345678)
    let startIdx = 0;
    while (startIdx < parts.length) {
      const seg = parts[startIdx];
      if (/^v\d+$/.test(seg)) {
        startIdx += 1;
        break;
      }
      if (seg.includes(",") || /^(?:c|w|h|f|q|g|e|dpr|ar|b|r)_/i.test(seg)) {
        startIdx += 1;
        continue;
      }
      break;
    }
    const pathParts = parts.slice(startIdx);
    if (!pathParts.length) return "";
    const joined = decodeURIComponent(pathParts.join("/"));
    return joined.replace(/\.[a-z0-9]{2,5}$/i, "");
  } catch {
    return "";
  }
}

// Return only Cloudinary public_ids used by deletingWatches that are NOT referenced by any remaining watch or part
export function findUnsharedCloudinaryPublicIds(deletingWatches = [], allWatches = [], allParts = []) {
  const deletingIds = new Set(deletingWatches.map((w) => w.id));
  const stillReferenced = new Set();

  for (const w of allWatches) {
    if (deletingIds.has(w.id)) continue;
    for (const u of getWatchPhotos(w)) {
      const pid = extractCloudinaryPublicId(u);
      if (pid) stillReferenced.add(pid);
    }
  }
  for (const p of allParts) {
    const pid = extractCloudinaryPublicId(p?.photoUrl || "");
    if (pid) stillReferenced.add(pid);
  }

  const candidateIds = new Set();
  for (const w of deletingWatches) {
    for (const u of getWatchPhotos(w)) {
      const pid = extractCloudinaryPublicId(u);
      if (pid) candidateIds.add(pid);
    }
  }

  const publicIds = [];
  let sharedCount = 0;
  for (const pid of candidateIds) {
    if (stillReferenced.has(pid)) sharedCount += 1;
    else publicIds.push(pid);
  }
  return { publicIds, sharedCount, totalCandidates: candidateIds.size };
}

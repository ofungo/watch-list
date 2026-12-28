// Letao / Funbid / Yahoo Auctions Listing Fetcher (Option 6B Apps Script + Option 6A Bookmarklet/Clipboard)
// Extracts Purchase Date (結束時間 in HK time), Casio/G-Shock Model No., and variable 1..N high-res photos.

const MODEL_PREFIXES = [
  "MTG", "MRG", "GWF", "GWG", "GWN", "GWB", "GWX", "GWM", "GWS",
  "DWE", "DWX", "GAE", "GAB", "GAS", "GAW", "GBD", "GBX", "GLS", "GLX",
  "GMA", "GMB", "GMN", "GMS", "GMW", "GPW", "GPR", "GST", "GXW",
  "AWG", "AWM", "BGA", "BGD", "BGW", "PRT", "PRW", "PRG", "SGW",
  "MDV", "EFR", "EFS", "OCW", "DBC",
  "DW", "GW", "GA", "GB", "GD", "GF", "GL", "GM", "GN", "GR", "GS", "GX",
  "AW", "BG", "EF", "CA", "G"
];

const MODEL_EXTRACT_RE = new RegExp(
  `(?<![A-Z0-9])(${MODEL_PREFIXES.join("|")})[-\\s]?([A-Z]?\\d{2,4}[A-Z]{0,4}(?:-[0-9A-Z]{1,6})?)(?![A-Z0-9])`,
  "i"
);

const UI_NOISE_IMG_RE = /na_170x170|favicon|spacer|blank\.gif|logo|icon|badge|button|arrow|loading|banner|pixel\.|1x1/i;

export function normalizeFullWidth(str) {
  return String(str || "")
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, " ")
    .replace(/[－ー―–—−]/g, "-");
}

export function extractModelFromTitle(title) {
  const norm = normalizeFullWidth(title).replace(/\s+/g, " ").trim();
  if (!norm) return "";

  const m = norm.match(MODEL_EXTRACT_RE);
  if (!m) return "";

  const prefix = m[1].toUpperCase();
  const rest = m[2].toUpperCase();

  // Guard against bare G + year-like or non-watch tokens (e.g. "G 2026")
  if (prefix === "G" && /^20\d{2}$/.test(rest)) return "";
  return `${prefix}-${rest}`;
}

export function parseLetaoEndDate(text) {
  const norm = normalizeFullWidth(text).trim();
  if (!norm) return "";

  // Direct ISO YYYY-MM-DD (without time offset)
  const plainIso = norm.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (plainIso) {
    return `${plainIso[1]}-${plainIso[2].padStart(2, "0")}-${plainIso[3].padStart(2, "0")}`;
  }

  // ISO timestamp with timezone offset (e.g. Yahoo JP JST +09:00) -> convert to Hong Kong time (UTC+8)
  const isoWithTz = norm.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})/);
  if (isoWithTz) {
    const dt = new Date(isoWithTz[0]);
    if (!Number.isNaN(dt.getTime())) {
      const hk = new Date(dt.getTime() + 8 * 3600 * 1000);
      const y = hk.getUTCFullYear();
      const mo = String(hk.getUTCMonth() + 1).padStart(2, "0");
      const d = String(hk.getUTCDate()).padStart(2, "0");
      return `${y}-${mo}-${d}`;
    }
  }

  // Letao HK format: 結束時間：2026年09月27日 21時10分(香港時間)
  const hkEnd = norm.match(/結束時間\s*[:：]\s*(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (hkEnd) {
    return `${hkEnd[1]}-${hkEnd[2].padStart(2, "0")}-${hkEnd[3].padStart(2, "0")}`;
  }

  // Yahoo JP JST format: 終了日時：2026年09月28日 00時30分 or 2026/09/28 00:30
  const jpEnd = norm.match(/終了(?:日時|時間)?\s*[:：]?\s*(\d{4})\s*[年/-]\s*(\d{1,2})\s*[月/-]\s*(\d{1,2})\s*日?(?:\s*(\d{1,2})\s*[:時]\s*(\d{1,2}))?/);
  if (jpEnd) {
    const y = Number(jpEnd[1]);
    const mo = Number(jpEnd[2]);
    const d = Number(jpEnd[3]);
    const hh = jpEnd[4] != null ? Number(jpEnd[4]) : 12;
    const mm = jpEnd[5] != null ? Number(jpEnd[5]) : 0;
    // JST is UTC+9 -> subtract 1 hour to get HK (UTC+8)
    const utcMs = Date.UTC(y, mo - 1, d, hh - 9, mm, 0);
    const hk = new Date(utcMs + 8 * 3600 * 1000);
    return `${hk.getUTCFullYear()}-${String(hk.getUTCMonth() + 1).padStart(2, "0")}-${String(hk.getUTCDate()).padStart(2, "0")}`;
  }

  // Generic YYYY年MM月DD日
  const genericCjk = norm.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (genericCjk) {
    return `${genericCjk[1]}-${genericCjk[2].padStart(2, "0")}-${genericCjk[3].padStart(2, "0")}`;
  }

  // Embedded YYYY-MM-DD or YYYY/MM/DD
  const anyDate = norm.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (anyDate) {
    return `${anyDate[1]}-${anyDate[2].padStart(2, "0")}-${anyDate[3].padStart(2, "0")}`;
  }

  return "";
}

function dedupeAndUpgradeUrls(urls, upgradeUrlFn) {
  const out = [];
  const seen = new Set();
  for (const raw of urls || []) {
    const s = String(raw || "").trim();
    if (!s || !/^https?:\/\//i.test(s) || UI_NOISE_IMG_RE.test(s)) continue;
    const up = typeof upgradeUrlFn === "function" ? upgradeUrlFn(s) : s;
    const finalUrl = String(up || s).trim();
    if (finalUrl && !seen.has(finalUrl)) {
      seen.add(finalUrl);
      out.push(finalUrl);
    }
  }
  return out;
}

export function extractPhotosFromClipboard(htmlStr, plainText, upgradeUrlFn) {
  const trimmedPlain = String(plainText || "").trim();

  // Check for Option 6A Bookmarklet JSON payload
  if (trimmedPlain.startsWith("{") && trimmedPlain.includes("__watchListClip")) {
    try {
      const clip = JSON.parse(trimmedPlain);
      if (clip && clip.__watchListClip) {
        const photos = dedupeAndUpgradeUrls(clip.photos || [], upgradeUrlFn);
        const title = String(clip.title || "").trim();
        return {
          isClip: true,
          orderId: String(clip.orderId || "").trim(),
          title,
          model: String(clip.model || extractModelFromTitle(title) || "").trim(),
          purchaseDate: parseLetaoEndDate(clip.purchaseDate || ""),
          photos
        };
      }
    } catch {
      // Fall through to plain image/URL extraction
    }
  }

  const found = [];

  // Pull <img src="..."> from pasted HTML
  if (htmlStr) {
    for (const m of String(htmlStr).matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) {
      const src = m[1].replace(/&amp;/g, "&").trim();
      if (/^https?:\/\//i.test(src)) found.push(src);
    }
  }

  // Pull direct image URLs from plain text
  if (trimmedPlain) {
    for (const m of trimmedPlain.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
      const url = m[0].replace(/[),.;]+$/, "");
      if (/\.(?:jpg|jpeg|png|webp)(?:$|\?)/i.test(url) || /auc-pctr\.c\.yimg\.jp|auctions\.c\.yimg\.jp|res\.cloudinary\.com/i.test(url)) {
        found.push(url);
      }
    }
  }

  return {
    isClip: false,
    orderId: "",
    title: "",
    model: "",
    purchaseDate: "",
    photos: dedupeAndUpgradeUrls(found, upgradeUrlFn)
  };
}

export function extractAuctionIdFromInput(orderId, proxyUrl) {
  const oid = String(orderId || "").trim();
  if (/^[a-z]?\d{8,12}$/i.test(oid)) return oid;

  const url = String(proxyUrl || "").trim();
  const aidM = url.match(/[?&]aID=([a-z]?\d{8,12})/i);
  if (aidM) return aidM[1];
  const yM = url.match(/\/auction\/([a-z]?\d{8,12})/i);
  if (yM) return yM[1];

  return oid;
}

export async function fetchListingDetails(orderId, proxyUrl, fetcherUrl) {
  const base = String(fetcherUrl || "").trim();
  if (!base) throw new Error("Apps Script Fetcher URL is not configured yet.");

  const aID = extractAuctionIdFromInput(orderId, proxyUrl);
  if (!aID && !proxyUrl) throw new Error("Missing auction ID or listing URL.");

  const sep = base.includes("?") ? "&" : "?";
  const endpoint = `${base}${sep}aID=${encodeURIComponent(aID)}&url=${encodeURIComponent(proxyUrl || "")}`;

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 18000) : null;

  try {
    const res = await fetch(endpoint, controller ? { signal: controller.signal } : undefined);
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error("Fetcher did not return valid JSON — check Apps Script Web App deployment (Who has access: Anyone).");
    }
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Fetcher HTTP ${res.status}`);
    }

    const title = String(data.title || "").trim();
    const model = String(data.model || extractModelFromTitle(title) || "").trim();
    const purchaseDate = parseLetaoEndDate(data.purchaseDate || "");
    const photos = dedupeAndUpgradeUrls(Array.isArray(data.photos) ? data.photos : []);
    return {
      ok: true,
      aID: String(data.aID || aID),
      source: String(data.source || ""),
      title,
      model,
      purchaseDate,
      photos
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchLiveCloudinaryUsage(fetcherUrl) {
  const base = String(fetcherUrl || "").trim();
  if (!base) {
    const err = new Error("Set up your Option 6B Apps Script URL in Section 6 first.");
    err.unconfigured = true;
    throw err;
  }

  const sep = base.includes("?") ? "&" : "?";
  const endpoint = `${base}${sep}action=cloudinary_usage`;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 15000) : null;

  try {
    const res = await fetch(endpoint, controller ? { signal: controller.signal } : undefined);
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error("Apps Script did not return valid JSON — redeploy Web App (Who has access: Anyone).");
    }
    if (!res.ok || data.ok === false) {
      const err = new Error(data.error || `Cloudinary usage unavailable (HTTP ${res.status})`);
      err.unconfigured = data.configured === false;
      throw err;
    }
    return {
      ok: true,
      live: true,
      plan: String(data.plan || "Free"),
      lastUpdated: String(data.lastUpdated || ""),
      credits: {
        usage: Number(data.credits?.usage || 0),
        limit: Number(data.credits?.limit || 25),
        usedPercent: Number(data.credits?.usedPercent || 0)
      },
      storage: {
        bytes: Number(data.storage?.bytes || 0),
        creditsUsage: Number(data.storage?.creditsUsage || 0)
      },
      bandwidth: {
        bytes: Number(data.bandwidth?.bytes || 0),
        creditsUsage: Number(data.bandwidth?.creditsUsage || 0)
      },
      transformations: {
        usage: Number(data.transformations?.usage || 0),
        creditsUsage: Number(data.transformations?.creditsUsage || 0)
      },
      resources: Number(data.resources || 0),
      derivedResources: Number(data.derivedResources || 0)
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function buildBookmarkletHref() {
  const code = `(function(){var h=location.href,t=document.body.innerText||"";var mId=h.match(/[?&]aID=([a-z]?\\d{8,12})/i)||h.match(/\\/auction\\/([a-z]?\\d{8,12})/i)||t.match(/拍賣編號\\s*[:：]\\s*([a-z]?\\d{8,12})/i);var orderId=mId?mId[1]:"";var h1=document.querySelector("h1,[class*='title'],[class*='Title']");var title=((h1&&h1.textContent)||document.title||"").replace(/\\s+/g," ").trim();var dM=t.match(/結束時間\\s*[:：]\\s*(\\d{4})\\s*年\\s*(\\d{1,2})\\s*月\\s*(\\d{1,2})\\s*日/)||t.match(/終了(?:日時|時間)?\\s*[:：]?\\s*(\\d{4})\\s*[年\\/-]\\s*(\\d{1,2})\\s*[月\\/-]\\s*(\\d{1,2})/);var purchaseDate=dM?dM[1]+"-"+String(dM[2]).padStart(2,"0")+"-"+String(dM[3]).padStart(2,"0"):"";var seen={},photos=[];function add(u){if(!u||!/^https?:\\/\\//i.test(u)||/na_170x170|logo|icon|banner|spacer/i.test(u))return;var up=u.match(/auc-pctr\\.c\\.yimg\\.jp\\/i\\/(auctions\\.c\\.yimg\\.jp\\/[^"'\\s?]+)/i);var f=up?"https://"+up[1]:u.split("?")[0];if(!/i-img|auctions\\.c\\.yimg\\.jp/i.test(f))return;if(!seen[f]){seen[f]=1;photos.push(f);}}Array.prototype.forEach.call(document.querySelectorAll("img"),function(im){add(im.currentSrc||im.src||im.getAttribute("data-src")||"");});var html=document.documentElement.innerHTML;var re=/https?:\\/\\/auctions\\.c\\.yimg\\.jp\\/images\\.auctions\\.yahoo\\.co\\.jp\\/[^"'\\s<>\\\\?]+/gi,rm;while((rm=re.exec(html))!==null){add(rm[0]);}var payload=JSON.stringify({__watchListClip:true,orderId:orderId,title:title,purchaseDate:purchaseDate,photos:photos});function done(){alert("Copied "+photos.length+" photo(s)"+(purchaseDate?" · Date "+purchaseDate:"")+(orderId?" · "+orderId:"")+"!\\nNow press Ctrl+V in Watch List (Bulk Import, Watch Modal, or Gallery Lightbox).");}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(payload).then(done).catch(function(){prompt("Copy this JSON and paste into Watch List:",payload);});}else{prompt("Copy this JSON and paste into Watch List:",payload);}})();`;
  return `javascript:${code}`;
}

export const APPS_SCRIPT_FETCHER_CODE = `// Paste into script.google.com -> New project -> Deploy -> Web app
// Execute as: Me | Who has access: Anyone
// Optional (for Live Cloudinary Usage):
// Project Settings -> Script Properties -> add:
//   CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET
function doGet(e) {
  var action = String((e && e.parameter && e.parameter.action) || '').trim();
  if (action === 'cloudinary_usage') return handleCloudinaryUsage();

  var aID = String((e && e.parameter && e.parameter.aID) || '').trim();
  var customUrl = String((e && e.parameter && e.parameter.url) || '').trim();
  if (!aID && customUrl) {
    var m = customUrl.match(/[?&]aID=([a-z]?\\d{8,12})/i) || customUrl.match(/\\/auction\\/([a-z]?\\d{8,12})/i);
    if (m) aID = m[1];
  }
  if (!aID) return jsonOut({ ok: false, error: 'Missing aID' });

  var result = { ok: true, aID: aID, source: '', title: '', purchaseDate: '', photos: [] };
  var headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36' };

  // 1. Try Letao/Funbid page first (already in Hong Kong time)
  var letaoUrl = 'https://www.letao.com.hk/yahoojp/auctions/item.php?aID=' + encodeURIComponent(aID);
  try {
    var r1 = UrlFetchApp.fetch(letaoUrl, { muteHttpExceptions: true, followRedirects: true, headers: headers });
    if (r1.getResponseCode() === 200) {
      var h1 = r1.getContentText('UTF-8');
      extractFromHtml(h1, result, 'letao');
    }
  } catch (err) {}

  // 2. Fallback to public Yahoo Auctions JP if title, date, or photos missing
  if (!result.title || !result.purchaseDate || !result.photos.length) {
    var yUrl = 'https://page.auctions.yahoo.co.jp/jp/auction/' + encodeURIComponent(aID);
    try {
      var r2 = UrlFetchApp.fetch(yUrl, { muteHttpExceptions: true, followRedirects: true, headers: headers });
      if (r2.getResponseCode() === 200) {
        var h2 = r2.getContentText('UTF-8');
        extractFromHtml(h2, result, result.source ? result.source + '+yahoo' : 'yahoo');
      }
    } catch (err) {}
  }

  return jsonOut(result);
}

function handleCloudinaryUsage() {
  var props = PropertiesService.getScriptProperties();
  var cloud = String(props.getProperty('CLOUDINARY_CLOUD_NAME') || '').trim();
  var apiKey = String(props.getProperty('CLOUDINARY_API_KEY') || '').trim();
  var apiSecret = String(props.getProperty('CLOUDINARY_API_SECRET') || '').trim();
  if (!cloud || !apiKey || !apiSecret) {
    return jsonOut({
      ok: false,
      configured: false,
      error: 'Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in Apps Script -> Project Settings -> Script Properties.'
    });
  }
  try {
    var res = UrlFetchApp.fetch('https://api.cloudinary.com/v1_1/' + encodeURIComponent(cloud) + '/usage', {
      muteHttpExceptions: true,
      headers: { Authorization: 'Basic ' + Utilities.base64Encode(apiKey + ':' + apiSecret) }
    });
    var code = res.getResponseCode();
    var text = res.getContentText('UTF-8');
    if (code !== 200) {
      return jsonOut({ ok: false, error: 'Cloudinary Admin API HTTP ' + code + ': ' + text.slice(0, 180) });
    }
    var d = JSON.parse(text);
    return jsonOut({
      ok: true,
      live: true,
      plan: d.plan || 'Free',
      lastUpdated: d.last_updated || '',
      credits: {
        usage: Number((d.credits && d.credits.usage) || 0),
        limit: Number((d.credits && d.credits.limit) || 25),
        usedPercent: Number((d.credits && d.credits.used_percent) || 0)
      },
      storage: {
        bytes: Number((d.storage && d.storage.usage) || 0),
        creditsUsage: Number((d.storage && d.storage.credits_usage) || 0)
      },
      bandwidth: {
        bytes: Number((d.bandwidth && d.bandwidth.usage) || 0),
        creditsUsage: Number((d.bandwidth && d.bandwidth.credits_usage) || 0)
      },
      transformations: {
        usage: Number((d.transformations && d.transformations.usage) || 0),
        creditsUsage: Number((d.transformations && d.transformations.credits_usage) || 0)
      },
      resources: Number(d.resources || 0),
      derivedResources: Number(d.derived_resources || 0)
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function extractFromHtml(html, out, srcLabel) {
  out.source = srcLabel;
  if (!out.title) {
    var tM = html.match(/<h1[^>]*>([\\s\\S]*?)<\\/h1>/i) || html.match(/<title[^>]*>([\\s\\S]*?)<\\/title>/i);
    if (tM) {
      var cleanTitle = tM[1].replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\\s+/g, ' ').trim();
      cleanTitle = cleanTitle.replace(/\\s*[-|｜].*?(?:Letao|樂淘|Yahoo!オークション).*$/i, '').trim();
      if (cleanTitle && !/登入|login|樂淘/i.test(cleanTitle)) out.title = cleanTitle;
    }
  }

  var plain = html.replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ');
  if (!out.purchaseDate) {
    var dHk = plain.match(/結束時間\\s*[:：]\\s*(\\d{4})\\s*年\\s*(\\d{1,2})\\s*月\\s*(\\d{1,2})\\s*日/);
    if (dHk) {
      out.purchaseDate = dHk[1] + '-' + pad2(dHk[2]) + '-' + pad2(dHk[3]);
    } else {
      var iso = html.match(/"endTime"\\s*:\\s*"([^"]+)"/i);
      if (iso) {
        var dt = new Date(iso[1]);
        if (!isNaN(dt.getTime())) {
          var hk = new Date(dt.getTime() + 8 * 3600 * 1000);
          out.purchaseDate = hk.getUTCFullYear() + '-' + pad2(hk.getUTCMonth() + 1) + '-' + pad2(hk.getUTCDate());
        }
      }
    }
  }

  var seen = {};
  out.photos.forEach(function(u) { seen[u] = 1; });
  var imgRe = /https?:\\/\\/(?:auc-pctr\\.c\\.yimg\\.jp\\/i\\/)?(auctions\\.c\\.yimg\\.jp\\/images\\.auctions\\.yahoo\\.co\\.jp\\/[^"'\\s<>\\\\?]+)/gi;
  var m;
  while ((m = imgRe.exec(html)) !== null) {
    var url = 'https://' + m[1];
    if (/na_170x170|icon|logo|spacer/i.test(url)) continue;
    if (!seen[url]) {
      seen[url] = 1;
      out.photos.push(url);
    }
  }
}

function pad2(n) { return ('0' + Number(n)).slice(-2); }
function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}`;

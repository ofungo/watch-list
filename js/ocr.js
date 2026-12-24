// Single-Watch OCR + Bulk Batch Importer (Funbid/Buyee Screenshot, PDF, or Copy-Paste Table)
import { round2, round5 } from "./constants.js";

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

  const parsed = await callGeminiJSON(apiKey, prompt, imageFile.type || "image/jpeg", base64);
  const out = { ...parseOrderText(""), ...parsed };
  const hkd = parseFloat(out.unitPriceHKD) || 0;
  const foreign = parseFloat(out.foreignPrice) || 0;
  if (hkd > 0 && foreign > 0) out.fxRate = String(round5(hkd / foreign));
  return out;
}

// ==================== BULK BATCH IMPORTER (10-20 WATCHES AT ONCE) ====================

// 1. Parse pasted Funbid / Buyee HTML Table or Tab-separated text (Ctrl+C -> Ctrl+V from browser!)
export function parseBulkPastedTable(htmlStr, plainText) {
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

      // Detect Funbid Consolidated Parcel Table layout (12-13 cols matching user's screenshot!)
      // Col0: 包裹編號 | Col1: 圖像 | Col2: 訂單/商品ID | Col3: 重量(kg) | Col4: 得標價(HKD+JPY)
      // Col5: 代工費 | Col6: Fun Dollar折抵 | Col7: 活動折扣 | Col8: 日本消費稅 | Col9: 日本運費 | Col10: 日本手續費 | Col11: 其他 | Col12: 總計
      const imgEl = tr.querySelector("img");
      const linkEl = tr.querySelector("a[href]");
      const idCell = cellTexts[2] || "";
      const idParts = idCell.split(/\s+/).filter(Boolean);
      const auctionId = idParts.find((p) => /^[a-z]?\d{8,12}$/i.test(p)) || idParts[1] || "";
      const orderNo = idParts.find((p) => /^HK\d+/i.test(p)) || idParts[0] || "";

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

      const proxyUrl =
        linkEl?.getAttribute("href") ||
        (auctionId ? `https://page.auctions.yahoo.co.jp/jp/auction/${auctionId}` : "");

      items.push({
        parcelNo: cellTexts[0] || "",
        photoUrl: imgEl?.getAttribute("src") || "",
        orderId: auctionId || orderNo,
        funbidOrderNo: orderNo,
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

  // Fallback: Plain text line parser (tab-separated copy-paste)
  if (items.length === 0 && plainText) {
    const lines = plainText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      if (/包裹編號|得標價|共\s*\d+\s*件/.test(line)) continue;
      const dual = extractDualHKDAndJPY(line);
      if (dual.hkd > 0 || dual.jpy > 0) {
        const aucM = line.match(/\b([a-z]?\d{9,11})\b/i);
        const hkM = line.match(/\b(HK\d{5,8})\b/i);
        const wM = line.match(/\b(0\.\d{2,3}|[1-9]\.\d{2,3})\b/);
        const modelM = line.match(MODEL_REGEX);
        const fxRate = dual.hkd > 0 && dual.jpy > 0 ? round5(dual.hkd / dual.jpy) : 0;
        items.push({
          parcelNo: "",
          photoUrl: "",
          orderId: aucM ? aucM[1] : hkM ? hkM[1] : "",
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
          proxyUrl: aucM ? `https://page.auctions.yahoo.co.jp/jp/auction/${aucM[1]}` : "",
          itemGrade: "Pre-Owned",
          conditions: ["Watch Only", "Used Condition"],
          labelNotes: ""
        });
      }
    }
  }

  return items;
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
- orderId: Yahoo/Mercari item ID under 訂單/商品ID (e.g. "t1219043003", "1219363164", "o1223588555")
- funbidOrderNo: HK order code (e.g. "HK406994")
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

    const arr = await callGeminiJSON(geminiApiKey, prompt, isPdf ? "application/pdf" : file.type || "image/png", base64);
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
      const orderId = String(r.orderId || r.funbidOrderNo || "").trim();

      return {
        parcelNo: String(r.parcelNo || ""),
        photoUrl: "",
        orderId,
        funbidOrderNo: String(r.funbidOrderNo || ""),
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

async function callGeminiJSON(apiKey, prompt, mimeType, base64) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: prompt }, { inline_data: { mime_type: mimeType, data: base64 } }]
          }
        ],
        generationConfig: { responseMimeType: "application/json" }
      })
    }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `Gemini API error (${res.status})`);
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || "[]";
  return JSON.parse(raw);
}

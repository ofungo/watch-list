// Order Screenshot OCR (Free built-in Tesseract.js + optional Gemini Vision)
// and Smart Order Text Parser for Funbid, Buyee, Mercari, Yahoo Auctions, Carousell & FB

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

// Recognize Casio / G-Shock / Baby-G / MR-G / ProTrek / Oceanus model numbers
const MODEL_REGEX = /\b((?:GW[FNBXSM]?|DW[FX]?|GA[BSW]?|GB[DX]?|GD|GL[XS]?|GM[ABWS]?|GR|GS|GST|MTG|MRG|GWG|GG|GN|GPW|GPR|GXW?|AWG|AW|BG[DW]?|BGA|BGD|PRT|PRW|PRG|SGW|W|A|F|CA|DBC|MDV|EF[RS]?|OCW)[-\s]?\d{2,4}[A-Z]{0,4}(?:-[0-9A-Z]{1,5})?)\b/i;

export function parseOrderText(rawText) {
  const text = String(rawText || "").trim();
  const result = {
    rawText: text,
    model: "",
    proxyService: "",
    proxyUrl: "",
    purchaseDate: "",
    foreignCurrency: "JPY",
    foreignPrice: "",
    unitPriceHKD: "",
    serviceFee: "",
    serviceFeeCurrency: "HKD",
    localShipping: "",
    tax: "",
    discount: "",
    itemGrade: "",
    conditions: [],
    notes: ""
  };

  if (!text) return result;
  const lower = text.toLowerCase();

  // 1. Extract URL if present
  const urlMatch = text.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch) result.proxyUrl = urlMatch[0];

  // 2. Detect Proxy / Platform
  if (lower.includes("funbid") || lower.includes("letao")) {
    if (lower.includes("mercari") || lower.includes("メルカリ")) result.proxyService = "Funbid (Mercari)";
    else if (lower.includes("rakuten") || lower.includes("楽天")) result.proxyService = "Funbid (Rakuten)";
    else if (lower.includes("rakuma")) result.proxyService = "Funbid (Rakuma)";
    else result.proxyService = "Funbid (Yahoo)";
    result.serviceFeeCurrency = "HKD";
  } else if (lower.includes("buyee")) {
    if (lower.includes("mercari") || lower.includes("メルカリ")) result.proxyService = "Buyee (Mercari)";
    else if (lower.includes("fleamarket") || lower.includes("paypay")) result.proxyService = "Buyee (Fleamarket)";
    else result.proxyService = "Buyee (Yahoo)";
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
  } else if (lower.includes("shopee")) {
    result.proxyService = "MY Shopee";
    result.foreignCurrency = "MYR";
  } else if (lower.includes("watchway")) {
    result.proxyService = "WatchWAY";
    result.foreignCurrency = "GBP";
  }

  // 3. Extract G-Shock / Casio Model Number
  const modelMatch = text.match(MODEL_REGEX);
  if (modelMatch) {
    result.model = modelMatch[1].toUpperCase().replace(/\s+/g, "-");
  }

  // 4. Extract Date (YYYY-MM-DD, YYYY/MM/DD, DD-MMM-YYYY, DD/MM/YYYY)
  const isoDate = text.match(/\b(202\d)[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoDate) {
    result.purchaseDate = `${isoDate[1]}-${isoDate[2].padStart(2, "0")}-${isoDate[3].padStart(2, "0")}`;
  } else {
    const namedDate = text.match(/\b(\d{1,2})[-\s](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[-\s](202\d)\b/i);
    if (namedDate) {
      const months = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
      const mm = months[namedDate[2].slice(0, 3).toLowerCase()];
      if (mm) result.purchaseDate = `${namedDate[3]}-${mm}-${namedDate[1].padStart(2, "0")}`;
    }
  }

  // 5. Extract Prices (JPY, HKD, GBP, MYR)
  const jpyMatches = [...text.matchAll(/(?:¥|￥|JPY\s*)([0-9,]{2,9})|([0-9,]{3,9})\s*(?:円|yen|jpy)/gi)]
    .map((m) => parseFloat((m[1] || m[2]).replace(/,/g, "")))
    .filter((n) => Number.isFinite(n) && n >= 100 && n <= 5000000);

  const hkdMatches = [...text.matchAll(/(?:HK\$|HKD\s*|\$)([0-9,]+(?:\.\d{1,2})?)/gi)]
    .map((m) => parseFloat(m[1].replace(/,/g, "")))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 500000);

  if (jpyMatches.length > 0 && result.foreignCurrency === "JPY") {
    // Usually largest JPY amount or first prominent bid/price is item price
    result.foreignPrice = String(jpyMatches[0]);
  } else if (hkdMatches.length > 0) {
    result.unitPriceHKD = String(hkdMatches[0]);
    if (result.foreignCurrency === "HKD") result.foreignPrice = String(hkdMatches[0]);
  }

  // Extract explicit labeled amounts (Service fee / Shipping / Discount / Tax / FX)
  const fxMatch = text.match(/(?:rate|匯率|ex\.?\s*rate)[:\s]*([0]\.\d{4,6})/i);
  if (fxMatch) result.fxRate = fxMatch[1];

  const feeMatch = text.match(/(?:service\s*fee|代購費|手續費|服務費)[:\s]*(?:HK\$|\$|¥|￥)?\s*([0-9,.]+)/i);
  if (feeMatch) result.serviceFee = feeMatch[1].replace(/,/g, "");

  const shipMatch = text.match(/(?:local\s*shipping|日本運費|國內運費|送料)[:\s]*(?:HK\$|\$|¥|￥)?\s*([0-9,.]+)/i);
  if (shipMatch) result.localShipping = shipMatch[1].replace(/,/g, "");

  const discMatch = text.match(/(?:discount|coupon|折扣|優惠)[:\s]*-?(?:HK\$|\$|¥|￥)?\s*([0-9,.]+)/i);
  if (discMatch) result.discount = discMatch[1].replace(/,/g, "");

  // 6. Detect Condition hints
  if (lower.includes("brand new") || lower.includes("未使用") || lower.includes("新品")) {
    result.itemGrade = "Brand New";
  } else {
    result.itemGrade = "Pre-Owned";
  }

  if (lower.includes("full set") || (lower.includes("box") && lower.includes("manual"))) {
    result.conditions.push("Full Set");
  } else if (lower.includes("box") || lower.includes("箱付")) {
    result.conditions.push("w/ Box");
  } else {
    result.conditions.push("Watch Only");
  }

  if (lower.includes("no bezel") || lower.includes("ベゼルなし") || lower.includes("ベゼル欠品")) {
    result.conditions.push("No Bezel");
  }
  if (lower.includes("bezel broken") || lower.includes("加水分解") || lower.includes("ベゼル割")) {
    result.conditions.push("Bezel Broken");
  }
  if (lower.includes("junk") || lower.includes("ジャンク") || lower.includes("不動")) {
    result.conditions.push("Cannot Power On");
  }
  if (lower.includes("scratch") || lower.includes("傷")) {
    result.conditions.push("Used Condition");
  }

  return result;
}

export async function runBrowserOCR(imageFile, onProgress) {
  const notify = (msg) => typeof onProgress === "function" && onProgress(msg);
  notify("Loading OCR engine...");
  const Tesseract = await loadTesseract();
  notify("Scanning order screenshot (English + Japanese)...");
  const res = await Tesseract.recognize(imageFile, "eng+jpn", {
    logger: (m) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") {
        notify(`Reading text... ${Math.round(m.progress * 100)}%`);
      }
    }
  });
  const text = res?.data?.text || "";
  return parseOrderText(text);
}

// Optional ultra-accurate AI Vision extraction if user provides their own Gemini API key in browser localStorage
export async function runGeminiVisionOCR(imageFile, apiKey, onProgress) {
  const notify = (msg) => typeof onProgress === "function" && onProgress(msg);
  notify("Analyzing screenshot with Gemini Vision...");

  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(imageFile);
  });

  const prompt = `Extract watch purchase order details from this screenshot (Funbid, Buyee, Mercari, Yahoo Auctions JP, Carousell, or Facebook).
Return ONLY valid JSON with these keys (empty string or empty array if not visible):
{
  "model": "G-Shock or Casio model number e.g. DW-6300-1A",
  "proxyService": "One of: Funbid (Yahoo), Funbid (Mercari), Buyee (Yahoo), Buyee (Mercari), Carousell, FB Group, Mercari (ofungo), Other",
  "purchaseDate": "YYYY-MM-DD",
  "foreignCurrency": "JPY or HKD or GBP or MYR",
  "foreignPrice": "numeric string e.g. 7500",
  "fxRate": "numeric string e.g. 0.0525",
  "unitPriceHKD": "numeric string",
  "serviceFee": "numeric string",
  "serviceFeeCurrency": "HKD or JPY",
  "tax": "numeric string",
  "localShipping": "numeric string",
  "discount": "numeric string",
  "itemGrade": "Pre-Owned or Brand New",
  "conditions": ["subset of: Watch Only, w/ Box, Full Set, Like New Condition, Little Used Condition, Used Condition, Heavy Used Condition, No Bezel, Bezel Broken, No Band, Band Broken, Faded LCD, Scratched Glass, No BackLight, Cannot Power On, Others"],
  "notes": "any extra edition or defect details"
}`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: imageFile.type || "image/jpeg", data: base64 } }
            ]
          }
        ],
        generationConfig: { responseMimeType: "application/json" }
      })
    }
  );

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Gemini API error (${res.status})`);
  }
  const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
  const parsed = JSON.parse(rawJson);
  return { ...parseOrderText(""), ...parsed, rawText: rawJson };
}

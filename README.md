# G-Shock Watch List Manager

Personal HTML5 + Firebase (Cloud Firestore + Google Auth) web application hosted on GitHub Pages for managing G-Shock watch purchases, restoration/mods, Band & Bezel spare parts, sales profits, and A4 cut-out labels.

## Features
- **Watch Inventory (Table & Photo Card Grid):** Instant search across Model No., Batch `#`, `@Cabinet` location, mods, and condition chips. Hover thumbnails to preview, click for fullscreen lightbox.
- **Color-Coded Condition Chips:** One-tap chips matching the original Google Sheet color coding (Completeness, Wear Grade, Bezel/Band defects, Glass/LCD, Function).
- **Proxy Cost Calculator:** Auto-converts JPY/GBP/MYR → HKD, supports mixed HKD/JPY fees & discounts (Funbid vs. Buyee), `+10% JP Tax` toggle, **Multi-Watch Lot Splitter**, and **Batch International Shipping Splitter**.
- **Mobile Photo Upload (Cloudinary Free Tier) & OCR Auto-Fill:** Snap or pick a photo on mobile to upload via Cloudinary Unsigned Preset, and scan Funbid/Buyee/Mercari/Carousell order screenshots using built-in **Tesseract.js OCR**, **Smart Order Paste**, or optional **Gemini Vision API**.
- **Exact A4 Label Printer (2×9 Cut-Out Grid):** Replaces individual `#88`, `#87` spreadsheet tabs with dynamic multi-page A4 cut-out labels (18 cards/page), skipping empty slots with optional QR codes.
- **Band & Bezel Tracker + Analytics Dashboard:** Dedicated parts inventory, yearly/proxy/model analytics, and 1-click CSV/JSON backup export.
- **Zero Private Data in GitHub:** Only app code and public optimized WebP photos (`photos/`) live on GitHub Pages. All financial & inventory records stay private in Cloud Firestore locked by `firestore.rules`.

## First-Time Setup
1. Open your GitHub Pages URL (`https://ofungo.github.io/watch-list/`) and sign in with Google (`ofungo@gmail.com`).
2. Go to **Import & Settings** → choose your `Watch List.zip` (exported via Google Sheets *File → Download → Web Page (.html)*) → click **Import Watch List.zip to Firestore**.
3. *(Optional for new mobile uploads)* Create a free [Cloudinary](https://cloudinary.com) account → **Settings → Upload → Add upload preset** (Signing Mode: **Unsigned**) → enter your Cloud Name & Upload Preset under **Import & Settings** and click **Save Settings to Cloud**.

# Ecza Dolabı — Claude için çalışma notları

This is a personal, single-user Windows desktop app for a home medicine cabinet: medicines, boxes with expiry dates (SKT), "kullanıyorum" flag, leaflets (KT / KÜB) with full-text search.
- Stack: Electron 45, React 19, Vite (electron-vite). Data in Node's built-in `node:sqlite` (FTS5 for leaflet search). No native modules.
- The UI and all user-facing text are in **Turkish**. Talk to the user in Turkish.
- The app is a record keeper. It **never gives dosage advice or interaction analysis**; it only shows what the leaflet says.
- Background and earlier decisions: `ecza-dolabi-brief.md`. Reference project with the same architecture: `..\elektronik_malzemeler_takip_app` (sibling folder next to this project).

## Yapı

- `src/core/` — all business rules, plain ESM JS, shared by the Electron main process and the CLI.
  - `cabinet.mjs`: the `Cabinet` class (medicines, boxes, movements, attachments, documents, FTS search, import).
  - `expiry.mjs`: effective expiry = earlier of box SKT and opened_at + days_after_opening; tones ok / warn / soon / bad.
  - `text.mjs`: `fold()` (Turkish-insensitive, length-preserving), `parseDate()`, `parseDataMatrix()` (GS1: 01 GTIN, 17 SKT, 10 lot, 21 serial).
  - `schema.mjs`: migrations (`PRAGMA user_version`), default categories, forms, units, default thresholds (90 / 30 days).
- `src/cli/ecza.mjs` — the CLI. This is how you add medicines.
- `src/main/index.ts` — Electron main: IPC whitelist, `ek://` protocol for files, polls `PRAGMA data_version` every 1.5 s so CLI writes show up live.
- `src/renderer/src/` — React UI. Design tokens live **only** in `styles/tokens.css`.
  - The user picked the design (`P4 · F-E · Y1 · L1 · S1 · K3 · D1 · açık`): palette "Amber Şişe" (light default, dark option), Public Sans + Red Hat Mono, icon rail, row cards, tabbed detail panel, round corners, comfortable density. Picker: `docs/tasarim-secici.html`.
  - Don't change the visual design on your own. Propose options and let the user choose.
- `test/cabinet.test.mjs` — end-to-end tests with scratch data folders (`npm test`).

## Veri

- Config: `%APPDATA%\EczaDolabi\config.json` (`dataDir`, `theme`). Default data folder: `Documents\EczaDolabi\` with `ecza.db`, `ekler/`, `yedekler/`. Separate from the envanter app.
- `ECZA_DATA_DIR` or `--veri-klasoru <yol>` overrides the data folder. **Always use a scratch folder for tests**, never the user's real data. `ECZA_BUGUN=YYYY-MM-DD` fixes "today" in tests.
- Model: `medicines` (product) → `boxes` (one row per physical box: lot, serial, expiry, state `kapali|acik|bitti|atildi`, opened_at, remaining, days_after_opening) → `movements` (history). Expired boxes stay until the user marks "Attım" (state `atildi`, history kept). Medicines can be archived.
- Leaflets: `documents` + `document_pages` (raw text per page) + `document_fts` (FTS5 external content, indexed with `fold()`ed text so snippets show the original Turkish).

## Claude ile ilaç ekleme (kutu fotoğrafı, karekod, eczane fişi, serbest yazı)

1. Extract medicines from what the user sent. Read the DataMatrix / printed text on the box: name, strength, form, pack size, SKT, lot, serial (and GTIN).
   - Only include what you can read with confidence. Put doubtful details (strength, dose, pack size) into `notes` or ask; **never invent them**.
2. **Before writing anything**, show the user a short table: name, etkin madde, form, kutu adedi, SKT, lot, konum. Ask for the location unless the user said it.
3. Dry run first, then the real import. Write the JSON file to the scratchpad, not into the project:
   ```powershell
   npm run cli -- ekle --json kayitlar.json --dene
   npm run cli -- ekle --json kayitlar.json
   ```
4. Report in one sentence: how many medicines were created / merged, how many boxes added, what was skipped or failed.

JSON fields for one record (send an array for many):

```json
{
  "name": "Parol 500 mg tablet",
  "active_ingredient": "parasetamol",
  "strength": "500 mg",
  "form": "Tablet",
  "pack_size": 20,
  "unit": "tablet",
  "barcode": "8699…",
  "manufacturer": "Atabay Kimya",
  "atc_code": "N02BE01",
  "category": "Ağrı kesici ve ateş düşürücü",
  "location": "Banyo dolabı/Üst raf",
  "in_use": true, "in_use_since": "2025-03", "in_use_reason": "…",
  "prescription": { "doctor": "…", "number": "…", "date": "2026-06-04", "type": "Beyaz" },
  "notes": "…",
  "boxes": [
    { "datamatrix": "(01)08699…(17)270831(10)LOT(21)SERI" },
    { "expiry": "08/2027", "lot": "PRL2411", "count": 2 },
    { "expiry": "2027-03", "opened_at": "2026-10-02", "remaining": 7, "days_after_opening": 28 }
  ],
  "attachments": ["C:\\…\\kutu.jpg"],
  "documents": [{ "path": "C:\\…\\KT.pdf", "kind": "KT" }]
}
```

- SKT accepts `08/2027`, `2027-08` (→ last day of month), `15.08.2027`. Units: tablet, kapsül, ml, g, doz, poşet, fitil, ampul, adet.
- **Merging:** same barcode (otherwise same name) → no new medicine; boxes are added to it and empty fields filled. A box whose serial number is already recorded is skipped.
- Location and category are paths separated by `/`; missing parts are created. Check existing ones first: `npm run cli -- konumlar`, `npm run cli -- kategoriler`.
- Other commands: `listele --kisa`, `goster <id>`, `skt`, `ara "<metin>"`, `karekod "<metin>"`, `kutu-ac`, `kullan <kutu id> [miktar]`, `bitti`, `atildi`, `kullaniyorum`, `birak`, `arsivle`, `belge-ekle`, `yedek`. Full list: `npm run cli -- yardim`.
- Ask the user before deleting anything (`sil <id> --onay`, `kutu-sil <id> --onay`).

## Geliştirme

- `npm test`, `npm run typecheck` and `npm run build` must pass clean.
- Run the app: `npm start`. Package: `npm run paket` → `dist/win-unpacked/EczaDolabi.exe` (ASCII name on purpose: Windows' WScript shortcut API mangles "ı"). The user's desktop shortcut "Ecza Dolabı.lnk" points there, so repackage after UI/core changes.
- App icon: `build/icon.png`, generated by `build/make-icon.cjs` (run it with `node_modules\electron\dist\electron.exe`).
- UI tests: start the app with a scratch `ECZA_DATA_DIR` and `--remote-debugging-port=9223`, take screenshots over CDP.

## Prospektüs (KT / KÜB) bulma ve indirme

- PDF text extraction is built in: `src/core/pdftext.mjs` (`pdfjs-dist`). `ekle` and `belge-ekle` extract right away; the app extracts pending documents in the background. `belge-metin [--hepsi]` re-runs it.
- TİTCK search and download are **not yet in the app/CLI**. Until they are, do it like this (one request per medicine, ~1 s apart, only for medicines the user adds):
  - Search: GET `https://www.titck.gov.tr/kubkt`, take `_token: "…"` from the page and its session cookie, then POST `https://www.titck.gov.tr/getkubktviewdatatable` (DataTables form fields: `draw`, `columns[i][data]` for name, element, firmName, confirmationDateKub, confirmationDateKt, documentPathKub, documentPathKt, `start`, `length`, `search[value]`, `_token`). The JSON `data[]` has name, element, firmName, the dates and the PDF links inside HTML.
  - Many names have several forms (krem / merhem / sprey / damla, different strengths). **Ask the user which one** before downloading. The spelling can differ (the user wrote "Baticon"; TİTCK has "Batticon").
  - Download the KT and KÜB PDFs to the scratchpad and pass them in the record's `documents` with `source: "titck"`, `source_url`, `source_title`, `approved_date`.

## Durum (2026-11-26)

- Done: phases 1–4 (research, preferences, core + CLI + tests, UI) and PDF text extraction.
- The user's real cabinet holds 18 medicines, 24 boxes and 36 TİTCK leaflets, all searchable (imported 2026-11-26). The user's numbers like "16 tablet" were recorded as "remaining in an open box", with the opening date left empty.
- Next: build TİTCK search/download into the CLI and app (a "TİTCK'den bul" button on the Prospektüs tab), then barcode → product via the weekly "Ruhsatlı Beşeri Tıbbi Ürünler Listesi" xlsx, then README.

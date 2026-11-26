# Pillbox Desktop (Ecza Dolabı)

A personal, offline desktop app for keeping track of a home medicine cabinet: which medicines you have, where they are, when each box expires, what you are currently taking, and what the official leaflets say.

It is built for Turkey: the UI is in Turkish, leaflets come from TİTCK (the Turkish Medicines and Medical Devices Agency), and box barcodes follow the GS1 DataMatrix format used by İTS (the national drug tracking system).

![Main screen with sample data](docs/screenshot.png)

> **Not medical advice.** Pillbox Desktop is a record keeper. It does not give dosage advice and does not check drug interactions. It only shows what the official leaflet says. Always follow the leaflet and your doctor or pharmacist.

## Features

- **Medicines and boxes.** Each medicine (name, active ingredient, strength, form, pack size, location, category) can have several physical boxes. Each box has its own expiry date, lot and serial number.
- **Expiry tracking.** Colour-coded expiry status:
  - green: more than 90 days left
  - yellow: 90 days or less
  - orange: 30 days or less
  - red: expired
  
  Both thresholds can be changed in the settings. For opened bottles and tubes, a "usable for N days after opening" period is taken into account when it ends before the printed date. An expiry calendar lists every box by the day it actually runs out.
- **Open boxes.** Opening date and amount left (tablets, ml, g…), with one-click "use 1" buttons.
- **Expired is not deleted.** Expired boxes stay in a red list until you mark them "Attım" (thrown away). They then leave the cabinet list, and the history is kept.
- **"Kullanıyorum" (in use).** Mark the medicines you are currently taking, with since when and what for.
- **Leaflets (KT / KÜB).** The official patient leaflet (KT, kullanma talimatı) and summary of product characteristics (KÜB, kısa ürün bilgisi) are attached to each medicine as PDFs. Their text is extracted automatically.
- **Full-text leaflet search.** Search across all leaflets, for example "which leaflets mention drowsiness". Results show the highlighted passage, the medicine and the page number. Search ignores Turkish letters (ı/i, ş/s, ç/c…) and letter case.
- **Barcode (GS1 DataMatrix) parsing.** Pasting the content of the 2D code on the box fills in the barcode, expiry date, lot and serial number.
- **History** of every change, **archive** for medicines you no longer keep, photos of boxes and prescriptions, light and dark theme.
- **Live CLI.** A JSON command-line tool reads and writes the same database. Changes appear in the open app within ~1.5 s. This is how an AI assistant (Claude Code) adds medicines in bulk from box photos, receipts or free text. See [CLAUDE.md](CLAUDE.md).

## Tech stack

- Electron 45, React 19, TypeScript, Vite (electron-vite)
- Node's built-in `node:sqlite`, with FTS5 for leaflet search. No native modules and no `electron-rebuild`.
- `pdfjs-dist` for PDF text extraction
- Business rules are in plain ESM JavaScript (`src/core/`), shared by the Electron main process and the CLI.

## Getting started

Requires Node.js 24+ on Windows. The app is developed and tested on Windows; the core and CLI also run elsewhere.

```powershell
npm install
npm start          # build and run the app
npm test           # end-to-end tests (use temporary data folders)
npm run typecheck
npm run paket      # portable build: dist\win-unpacked\EczaDolabi.exe
npm run kurulum    # Windows installer (NSIS)
```

## Where data is stored

- Settings: `%APPDATA%\EczaDolabi\config.json`
- Data folder (default `Documents\EczaDolabi\`, changeable in Settings):
  - `ecza.db`: the SQLite database
  - `ekler\`: leaflet PDFs and photos
  - `yedekler\`: backups

Copying the data folder is a full backup. Nothing is sent anywhere; the only network access is downloading leaflets from TİTCK when you ask for them.

For development and tests, set `ECZA_DATA_DIR` (or pass `--veri-klasoru <path>` to the CLI) so your real cabinet is never touched. `ECZA_BUGUN=YYYY-MM-DD` fixes "today" in tests.

## Command-line tool

All output is JSON. Run `npm run cli -- yardim` for the full list.

```powershell
npm run cli -- listele --kisa                 # list medicines
npm run cli -- skt                            # boxes expiring soon or expired
npm run cli -- ara "uyuşukluk"                # full-text leaflet search
npm run cli -- karekod "(01)08690000000017(17)270831(10)LOT1(21)SN1"
npm run cli -- ekle --json records.json --dene   # dry run: report only, write nothing
npm run cli -- ekle --json records.json          # import
```

A record looks like this. Send an array for many:

```json
{
  "name": "Parol 500 mg tablet",
  "active_ingredient": "parasetamol",
  "form": "Tablet",
  "unit": "tablet",
  "location": "Ecza dolabı",
  "boxes": [
    { "expiry": "08/2027", "count": 2 },
    { "expiry": "2027-03", "remaining": 7 }
  ],
  "documents": [{ "path": "C:\\path\\to\\KT.pdf", "kind": "KT" }]
}
```

Medicines with the same barcode (otherwise the same name) are merged. A box whose serial number is already recorded is skipped.

## Project structure

```
src/core/      business rules (cabinet, expiry, text/date/DataMatrix helpers, PDF text, schema)
src/cli/       command-line tool
src/main/      Electron main process (IPC whitelist, ek:// file protocol, live refresh)
src/preload/   bridge between the main process and the UI
src/renderer/  React UI (design tokens in styles/tokens.css)
test/          end-to-end tests
docs/          screenshot and the design picker used to choose the look
build/         app icon
```

## Status and roadmap

Working today: medicines, boxes, expiry tracking, archive, history, leaflet PDFs with automatic text extraction and full-text search, the CLI and AI-assisted bulk import.

Planned:
- A "find on TİTCK" button inside the app that searches the KÜB/KT portal and downloads the matching leaflets. Today this step is done with the CLI and a script.
- Looking up a product from its box barcode, using TİTCK's weekly licensed-products list.

## Data sources

Leaflets are published by TİTCK on its [KÜB/KT portal](https://www.titck.gov.tr/kubkt). The app only downloads leaflets for medicines you add, one at a time, and stores each one locally with its source URL and approval date. The leaflets themselves are not part of this repository.

## License

[MIT](LICENSE) © 2026 Huseyin Cengiz

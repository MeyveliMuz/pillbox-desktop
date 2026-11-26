# Ecza Dolabı — Brief for a New Agent

> Paste this file into a new chat as-is. It contains what the user wants, the decisions already made in an earlier project, and how to work with this user.
> Talk to the user in **Turkish**.

## 1. What is wanted

A personal, single-user **digital medicine cabinet**. It runs on Windows as a desktop app. The user wants to:

- **Add medicines** by hand, and with Claude's help in bulk (box photo, barcode, pharmacy receipt, free text).
- **Track expiry dates (SKT)**, get a warning for medicines close to expiry, and see expired ones as a list.
- **Download package leaflets automatically.** The official Turkish leaflets are KT (kullanma talimatı, patient leaflet) and KÜB (kısa ürün bilgisi, summary of product characteristics). They are stored locally and attached to the medicine's record.
- **Run full-text search** across all downloaded leaflets, for example "which medicines have paracetamol in them" or "which leaflets mention drowsiness".
- **Mark medicines in active use**: "kullanıyorum", optionally with since when and for what.
- Use the usual inventory functions: stock (number of boxes, pills left), location (bathroom cabinet › top shelf), category, notes.

The user said "vesaire vesaire", so the list is not complete. **Before writing code, ask about the open preferences** (Section 6).

## 2. Proven reference: Elektronik Envanter

The user had the same agent build a component, instrument and tool inventory app in an earlier project:
`..\elektronik_malzemeler_takip_app` (sibling folder next to this project)

**Read that project first** (`CLAUDE.md`, `src/core/`, `src/cli/`, `src/main/`, `src/renderer/`). Most of the architecture can be reused directly.

| Topic | Decision in the envanter app | Use in the ecza app |
|---|---|---|
| Stack | Electron 45 + React 19 + TypeScript + Vite (electron-vite 6) | Same |
| Database | Node's built-in `node:sqlite` (SQLite 3.54). No native modules, no electron-rebuild | Same. Use FTS5 for full-text search (check first that FTS5 is compiled in) |
| Business rules | Plain ESM JS in `src/core/*.mjs`, shared by the Electron main process **and** the CLI | Same pattern |
| Claude integration | `npm run cli -- ekle --json x.json [--dene]` writes directly to SQLite. `--dene` reports without writing | Same. The flow is: show a list to the user → dry run (`--dene`) → real import |
| Live refresh | Main process polls `PRAGMA data_version` every 1.5 s; when the CLI writes, the UI updates | Same |
| Attachments | `<dataDir>/ekler/<id>/`, shown to the UI through the `ek://` custom protocol | Leaflet PDFs and box photos |
| Data location | `%APPDATA%\<App>\config.json` + the data folder chosen in settings (default `Documents\<App>`) | Same, but a **separate** folder and config |
| Migrations | `PRAGMA user_version` + a `MIGRATIONS` array | Same |
| Search | A `fold()` function that ignores Turkish letters and letter case, registered in SQLite | Same, plus FTS5 |
| Packaging | `npm run paket` produces `dist/win-unpacked/*.exe` | Same |
| UI test | Start the app with a scratch `ENVANTER_DATA_DIR` and `--remote-debugging-port`, take screenshots and click over CDP | Same; never touch the user's real data |

**UI built and verified in the envanter app:**
- Icon rail on the left.
- List of row cards with a detail panel on the right; the panel has Info, Projects, History and Files tabs.
- Filter chips, `Ctrl K` / `Ctrl N` shortcuts, toasts, an in-app confirm dialog, and drag-and-drop to attach files.

## 3. How to work with this user (important)

- **Don't pick the design on your own.** Before writing UI code, publish a live **design picker** artifact with coded options so the user can choose:
  - colour palettes (P1…P6), each with light and dark themes
  - font pairs (F-A…F-F)
  - layout and tab structure (Y1…Y3)
  - list style, corner rounding and density
- The user chose in rounds; write the UI only after they have chosen.
  - The envanter app's choice was: palette "Osiloskop" (dark), Geist, icon rail, row cards, soft corners.
  - The ecza dolabı app may get its **own** visual identity. Offer options; you can show the envanter look as one of them.
- Before starting, check for existing solutions on the internet and GitHub and present a short comparison table. The user wants this; they may prefer an existing tool if one fits.
- Ask with short multiple-choice questions. If the user doesn't understand a term ("hiyerarşik ne demek?"), explain it with a concrete example.
- Before a bulk import: list → user confirmation → dry run → import. Write questionable details (dose, strength) into notes; don't invent them.
- The user is an engineer and wants technical detail, but explain it in plain Turkish.

## 4. Domain notes (verify, don't assume)

- **Leaflet sources:** In Turkey, KT and KÜB documents are published by TİTCK (the Turkish medicines agency). Find out how its search and download work today, and check the terms of use.
  - Download only for medicines the user adds.
  - Don't send bulk or aggressive requests.
  - Download each document once, store it locally, and keep its source URL and date.
  - If there is no automatic source, let the user attach the PDF manually.
- **Box barcode:** Turkish medicine boxes carry a GS1 DataMatrix code for İTS (the national drug tracking system). It contains GTIN (01), serial number (21), expiry date (17) and lot (10). Parsing it can fill in the expiry date and lot automatically. A camera or barcode-scanner flow can come in a later phase; in phase 1, Claude can read the code from a photo.
- **Full-text search:** extract text from the PDFs (for example `pdfjs-dist`) and put it in an FTS5 table. Show results with the matching passage and the name of the medicine it came from.
- **Expiry rules:**
  - Warning thresholds such as 30, 60 and 90 days should be configurable.
  - Use colour coding.
  - For opened bottles, track the opening date and a "usable for N days after opening" period.
- **Safety:** The app is a record keeper. It **does not give dosage advice and does not do interaction analysis**; it only shows what the leaflet says. Put a short disclaimer in the UI.

## 5. Suggested data model (starting point)

- `medicines`:
  - name, active ingredient(s), strength (e.g. "500 mg")
  - form (tablet, syrup, cream, …), package size
  - barcode / GTIN, manufacturer
  - category, location
  - `active_use` (bool) + note on why / since when
  - notes
- `stock_lots` (several boxes of the same medicine can have different expiry dates):
  - expiry date, lot, quantity, opening date, days usable after opening
- `documents`: type (KT / KÜB / other), file, source URL, download date, extracted text
- `documents_fts` (FTS5)
- `movements`: used / added / thrown away history
- Optional: `people` (which household member uses it), reminders

## 6. Questions to ask the user before writing code

1. Is it only for them, or for the whole household (a "kullanan kişi" field)?
2. How should stock be tracked: by box, by pill / ml, or both?
3. Should there be dose and time reminders, or should it only record "kullanıyorum"?
4. How early should expiry warnings start? What should happen to expired medicines: throw away / archive?
5. Should prescription details be recorded (doctor, prescription number, date)?
6. Leaflets: automatic download (if TİTCK allows it) or manual attachment?
7. Barcode: is reading from a photo with Claude enough, or do they want a camera / scanner?
8. Data folder: should it be separate from the envanter app? (Recommended: yes.)
9. Is a phone needed? (The envanter app is PC-only.)

## 7. Suggested phases

1. **Research and comparison:** look at existing open-source medicine and pharmacy inventory apps and TİTCK document access, and present a table.
2. **Questions** (Section 6) and the **design picker** artifact.
3. **Project skeleton + `core` + CLI:** migrations, `fold`, FTS5, the expiry logic. Write an end-to-end test with a scratch data folder.
4. **UI**, using the chosen design.
5. **Leaflet download + PDF text extraction + full-text search screen.**
6. **Claude import flow:** box photo / barcode / receipt → list → dry run → import. Write it into this project's `CLAUDE.md`.
7. Packaging (`npm run paket`), `README.md` and `CLAUDE.md`.

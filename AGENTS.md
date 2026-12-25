# Receipt Ledger — Agent Instructions

## Project Identity

**Receipt Ledger** is a browser-native receipt auditor. Photograph a receipt → on-device OCR extracts merchant, date, line items, and total → structured data stored in a local Postgres database → analytics and CSV export. Zero backend, zero accounts, zero data leaving the device.

---

## Core Directives

### 1. 100% Client-Side
- No server, no API keys, no accounts. Everything runs in the browser.
- All data stored in IndexedDB via PGlite.
- Never add network-dependent features.

### 2. Mobile-First
- All touch targets ≥ 44×44px.
- Viewport-fit cover + safe area padding for notched phones.
- Bottom tab bar for thumb reach.
- Camera uses `facingMode: 'environment'` (rear camera).

### 3. Privacy-First
- Data never leaves the device.
- No analytics, no telemetry, no cookies.
- Export via CSV download only.

### 4. Code Quality
- TypeScript everywhere. No `any` types.
- Components are React 19 function components with hooks.
- One PGlite instance per app (singleton via `db` module).
- One PaddleOCR instance (lazy-init, disposed on model change).

---

## Technology Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Framework | React | 19.3.1 |
| Build | Vite | 8.4.6 |
| Language | TypeScript | 7.1.2 |
| Styling | Tailwind CSS | 4.3.5 |
| UI | Custom (shadcn-style) | — |
| Icons | Lucide React | 1.96.0 |
| OCR | PaddleOCR.js (Baidu PP-OCRv6) | 0.4.2 |
| LLM Parser | wllama (Qwen 2.5 0.5B default) | 4.1.0 |
| Database | PGlite (WASM Postgres) | 0.6.4 |
| Hosting | GitHub Pages (static) | — |

---

## Project Structure

```
src/
├── main.tsx                    — Entry point
├── App.tsx                     — Router, tabs, state management
├── index.css                   — Tailwind v4 + CSS variables
├── lib/
│   ├── db.ts                   — PGlite singleton, schema, CRUD
│   ├── db-upgrade.ts           — Moves receipts from the PostgreSQL 18 database
│   ├── ocr.ts                  — PaddleOCR.js worker wrapper
│   ├── parser.ts               — Heuristic OCR → structured receipt
│   ├── llm-parser.ts           — wllama-powered AI receipt parser
│   ├── settings.ts             — localStorage-backed settings
│   └── utils.ts                — cn() helper
└── components/
    ├── CaptureButton.tsx        — Camera + file upload
    ├── ImagePreview.tsx         — Image display + extract trigger
    ├── ReceiptForm.tsx          — Editable form for parsed data
    ├── AnalyticsDashboard.tsx   — Summary cards + charts
    └── SettingsPanel.tsx        — Model size + export + about
```

---

## Database Schema

Three tables: `merchants`, `receipts`, `line_items`. See `src/lib/db.ts` for DDL. Migrations run on `db.init()` via `CREATE TABLE IF NOT EXISTS`.

**Changing the PGlite version:** a new PGlite can bring a new PostgreSQL major version, which cannot open the databases people already have in their browsers. Check its changelog first. The move from PostgreSQL 18 (PGlite 0.5, `idb://receipt-ledger`) to 19 (PGlite 0.6, `idb://receipt-ledger-pg19`) is in `src/lib/db-upgrade.ts`: the old engine (`pglite-pg18`) loads only when an old database exists, rows are copied in one transaction, and the old copy stays until the user deletes it. Do the same for the next major version, and keep `pglite-pg18` on 0.5.x.

---

## OCR Model Configuration

- **PP-OCRv6_small** (default): Better accuracy, larger model download
- **PP-OCRv6_tiny**: Faster, smaller download

Configurable in Settings tab. Stored in `localStorage`. Changing the model disposes the current OCR instance; next scan reinitializes with the new model.

---

## Parser Modes

Two modes available in Settings:

- **Heuristic**: Regex-based parser. Instant, zero download. Handles common receipt formats (USD, GBP, EUR). Limited accuracy on complex layouts.
- **AI (LLM)**: In-browser LLM via wllama (WebAssembly binding for llama.cpp). Three models available: Qwen 2.5 0.5B (default, 333MB), SmolLM2 360M (216MB), Llama 3.2 1B (709MB). Models download from HuggingFace Hub and are cached in IndexedDB after first use. **Auto-detects WebGPU** — if `navigator.gpu` is available, all 24 layers offload to GPU for 10-50× faster inference; otherwise runs on WASM SIMD CPU. OCR results are enriched with spatial `[y:N x:N]` position annotations so the LLM can correlate items across receipt columns (left=descriptions, right=amounts). Falls back to heuristic if model download fails.

---

## Do Not

- Add any backend, API, or cloud dependency
- Use external OCR APIs
- Add user accounts or authentication
- Store data in `localStorage` beyond settings (use PGlite)
- Ignore mobile layout — always test at 375px viewport
- Create multiple PGlite or PaddleOCR instances

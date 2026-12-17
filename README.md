# LedgerDrive — Personal Finance Tracker

A local-first, Google Drive–backed Personal Finance Tracker built with React, TypeScript, Tailwind CSS, Recharts, Zustand, and IndexedDB. Designed so a future companion mobile app can read and write the exact same `/PersonalFinanceApp/finance_data.json` database seamlessly.

## Quick Start

```bash
npm install
npm run dev
```

The app boots into **Local Demo Mode** with 15 months of sample data so all dashboards, MoM/YoY comparisons, budgets, and reports work immediately.

## Google Drive OAuth 2.0 Setup

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create/select a project.
2. Enable the **Google Drive API**.
3. Configure the **OAuth consent screen** (External or Internal) and add the scope:
   - `https://www.googleapis.com/auth/drive.file`
4. Create **OAuth 2.0 Client ID** (Application type: **Web application**).
5. Add your local origin under **Authorized JavaScript origins** (e.g., `http://localhost:5173`).
6. Copy the Client ID into `.env` as `VITE_GOOGLE_CLIENT_ID=...` or paste it directly in **Settings → Google Drive Storage & Sync**.

## Scripts

- `npm run dev` — Start Vite dev server
- `npm run test -- --run` — Run Vitest unit tests
- `npm run typecheck` — Run `tsc --noEmit`
- `npm run build` — Production build to `dist/`

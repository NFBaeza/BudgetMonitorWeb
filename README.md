# Budget Monitor — Web

A web client for [Budget Monitor](../budget_monitor), sharing the **same Supabase
project** as the Qt desktop app for cross-platform data. Built with React + Vite +
`supabase-js`, plus a thin Node parsing backend for bank-statement imports.

```
┌─────────────────────┐         ┌──────────────────────────┐
│  React + Vite SPA   │         │  Qt Desktop app          │
│  localhost:5173     │         │  (unchanged)             │
│  supabase-js +      │         │  QPSQL direct connection │
│  anon key + RLS     │         └────────────┬─────────────┘
└──────┬──────────────┘                      │
       │ REST (CRUD, auth, reports)          │ direct Postgres
       ▼                                     ▼
        ┌────────────────────────────────────────┐
        │   Supabase Postgres  (SAME PROJECT)     │
        └────────────────────────────────────────┘
       ▲
       │ inserts via service-role key (server only)
┌──────┴──────────────┐
│  Parser backend     │  Express on localhost:3000
│  localhost:3000     │  upload PDF/XLSX/CSV → parse → insert
└─────────────────────┘
```

## ⚠️ Step 0 — Enable RLS (do this first, once)

The web app uses the **anon key**, so Row Level Security is mandatory. Open the
Supabase dashboard → SQL Editor and run
[`supabase/migrations/0001_enable_rls.sql`](supabase/migrations/0001_enable_rls.sql).
This does not affect the desktop app (its privileged role bypasses RLS).

## Run it

```bash
# 1. Frontend
cd frontend
npm install
npm run dev            # → http://localhost:5173

# 2. Parser backend (separate terminal, only needed for file imports)
cd backend
npm install
npm run dev            # → http://localhost:3000
```

`.env` files are pre-filled with the same Supabase project as the desktop app.
The frontend holds only the **anon key**; the backend holds the **service-role
key** and never exposes it to the browser.

## What maps to what

| Qt desktop | Web equivalent |
|---|---|
| `mainwindow` | `App.jsx` + routing |
| Supabase auth (Qt REST) | `supabase.auth.*` in `auth/` |
| `QSqlTableModel` reads | `supabase.from(...).select()` |
| add/edit dialogs | page modals → `.insert()/.update()` |
| `MonthlyReportService` | `src/lib/reports.js` |
| `libs/` C++ parsers | `backend/parsers/` |

## Security notes

- Frontend `.env` → `VITE_SUPABASE_ANON_KEY` only. Safe for the browser **because
  RLS is enabled**.
- Backend `.env` → `SUPABASE_SERVICE_ROLE_KEY`. Bypasses RLS; keep it server-side.
  The backend trusts the user's access token (sent as a Bearer header) to know
  which `user_id` to import for.
- Never commit real `.env` files. `.gitignore` excludes them.

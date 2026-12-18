# D-Garments Super Admin Portal (Web)

Web portal of **Dina's Garments Piece-Rate Management System** for the Super Admin (Ken): accounts, price list, monitoring, analytics, audit.

- **React portal in `portal/`** (React + Vite + supabase-js, English + Filipino) – see `portal/README.md`. Hosted on Netlify (free plan).
- `supabase/` = database migrations, the `admin-accounts` server function and the rules test (shared with the Android app).
- The Android app for Employees and the Admin is a separate project: `D-Garments-System-Application`.
- System documentation and project memory: `D-Garments-System-Documentation` (docs folder, GitHub pitarde/D-Garments-System-Documentation) and the Google Doc linked in its `SECOND_BRAIN.md`.

## Run (React portal)
In `portal/`: `npm install` (first time), copy `.env.example` to `.env.local`, then `npm run dev` → http://localhost:5500. In VS Code: **D-Garments Portal (React)**.

## Build for Netlify
In `portal/`: `npm run build` → the `portal/dist` folder.

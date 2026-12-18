# D-Garments Super Admin Portal (React)

Web portal of **Dina's Garments Piece-Rate Management System** for the Super Admin (Ken).
React + Vite, plain JavaScript (JSX) and CSS, the official `@supabase/supabase-js`. All free and open source.
It uses the **same Supabase** as the Android app (database, security rules, server function `admin-accounts`).

## First time
1. Install Node.js (already on Ken's PC).
2. In this folder: `npm install`
3. Copy `.env.example` to `.env.local` and fill in the Supabase URL and the **publishable** key (never the secret key). `.env.local` is not uploaded to GitHub.

## Every day
- Run: `npm run dev` → opens on http://localhost:5500 (the address Supabase allows for reset links). In VS Code: Run and Debug → **D-Garments Portal (React)**.
- Tests: `npm test` · Code check: `npm run lint` · Build for hosting: `npm run build` → the `dist` folder (Netlify: base directory `portal`, build command `npm run build`, publish directory `portal/dist`).

## Where things are
- `src/lib/` – Supabase connection, data layer (`repository.js`), rules and limits (`models.js`), reset-link reading (`startupLink.js`).
- `src/auth/` – sign-in state (Super Admin only, reset links, sign out).
- `src/pages/` – Sign in (GPT's Portal Auth Redesign), Shell (side/bottom menu), Overview, Sign-up requests, Accounts.
- `src/components/ui.jsx` – shared pieces: text boxes with limits, windows, confirmations, "password shown once".
- `src/i18n/` – English and Filipino texts.
- `src/test/` – automatic tests with a stand-in for Supabase (no real data touched).

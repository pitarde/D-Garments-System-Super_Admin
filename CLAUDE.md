# D-Garments Super Admin Portal – Claude Code Instructions

Web portal (Flutter Web) for the Super Admin (Ken) of Dina's Garments Piece-Rate Management System.

## Required at session start
1. Read `C:\Users\pitar\Documents\D-Garments-System-Documentation\SECOND_BRAIN.md` (project memory) and its `CLAUDE.md`.
2. Read the planning docs there (`01`–`06`) that matter for the current sprint.

## Required at session end (or after any meaningful change)
- Update `SECOND_BRAIN.md` in the docs folder (status, decisions, session log). Docs live ONLY in the docs folder, not here.

## Project rules
- Three separate folders/repos: `D-Garments-System-Documentation` = documentation only; `D-Garments-System-Application` = Android app (Employees + Admin; GitHub pitarde/D-Garments-System-Application); this folder = Super Admin web portal (hosted on Netlify free plan; GitHub pitarde/D-Garments-System-Super_Admin).
- The Super Admin monitors and configures only: no approving, entering output or paying (BR-9). Signs in with a strong password, not a PIN.
- Shared code (Supabase setup, theme, translations, business rules) is currently copied in both projects: when you change it here, make the same change in the app.
- Flutter 3.50: import `package:material_ui/material_ui.dart` (not flutter/material); `GlobalCupertinoLocalizations` comes from `package:cupertino_ui/cupertino_ui.dart`.
- Supabase URL + publishable key come from git-ignored `env.json` (`--dart-define-from-file=env.json`). Never use the secret key or DB password in the portal.
- Free software and services only.
- Commit and push only when the user asks.
- Web testing uses Microsoft Edge (no Chrome on the PC; `CHROME_EXECUTABLE` points to Edge).

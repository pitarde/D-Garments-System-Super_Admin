# D-Garments Super Admin Portal (Web)

Web portal of **Dina's Garments Piece-Rate Management System** for the Super Admin (Ken): accounts, price list, monitoring, analytics, audit.

- Flutter Web, Riverpod, Supabase, English + Filipino. Hosted on Netlify (free plan).
- The Android app for Employees and the Admin is a separate project: `D-Garments-System-Application`.
- System documentation and project memory: `D-Garments-System-Documentation` (docs folder, GitHub pitarde/D-Garments-System-Documentation) and the Google Doc linked in its `SECOND_BRAIN.md`.

## Run
1. Copy `env.example.json` to `env.json` and fill in the Supabase URL and publishable key (never the secret key).
2. In VS Code, run **D-Garments Portal (Edge)**, or:
   `flutter run -d edge --dart-define-from-file=env.json`

## Build for Netlify
`flutter build web --release --dart-define-from-file=env.json` → upload `build/web`.

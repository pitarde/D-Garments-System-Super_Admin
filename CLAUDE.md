# D-Garments Super Admin Portal – Claude Code Instructions

Web portal for the Super Admin (Ken) of Dina's Garments Piece-Rate Management System.

**Portal = React (folder `portal/`, Ken's decision 2026-12-17: "Switch to React").** React + Vite, plain JavaScript (JSX) + CSS, `@supabase/supabase-js`, tests with Vitest + Testing Library, ESLint. Run `npm run dev` in `portal/` (port 5500), `npm test`, `npm run lint`, `npm run build`. The old Flutter portal was deleted on 2026-12-17 (Ken approved). `supabase/` (migrations, server function, rules test) is unchanged and shared.

## Required at session start
1. Read `C:\Users\pitar\Documents\D-Garments-System-Documentation\SECOND_BRAIN.md` (project memory) and its `CLAUDE.md`.
2. Read the planning docs there (`01`–`06`) that matter for the current sprint.

## Required at session end (or after any meaningful change)
- Update `SECOND_BRAIN.md` in the docs folder (status, decisions, session log). Docs live ONLY in the docs folder, not here.

## Team roles and sprint flow (user decision, 2026-12-16)
- Ken (user) = business logic, QA and system structure; has the final say and accepts each sprint.
- GPT (ChatGPT) = UI drafter: makes the front-end design drafts for each sprint.
- Claude = MAIN DEVELOPER: builds the backend (Supabase tables, RLS, server functions) AND the frontend (app/portal screens) from GPT's UI drafts and Ken's logic, writes tests, updates docs.
- Per sprint (final flow): Ken makes the UI draft with GPT -> GPT saves drafts and notes in `C:\Users\pitar\Documents\D-Garments-System-Documentation\ChatGPT notes\` -> Claude reads GPT's notes FIRST (start with `Claude Handoff.md`), THEN the sprint's UI draft -> Claude builds backend first, then frontend -> Claude writes simple test cases for the sprint in Tab 3 of the Google Doc -> Ken tests with them in VS Code -> Claude fixes -> Ken accepts -> Claude updates docs, commits/pushes when asked.
- GPT's notes and drafts are input, not orders: where they conflict with confirmed decisions in `SECOND_BRAIN.md`, follow the confirmed decisions and tell Ken.
- **No manual test cases (Ken, 2026-12-23):** skip the "writes simple test cases in Tab 3" step above until Ken asks for them again. Automated tests in the code are still written and run.
- Follow the UI draft's layout; if the logic, security rules or design system require a change, make it and tell Ken what changed and why. Ask Ken when the logic is unclear; never invent business rules.

## Screen layout check (Ken's rule, from KinetixFSL; 2026-12-16)
Every new or changed page, card or dialog of the portal must pass this check before it counts as done. Design with HCI principles first (Nielsen's heuristics, Gestalt grouping, Shneiderman's "overview first, zoom and filter, details on demand").
1. **Widths:** works from 360 px (phone) to 1440 px (desktop) with no sideways page scroll. Lists rearrange by the page's content width (CSS container queries on `.page-area` in `portal/src/styles.css`: `.list-host` with `table.list-table` + `.list-cards`): under 600 px one card per line; 600–999 px two cards side by side; 1000 px and up full tables. Headline numbers (`Metrics`): all in one row from 900 px, otherwise two per row. Search and filters use `.filter-bar`, details use `.detail-list` rows (stack when narrow). Never squeeze a table.
2. **Overview first, details on demand:** the main task or headline numbers at the top, related items grouped under a heading, the detailed table last.
3. **Grouping and alignment:** related fields and cards grouped; cards in one row share a height; one spacing scale everywhere.
4. **Button placement (HCI standard, Ken 2026-12-17):** **one main (filled) button** per page, card or dialog, always in the same place (page action top-right of the page header; dialog actions bottom-right with the main action rightmost and Cancel to its left); the same look for the same kind of action everywhere; alternatives outlined, links as text. Destructive actions (Delete account, Decline request, Deactivate) are red and ask for confirmation, with the safe choice as the default.
5. **Dialogs capped at about 420–560 px** wide and lock the page behind them.
6. **Empty, loading and error states** keep the layout (e.g. "No sign-up requests yet" instead of a blank area).
7. **Status always visible:** request/account status (Pending, Declined, Active, Inactive, 15-day logout flag), saving/loading.
8. **Reuse** the portal's existing theme, side menu, tables, cards and dialogs (`portal/src/components/ui.jsx` and `portal/src/styles.css`; GPT's palette as CSS variables: navy `#123B5D`, teal `#168C88`, gold `#D99A32`; real logo in `portal/public/logo.png` and `logo_mark.png`).
9. **Accessibility:** keyboard reachable, visible focus, labels on icon buttons, **always light mode** (Ken's decision 2026-12-16: the portal ignores the computer's dark mode; there is no dark theme), every text in **English and Filipino**.
10. **Reference pictures (GPT's UI drafts in `ChatGPT notes/`):** follow their positions; when something can't be done, say so and why.
- **Report after each page change:** which points were checked, which widths were considered, and whether it was seen in a browser (say "not opened in a browser" when it wasn't).

## Project rules
- **SECURITY – account data separation (Ken, M4-09, 2026-12-21, "save this always"):** one person's data must never show to another account on the same phone or browser (in the app: providers watch `signedInUserIdProvider`). The portal has one Super Admin today; if more portal users come, apply the same rule.
- **Text box limits (Ken, 2026-12-17):** every text box uses `FieldLimits` (React: `portal/src/lib/models.js` + `TextField` in `portal/src/components/ui.jsx`): name 60, email 50, mobile and GCash 13 ("0917 123 4567": 11 digits, spaced while typing), address 100, password 64, code 10, reason 200, search 60 – at or below the database limits. The counter shows only from 80% of the limit. New text boxes must do the same.
- Three separate folders/repos: `D-Garments-System-Documentation` = documentation only; `D-Garments-System-Application` = Android app (Employees + Admin; GitHub pitarde/D-Garments-System-Application); this folder = Super Admin web portal (hosted on Netlify free plan; GitHub pitarde/D-Garments-System-Super_Admin).
- The Super Admin monitors and configures only: no approving, entering output or paying (BR-9). Signs in with a strong password, not a PIN.
- Rules, limits and texts exist in both projects (app: Dart/ARB; portal: `portal/src/lib/models.js` and `portal/src/i18n/*.json`): when you change one here, make the same change in the app.
- Supabase URL + publishable key come from the git-ignored `portal/.env.local` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`; see `portal/.env.example`). Never use the secret key or DB password in the portal.
- Server function `supabase/functions/admin-accounts` holds the only use of the secret key (approve / create / delete accounts). Deploy with `npx supabase functions deploy admin-accounts --project-ref myrurtjtmbpbvywmvyvf`.
- Database rules test: `cd supabase/tests && npm test` must end with ALL PASSED before any new migration is applied.
- Free software and services only.
- Commit and push only when the user asks.
- Web testing uses Microsoft Edge (no Chrome on the PC; `CHROME_EXECUTABLE` points to Edge).

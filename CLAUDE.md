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
1. **Widths:** works from 360 px (phone) to 1440 px (desktop) with no sideways page scroll. Lists rearrange by the page's content width (CSS container queries on `.page-area` in `portal/src/styles.css`: `.list-host` with `table.list-table` + `.list-cards`): under 600 px one card per line; 600–999 px two cards side by side; 1000 px and up full tables. Headline numbers (`KpiCards`): all in one row from 900 px, otherwise two per row. Search and filters use `.list-bar`, details use `.detail-list` rows (stack when narrow). Never squeeze a table.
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

## Redesigned Overview and side bar (2026-12-24, designed by Claude at Ken's request)
- `OverviewPage.jsx` + the "Overview (redesign)" part of `styles.css`: `.kpi`, `.ov-card`, `.ov-row`, `.chip`, `.avatar`, `.delta`, `.skeleton`. Reuse these when the other pages are redesigned: 16 px card corners, 10 px inside, tinted icon chips (blue = value, teal = pieces, gold = days or waiting, peach = unpaid).
- One filled button in the page head, only when there is something to do. Zero = a green check, not a big "0". No help lines that repeat the label.
- `Shell.jsx`: no top bar from 840 px; language, Log out and the account are at the bottom of the side bar. The menu scrolls on a low window, the bottom stays.
- Never a peso amount for work without a price: "Pending" (`money()`).
- Lists (Sign-up requests is the model): `.ov-card.list-section` > `.list-bar` (`.segmented` + `SearchBox`) + `.people-table` / `.person-card`, `.empty`, `.skeleton-rows`; row action = `btn-soft`. No column that repeats the chosen tab. Windows use `<Dialog closeX>` instead of a Close button.
- **Role and job role are locked while the employee has a payment request waiting (Ken, 2026-12-24):** `account.requestWaiting`; the form says why, the database refuses it too (`REQUEST_WAITING`). Other details stay editable.
- Skeletons use the app's grey `#C8D1DA` (Ken, 2026-12-24); all pages share `.skeleton`.
- Payment method and GCash number are for employees only; an Admin is not paid through the system (Ken, 2026-12-24).
- Forms (Accounts is the model): `ChoiceField` for 2-3 options, `SelectField` for more, "Optional" beside the label (`labelExtra`), a form of more than about 7 boxes in steps (`Steps`). Destructive actions = red rows in "Access", always confirmed. `Person` (ui.jsx) = avatar, name and Gmail.
- Catalog: `ListBar`, `Empty` and `Item` in `CatalogPage.jsx` serve both the styles and the operations. `ActionRow` (ui.jsx) = an action as a row in a window, red when it takes something away.
- Pages with a period: `PeriodSelect` (`oversightParts.jsx`) in the page head with the dates as subtitle, `KpiCards` (ui.jsx; the first card is the most important). Work & pay is the model; `.output-list` = lines with an amount at the right in a window.
- **A pop-up keeps the focus (Ken, 2026-12-24):** the page behind never scrolls, clicks or gets the focus. Open windows only through `useDialogs().open` (`DialogHost` does it all); anything else that lies over the page uses `useScrollLock(open)`.
- **Pop-ups with a list have one fixed size (Ken, 2026-12-24):** `<Dialog fixed top={…}>`; `top` (the total) stays and only the list scrolls, with a visible scroll bar.
- Analytics: `Card` in `AnalyticsPage.jsx` inside `.ov-grid` (`wide` = full width); `DeltaPill` (ui.jsx) = change in percent; `.output-list`, `.op-bars`, `.checks` for the contents. Output per operation shows one chosen style (Ken, 2026-12-24): `repo.styleTotals` = `style_snapshot`, the same as Dina's app.
- **Graphs grow when Overview and Analytics open (Ken, 2026-12-24):** CSS only (`styles.css`, "graphs grow"), about 0.9 s at most, one bar after the other (`--at` = 0 to 1). `useSeen` (`lib/useSeen.js`) + `.grow-wait` hold a graph until it is on screen. A live update and Value/Pieces do not play it again; another period or style does. No motion with the computer's "reduce motion". Test: `graphs.test.jsx`.
- Reports: progress towards something = `.op-bar` with "Day {day} of {total}" (`NextArchive`); a button that is working shows `Spinner` in the icon's place.
- Audit trail: `.feed`, `.feed-day`, `.feed-row` = a list grouped by day; `<Dialog fixed="small">` for lists that are usually short.
- Sign-in: `.auth-page` (brand | form). **Slides between two views are solid, never with a fade (Ken, 2026-12-24):** both move their whole width at the same speed (`.auth-enter` / `.auth-leave`), and the old one keeps its content until it is out of sight.
- **Animations: name and time always in one `animation:` line (2026-12-26).** The Netlify build compresses the styles and drops the time of a line without a name, so it breaks only online. Check motion with `npm run build`, not only `npm run dev`. Test: "The compressed styles" in `portal.test.jsx`.
- `.segmented` = Ken's filter style everywhere: white bar, the chosen one navy with white text.

## Sign-in protection (Ken, 2026-12-24)
- **15 minutes without an action = logged out** (`lib/idle.js`, `auth/IdleGuard.jsx`), with a warning in the last minute; also after a refresh or sleep. Logging out closes every open window (`closeAll`).
- **The sign-in belongs to one browser tab** (sessionStorage). The portal has ONE address (`/`): any other link shows `NotFoundPage` and reads nothing; Netlify answers 404 (`public/_redirects`). New pages stay inside the Shell, never as an own address without a decision of Ken.
- **5 wrong passwords = 15 minutes locked + email to Ken:** server function `portal-login` with `portal_try` / `portal_result`; the hook `access_token_hook` (switched on in the Supabase dashboard) refuses the Super Admin's password anywhere else.
- **Code of the authenticator app** (`CodePage.jsx`): without it `app_role()` is null for the Super Admin, so the database shows nothing. Lost phone: remove the factor in the Supabase dashboard (Authentication > Users).
- Protection headers: `public/_headers`. A new outside address (font, API) must be added to its Content-Security-Policy.
- Tests: `test/security.test.jsx` and the last part of `supabase/tests/rules_test.mjs`.

## Deleting, day table and unpaid output (Ken, 2026-12-26)
- **What can be added can be deleted** (`useDelete`, `DeleteButton` in `CatalogPage.jsx`): a style or operation nobody used goes at once; a used one must be switched off first. The database only marks it (`deleted_at`): recorded output, prices, payments and reports keep it, the name can be used again, and it never comes back. Refused while unpaid work has no price (`UNPAID_NEEDS_PRICE`).
- **Nothing is deleted while someone is recording (Ken, 2026-12-26):** `SOMEONE_RECORDING`; switching off is always possible. `off_at` (styles, operations) = since when it is off: output typed before that moment is still accepted when it arrives later, Dina can add it to a day that started before it (`could_record`, `catalog_off`), and the pieces of a saved line can always be corrected while the day is open. Deleted without a price stays refused.
- **One day's output is always `DayTable`** (`oversightParts.jsx`), the same table as in the app: navy heading, Operation with the style under it, Pieces, Rate, Amount, sky blue Total.
- **Unpaid output per employee** (`UnpaidDialog.jsx`, from the employee's account and from Work & pay): the records now, and the copies `save_unpaid_copies()` makes every night at 12:10 AM (kept 30 days), each as Excel. The copies are read apart from the records, so they still open when the records are damaged.

## Images of styles and operations (Ken, 2026-12-26)
- Optional, one each: `ImageButton` in the rows ("+ Add image", or "View" when there is one; Ken, 2026-12-26) and `ImageDialog` (`pages/ImageDialog.jsx`; preview, then Save). `lib/image.js` makes a photo at most 1600 px and about 300 KB, and removes its hidden details (place). Files are in the PRIVATE storage bucket `catalog-images` (`<id>/<random>.jpg`; read = signed-in active accounts, add / delete = Super Admin with the code); the path is in `image_path` through `sa_set_image`. Another image = another path. The file is deleted by the portal (SQL can't). The portal's backup holds the paths, not the files.

## Deleting an account, Accounts page (Ken, 2026-12-26)
- **Delete an account:** `sa_delete_account` (database, all or nothing; not the server function). Refused while any output is not paid (`UNPAID_OUTPUT`) and for the only active Admin (`LAST_ADMIN`). Everything personal is erased, also in the log and the saved 3-week reports; only PAID pieces and amounts stay under a nameless row (`profiles.deleted_at`, another id, "Deleted person"; `nameDeleted` translates it). A new table with a link to `profiles` is moved by itself; a new column with personal text must be added to the wipe and its test ("no trace").
- **Accounts has two tables:** Admins, then Employees (with the Inside / Outside filter) (`PeopleTable`, `.accounts-pair`): side by side from 940 px of page width, else Admins above Employees; the status tabs and the search work for both.

## Project rules
- **First sign-in (Ken, 2026-12-24):** no generated passwords. A new account gets a secret random password on the server (never shown, stored or emailed; it blocks anyone who registered that Gmail earlier), the person signs in with Google and the app makes them set their own. "Forgot password" is the way back in. The "account ready" email is short, plain text, without a password or link, to stay out of Spam: keep it so.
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

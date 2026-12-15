# Feature folders (Super Admin portal)

Folders are added when their sprint starts (see `04-Module-Specifications.md` in the docs folder).

| Folder | What the Super Admin does | Sprint |
|---|---|---|
| `auth/` | Sign in (strong password) | 0 (placeholder), 1 |
| `accounts/` | Create/manage employee and admin accounts, reset PINs, unlock | 1 |
| `catalog/` | Garments, operations, price list with effective dates | 2 |
| `monitoring/` | View-only production, payroll and payment data | 3–5 |
| `analytics/` | Oversight analytics and PDF/Excel reports | 6 |
| `audit/` | Audit trail and data monitoring | 7 |

Shared code lives in `lib/core/`. The same core code exists in the Android app project: keep both in step.

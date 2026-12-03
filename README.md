# HealthAssist AI

AI-assisted pre-consultation and a patient-controlled, longitudinal health record. Development build: **fictional data only.**

- Architecture and decisions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- What is built and what is next: [docs/PROGRESS.md](docs/PROGRESS.md)

## Requirements

- Node.js 22.12+ (see `.nvmrc`), pnpm 10
- Docker Desktop (for the local Supabase stack)

## Getting started

```bash
pnpm install
pnpm db:start           # local Supabase in Docker
pnpm db:reset           # apply migrations + fictional seed
cp .env.example .env.local
pnpm db:status          # copy API_URL, PUBLISHABLE_KEY and SECRET_KEY into .env.local
pnpm dev                # http://localhost:3100
```

`SUPABASE_SECRET_KEY` is server-only and is used solely to send staff invitation emails. Never give it a `NEXT_PUBLIC_` prefix.

Local email (confirmation, reset and invitation links) is captured by Mailpit at http://127.0.0.1:54324. Email templates live in `supabase/templates/`; after changing them or `supabase/config.jsonc`, restart the stack (`pnpm exec supabase stop && pnpm db:start`).

### Fictional seed accounts

All use the local-only password `HealthAssist-Dev1`.

| Role                           | Email                              |
| ------------------------------ | ---------------------------------- |
| Platform admin                 | platform.admin@example.test        |
| Hospital admin                 | hospital.admin@inzira.example.test |
| Doctor (verified)              | dr.keza@inzira.example.test        |
| Doctor (verification pending)  | dr.mugisha@inzira.example.test     |
| Patient (shares with hospital) | patient.alice@example.test         |
| Patient (in care, not sharing) | patient.samuel@example.test        |
| Patient (no care relationship) | patient.diane@example.test         |

Seeded record numbers: Alice `HA-AXR7K2M9`, Samuel `HA-SMH4P8Q3`, Diane `HA-DGN5T6W2`. Jean Bosco Nkurunziza (`HA-JBN9K3R7`, born 1962-11-20) is registered at the hospital but has **no account**; issue him a link code from the admin patient page to try record claiming. A second hospital, "Umucyo Demo Clinic", is pending verification by the platform admin.

## Checks

```bash
pnpm check              # format + lint + typecheck + unit + database tests
pnpm build && pnpm test:e2e
```

`pnpm check` runs Prettier, ESLint, TypeScript, Vitest and pgTAP. Run it on a freshly reset database (`pnpm db:reset`): the e2e suite adds accounts and patients, which changes the counts some database tests expect.

Requires Node 22.12 or later (`.nvmrc` pins 24).

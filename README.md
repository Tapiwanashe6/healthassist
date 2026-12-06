# HealthAssist AI

AI-assisted pre-consultation and a patient-controlled, longitudinal health record. Development build: **fictional data only.**

- Architecture and decisions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- What is built and what is next: [docs/PROGRESS.md](docs/PROGRESS.md)

## Requirements

- **Node.js 24** (pinned in `.nvmrc`; `package.json` `engines` requires 24.x), pnpm 10
- Docker Desktop (for the local Supabase stack)

Install Node 24 with a version manager, then let it read `.nvmrc`:

```bash
# nvm (https://github.com/nvm-sh/nvm)
nvm install && nvm use          # reads .nvmrc → 24
# or fnm: fnm install && fnm use; or Volta: volta install node@24
corepack enable                 # provides the pnpm version pinned in package.json
node --version                  # v24.x
```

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

| Role                              | Email                              |
| --------------------------------- | ---------------------------------- |
| Platform admin                    | platform.admin@example.test        |
| Hospital admin                    | hospital.admin@inzira.example.test |
| Licence verification officer (RW) | licence.officer@example.test       |
| Doctor (verified)                 | dr.keza@inzira.example.test        |
| Doctor (verification pending)     | dr.mugisha@inzira.example.test     |
| Patient (shares with hospital)    | patient.alice@example.test         |
| Patient (in care, not sharing)    | patient.samuel@example.test        |
| Patient (no care relationship)    | patient.diane@example.test         |

Seeded record numbers: Alice `HA-AXR7K2M9`, Samuel `HA-SMH4P8Q3`, Diane `HA-DGN5T6W2`. Jean Bosco Nkurunziza (`HA-JBN9K3R7`, born 1962-11-20) is registered at the hospital but has **no account**; issue him a link code from the admin patient page to try record claiming. A second hospital, "Umucyo Demo Clinic", is pending verification by the platform admin.

## Checks

```bash
pnpm check              # format + lint + typecheck + unit + database tests
pnpm build && pnpm test:e2e
pnpm eval               # AI evaluations against the real model (needs OPENAI_API_KEY; never in CI)
```

`pnpm check` runs Prettier, ESLint, TypeScript, Vitest and pgTAP. Run it on a freshly reset database (`pnpm db:reset`): the e2e suite adds accounts and patients, which changes the counts some database tests expect.

### Test credentials stay in the test environment

- The seed accounts, their password and the keys printed by `pnpm db:status` belong to the **local, throwaway** Supabase stack. They are well-known development values and grant nothing anywhere else.
- `supabase/seed.sql` is only loaded by `pnpm db:reset` on the local stack (and on CI's throwaway stack); `supabase db push` never runs it. Never load it into a hosted project.
- The AI pre-consultation reads `OPENAI_API_KEY` from `.env.local` (server-only). CI and end-to-end tests set `AI_PROVIDER=mock`, a deterministic test model that needs no key.
- CI uses no repository secrets. It fails the build if anything resembling a real key (`sb_secret_…`, an OpenAI key, or a filled-in `SUPABASE_SECRET_KEY=` / `OPENAI_API_KEY=`) is committed.
- Production keys live only in the hosting provider's environment settings, never in the repository.

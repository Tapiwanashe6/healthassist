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
pnpm db:status          # copy API URL and Publishable key into .env.local
pnpm dev                # http://localhost:3100
```

Local email (confirmation and reset links) is captured by Mailpit at http://127.0.0.1:54324.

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

## Checks

```bash
pnpm check              # lint + typecheck + unit + database tests
pnpm build && pnpm test:e2e
```

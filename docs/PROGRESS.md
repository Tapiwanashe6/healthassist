# HealthAssist AI — Progress

The running record of what is built, verified and outstanding. Architecture and decisions live in [ARCHITECTURE.md](ARCHITECTURE.md).

## Phase 1 · Foundation — complete (2026-12-03)

### Built

| Area             | What exists                                                                                                                                                                                                           | Where                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Database         | 17 tables (jurisdictions, identity, hospitals, memberships, doctor profiles, care assignments, policies, consents, access sessions, emergency reviews, audit log, notifications), enums, indexes on every foreign key | `supabase/migrations/`                                 |
| Consent & access | `grant_sharing_consent`, `revoke_sharing_consent`, `open_patient_chart`, `close_patient_chart`, `can_view_patient_record`; read models for the patient's sharing and access history                                   | migration `…0400`                                      |
| Immutability     | Triggers block UPDATE/DELETE on the audit log, policy texts, acceptances and consent items; consents can only go active → revoked; access sessions can only be closed                                                 | migrations `…0300`, `…0400`                            |
| Security         | RLS on every table, column-level grants, no client write access to consents, sessions or the audit log; functions run with `search_path = ''`                                                                         | migration `…0500`                                      |
| Auth             | Patient sign-up with email confirmation, sign-in, sign-out, password reset, versioned terms/privacy acceptance, patient profile creation, role routing, `requireWorkspace()`                                          | `src/server/actions/`, `src/lib/auth/`, `src/proxy.ts` |
| UI               | Design tokens, Inter, shadcn/ui base, provenance badge, patient shell (top bar + mobile tab bar), doctor/admin shell (sidebar), landing, auth pages, onboarding, three dashboards, read-only Sharing & access         | `src/app/`, `src/components/`                          |
| i18n             | Complete English catalog; Kinyarwanda falls back to English until reviewed by a native speaker; language switcher saved to profile                                                                                    | `messages/`, `src/i18n/`                               |
| Seed             | RW jurisdiction (no emergency numbers), one fictional hospital, 3 departments, platform admin, hospital admin, 2 doctors (1 verified), 3 patients, draft policy texts                                                 | `supabase/seed.sql`                                    |
| CI               | Lint, typecheck, unit, DB lint, pgTAP, type-drift check, build, Playwright                                                                                                                                            | `.github/workflows/ci.yml`                             |

### Verified

| Suite                                                                   | Result       |
| ----------------------------------------------------------------------- | ------------ |
| pgTAP (RLS, consent, revocation, append-only)                           | 52 / 52 pass |
| Vitest (redirect safety, role routing, locales)                         | 18 / 18 pass |
| Playwright (every role, cross-role blocking, full sign-up flow, mobile) | 13 / 13 pass |
| ESLint, TypeScript, production build                                    | clean        |

### Known limitations (by design for Phase 1)

- Emergency access is rejected (`emergency_access_not_enabled`) until the Phase 7 workflow (notification + admin review) exists.
- `hospital_holds_records()` returns false until encounters exist (Phase 5), so the `own_hospital` basis is unused.
- Granting/revoking consent works in the database but has no UI yet (Phase 2).
- Policy texts are drafts, not reviewed by counsel.

## Next: Phase 2 · Hospital administration

- [ ] Platform admin: register and verify hospitals
- [ ] Hospital admin: departments, invite doctors (service-role module, audited), verify licences, assign patients
- [ ] Doctor invitation acceptance and profile completion
- [ ] Patient UI: grant and revoke sharing, with "review before sharing" preview
- [ ] Multi-hospital switcher for admins

## Open questions for the product owner

1. Legal review items in ARCHITECTURE §3 before any real patient data.

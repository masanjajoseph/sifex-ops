# SIFEX v2 Architecture

SIFEX v2 keeps the existing Next.js application as the frontend and introduces a
Spring Boot REST API under `/api/v2`. Production stays on `main` until v2 passes
its release checks. Both applications read the same PostgreSQL schema so the
migration can proceed one endpoint at a time.

## Environment rules

- **Development database:** Neon `neondb` only. Configure it in `.env.local`
  (frontend) and `backend/.env` (Spring Boot). Both files are git-ignored.
- **Production database:** Neon `sifex-ops`. Do not point v2 development or tests
  at this database.
- TCRA integration keeps its existing RSA-SHA1 signing contract. Moving the
  workflow engine to Spring Boot must not change TCRA request bodies, geography
  codes or response handling.
- Workflow status changes must go through the workflow engine, with audit log,
  timeline entry and notifications. The Spring implementation mirrors the
  existing validation and rejection rules.

## Migration phases

1. **Foundation (this branch)** ΓÇö Spring Boot project, `/api/v2/health`,
   `/api/v2/version`, security deny-by-default, Flyway disabled until a reviewed
   baseline exists, PWA manifest, service worker and offline outbox.
2. **Identity and audit** ΓÇö Auth/RBAC, permissions and audit foundation.
3. **Workflow engine** ΓÇö Status definitions, transition validation, audit,
   timeline, notifications and side effects.
4. **Module endpoints** ΓÇö Tracking, export (MAWB/HAWB), import, warehouse,
   billing, delivery, reports, settings and TCRA.
5. **Frontend cutover** ΓÇö Change one Next.js data call at a time from the legacy
   route to `/api/v2/...`; keep both implementations until parity tests pass.
6. **Retire legacy handlers** ΓÇö Remove a Next.js API route only after the v2
   route has been live and verified.

`next.config.ts` proxies `/api/v2/*` to `SPRING_API_URL` when that variable is
set, so the browser and Next.js can call the Spring API without exposing an
extra public hostname.

## Release process

- `VERSION` holds the current release line (`2.0.0-SNAPSHOT` while in
  development).
- Release candidates use `v2.0.0-rc.N`; stable releases use `v2.0.0`.
- Merge v2 to `main` only after the release checklist passes. Until then,
  production continues to run the current `main`.
- Deploy frontend and backend as separate services. Both must report the same
  release version; `/api/v2/version` is the backend check.

## PWA and offline behaviour

- `app/manifest.ts` and `public/sw.js` make the app installable.
- The service worker caches the public shell and last-known snapshots of
  selected read-only APIs (`/api/tracking`, `/api/workflow-progress`,
  `/api/master-awbs`, `/api/house-awbs`, `/api/billing`, `/api/deliveries`,
  `/api/customers`). It never caches mutations.
- Tracking results are also stored in IndexedDB, with an "offline snapshot"
  timestamp shown to the user.
- Workflow actions submitted while offline go to `lib/pwa/outbox.ts`. On
  reconnect each queued action is checked against the server's current
  `GET_ACTIONS` list before it is replayed. If the shipment moved to another
  status, the action is marked as a conflict and is not sent.
- Payments (`RECEIVE_PAYMENT`, `CONFIRM_PAYMENT`, and similar actions) are
  online-only. Offline billing may prepare data, but `PAID` is written only
  after server confirmation.
- Signing out clears IndexedDB data, the outbox and Sifex cache storage so a
  shared device does not keep another user's last-known shipment data.

## Local commands

```powershell
# Frontend
npm ci
npx prisma generate
npx tsc --noEmit

# Backend (from backend/)
$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-21..."
.\mvnw.cmd test
```

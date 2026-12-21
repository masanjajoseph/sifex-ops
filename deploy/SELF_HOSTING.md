# Sifex on a persistent Linux server

Run one Spring Boot service and one Next.js Node process. Only the TLS reverse proxy should accept public connections. Both services use the existing PostgreSQL schema. No Vercel functions or scheduled serverless invocations are required.

## Build

1. Install Java 21, Node 22, curl, Chromium, and fonts. Make the service account `sifex` and install the release under `/srv/sifex`. Keep production secrets outside this directory.
2. Build the API with `cd backend && sh mvnw clean package`. Copy the executable Spring Boot jar from `target/` to `/srv/sifex/backend/api.jar`.
3. At the project root run `npm ci`, `npm run db:generate`, then `SPRING_API_URL=http://127.0.0.1:8080 npm run build`. Supply build environment variables through the deployment environment. Next builds the v2 rewrite at build time. Set the public app URL to the HTTPS origin.
4. Back up the database and apply reviewed Prisma migrations using the existing baseline. Keep Flyway disabled on the Prisma-managed schema. Run schema migrations once per release, outside service startup.

## Run

Keep `/etc/sifex/api.env` and `/etc/sifex/web.env` root-owned with mode 0600. Set the same `DATABASE_URL`, `SIFEX_JWT_SECRET` (at least 32 bytes), and issuer in both files. Set the CORS origin on the API. On the web service set `AUTH_SECRET`, `AUTH_URL`, `NEXT_PUBLIC_APP_URL`, and `PUPPETEER_EXECUTABLE_PATH`. Preserve the existing MFA encryption key and environment-specific push, storage, email, SMS and TCRA configuration.

Install both units from `deploy/systemd` under `/etc/systemd/system`. Ensure the service account can write the Next cache and any upload directory. Run `systemctl daemon-reload` then `systemctl enable --now sifex-api sifex-web`. Verify the API health response and web login locally. Forward HTTPS to 127.0.0.1 port 3000 with the original Host and trusted forwarding headers. Support streaming and byte ranges.

The web process runs the existing TCRA queue timer. A manual retry puts failed events back in the queue for the next cycle. Keep one scheduler active. Retain the existing Redis worker if using BullMQ. A failed Spring request must never be repeated through Prisma. Check the saved record before retrying a timed-out write.

## Remaining Node responsibilities

Session handling, staff forms, MFA, customer access, QR handoff, push delivery, PDF rendering and other local handlers still need Node. Keep the database connection for these features. A future Spring-only deployment requires migrating their individual contracts and data access.

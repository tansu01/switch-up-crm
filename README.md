# Switch-Up CRM

Single-administrator CRM for Switch-Up Hypnotherapy, deployed as a Node 18 application on Hostinger with MariaDB. All business dates are entered/displayed in `Australia/Brisbane`; canonical timestamps are stored in UTC.

## Current milestone

- Secure administrator login, database-backed sessions and CSRF protection
- Dashboard totals, upcoming appointments, follow-ups and failure indicators
- Searchable/filterable/paginated client list
- Manual clients, appointments, interactions, status history and follow-ups
- Schema for additional contacts, source identities/tags, staged imports, Calendly sync, templates, queued messages and delivery events
- Read-only Calendly baseline/polling with idempotent client and appointment reconciliation
- Staged Ignite import with source-ID idempotency, offset timestamp conversion, historical tags and ambiguity review
- Editable appointment automation rules and email/SMS templates with placeholder validation, shared email signature, previews and SMS segment limits
- Rule/template changes rebuild or cancel unsent future manual-appointment jobs while preserving sent history
- Email and SMS disabled by default pending approved credentials/content

## Local setup

1. Copy `.env.example` to `.env` and provide local values. Never commit `.env`.
2. Install dependencies: `npm install`
3. Apply migrations: `npm run migrate`
4. Set `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `ADMIN_NAME`. On first startup, the application creates the administrator only when the admin table is empty. Later restarts do not overwrite the account or password. `npm run admin:create` remains available for an explicit administrator reset.
5. Build: `npm run build`
6. Start: `npm start`

The Hostinger build command is `npm run build`, output directory is `crm`, and entry file is `server.js`.

## Production commands

```sh
node crm/migrate.js
node crm/create-admin.js
node crm/calendly-sync.js --baseline --dry-run
node crm/calendly-sync.js --baseline
node crm/calendly-sync.js
node crm/ignite-import.js --stage /protected/path/ignite-prepared.json
node crm/ignite-import.js --commit <batch-reference>
node crm/message-worker.js
node scripts/cron.js
```

Hostinger Calendly cron configuration:

- Schedule: every five minutes (`*/5 * * * *`)
- Command: `/opt/alt/alt-nodejs18/root/bin/node /home/u479040585/domains/wheat-dog-260421.hostingersite.com/hbuilds/current/nodejs/scripts/cron.js`
- `CALENDLY_ENABLED=false` makes the command exit successfully without database or API work.
- Hostinger application variables are copied at production startup to
  `~/.switch-up-crm-cron.env` with owner-only permissions. The generated cron
  launcher loads this protected file because hPanel cron processes do not
  inherit Node application variables. Do not place secrets in the cron command.
- The sync uses a MariaDB named lock, so an overlapping invocation exits safely.

The future message worker will use a separate cron job after email/SMS providers and templates are approved. It is not run by the Calendly cron.

The first Calendly run must be an explicit baseline. Preview it with `--baseline --dry-run`, then commit it with `--baseline`. Existing bookings are imported without creating message jobs. Normal polling refuses to run before the baseline and exits safely while `CALENDLY_ENABLED=false`. The message worker also remains inert while its integration is disabled.

Ignite source files are converted to a protected structured staging file outside the repository. Staging preserves every raw row and separates ready, warning and review records. Committing is resumable in small transactions, matches source IDs first and email second, and never creates outreach jobs. Historical tags remain metadata; they do not infer appointments, attendance, consent or live CRM status.

## Required production environment

See `.env.example`. Secrets belong in Hostinger environment configuration, never in Git. Set `NODE_ENV=production`, `APP_URL` to the final HTTPS URL and `TRUST_PROXY=1` behind Hostinger's proxy.

## Backups

Before importing live data or enabling integrations, take a database export and verify restoration into a separate database. Source exports, raw imports and backups must remain outside the public application directory.

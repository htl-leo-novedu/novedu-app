# Postgres database, Drizzle & credentials

How the app talks to its one data store, Azure Database for PostgreSQL Flexible
Server. Read it before touching Mastra storage (`app/mastra/index.ts`), the Drizzle
setup (`lib/db/`), migrations, `instrumentation.ts`, `scripts/db/*` or any of the
`novedu_*` stores. The Azure side (the `az` profile, logging in, firewall rules,
stage resources) is in `docs/azure-runtime-env.md`.

These must hold; each is explained in its section below:

- Every consumer takes the ONE pool from `getPool()`; nothing re-implements the
  connection setup (Auth rule; One pool, two consumers).
- Production is always passwordless Entra / Managed Identity; password auth is
  dev/test/CI only (Auth rule).
- The app role owns the tables it creates at boot; the ownership hazard must not
  occur (Privilege model).
- Never point a local boot at `novedu_prod` (Privilege model).
- No foreign keys between `novedu_*` and `mastra_*` (Schema & migrations).
- Once startup finishes, every table the server reads exists, Mastra's included
  (Schema & migrations).

## Auth rule (password OR Entra ID, chosen from the URL)

The connection config is built in ONE place, `buildPoolConfig()` in
`lib/db/pool.ts`, behind `getPool()`. Every consumer (Drizzle, the Mastra store, the
e2e helper `e2e/db.ts`) takes its pool from `getPool()`; never re-implement the
parse or the auth decision at a call site. The mode is picked from the URL itself,
with no separate flag:

1. **Password auth**: the URL carries a password. Dev/test/CI only.
2. **Microsoft Entra ID (passwordless)**: no password in the URL. `password` becomes
   an async callback returning an Entra access token. node-postgres calls it for
   every NEW physical connection, so tokens refresh by themselves.

Gotchas the code relies on (commented in `lib/db/pool.ts`):

- `connectionString` is **never** passed to the `Pool`. node-postgres re-parses it
  and lets it override explicit fields, which would silently drop the token callback.
- Any `sslmode` other than `disable` means TLS with certificate verification, so an
  unrecognised mode never downgrades to plaintext.
- A role name that is an Entra UPN must be URL-encoded in `DATABASE_URL` (`@` →
  `%40`, and `#` → `%23`, since guest UPNs contain `#EXT#`); `buildPoolConfig`
  decodes it.

### When to use which (policy)

- **Production is ALWAYS passwordless Entra / Managed Identity.** A production
  `DATABASE_URL` never carries a password; keeping the secret out of the URL is the
  point.
- **Password auth is a dev/test/CI escape hatch** for environments that cannot do
  Entra (the CI service container, a remote coding agent, a machine without
  `az login`). Neither path may be removed.
- A password-carrying `DATABASE_URL` is itself a secret; treat it as one.

### The Entra credential chain

The token comes from `buildDataStoreCredential()` (`lib/azure-credential.ts`): an
explicit chain of `AzureCliCredential` (local dev) then `ManagedIdentityCredential`
(on Azure). Never `DefaultAzureCredential`, and never a chain hand-built at a call
site. `DefaultAzureCredential` would try `EnvironmentCredential` first and pick up
`AZURE_TENANT_ID` / `AZURE_CLIENT_ID` / `AZURE_CLIENT_SECRET`, which are set for user
sign-in (`auth.ts`). That app registration has no Postgres role, so it would
authenticate as the wrong principal. On Azure the `az` CLI is absent, so the CLI
credential fails fast and the chain falls through to the Managed Identity.

- **`STORAGE_TENANT_ID`** is the database's tenant. It is a separate variable from
  the sign-in `AZURE_TENANT_ID`, even though both name the same tenant today.
  Optional locally (unset means the `az` profile's default tenant).
- **`AZURE_CONFIG_DIR`** selects the `az` profile the CLI credential shells out to.
  A local `.env` sets it to the **absolute** path of the Novedu profile (`.env` does
  not expand `~`). Without it the credential asks your default profile, whose token
  the server rejects. Setting up and logging in to that profile: `docs/azure-runtime-env.md`,
  "Access".

### Identities

The server `psql-novedu` holds one database per stage, `novedu_dev` and
`novedu_prod`. Each stage's app logs in as its Managed Identity, `ca-novedu-<stage>`.
The server's Entra admin is the security group `novedu-dev`, and **every developer
logs in under the group's name** with their own Entra token as the password, so
every developer's `DATABASE_URL` is the same:

```
postgresql://novedu-dev@psql-novedu.postgres.database.azure.com/novedu_dev?sslmode=require
```

Local development runs against `novedu_dev`, where a group session acts as the dev
app role (Privilege model). Your machine's IP needs a firewall rule on `psql-novedu`
(`docs/azure-runtime-env.md`).

### Querying a stage by hand

To look something up in a stage's data, run a small Node script with the repository's own
`pg`, from the repository root. It signs in as the group, fetches the token itself, so the
token is never shown, and can only read:

```bash
export AZURE_CONFIG_DIR=~/.htl-azure-novedu
STAGE=dev node --input-type=module -e '
import { execFileSync } from "node:child_process";
import pg from "pg";
const az = "account get-access-token --resource-type oss-rdbms --query accessToken -o tsv";
const client = new pg.Client({
  host: "psql-novedu.postgres.database.azure.com",
  database: `novedu_${process.env.STAGE}`,
  user: "novedu-dev",
  password: execFileSync("az", az.split(" "), { encoding: "utf8" }).trim(),
  ssl: true,
  options: "-c default_transaction_read_only=on",
});
await client.connect();
console.table((await client.query("SELECT module, count(*) FROM novedu_codes GROUP BY module")).rows);
await client.end();
'
```

- **Both databases hold real student data.** Ask for counts and ids where they answer the
  question, and never export rows (`docs/azure-runtime-env.md`, "Access").
- Keep the read-only option. A change to a stage's data is never an ad-hoc statement: it
  is agreed with the developer leading the environment first.
- For `psql` or `pg_dump`, use the `postgres:18` container image; its client version
  matches the server.

## `lib/db/pool.ts`: the one seam

`lib/db/pool.ts` imports nothing but `pg` and the credential builder, so the
Playwright helper (`e2e/db.ts`) can call `getPool()` without pulling the app's query
layer into the test runner. Keep it that way.

`getPool()` returns one `pg.Pool` per process. The pool settings and their reasons
are commented in the file. Two are capacity rules that must be kept in mind
elsewhere:

- `max: 20` is sized against the server's `max_connections = 50` (B1ms tier). Both
  stages, local development, every Playwright worker and admin sessions share that
  server, and each stage runs exactly one process. This, and the Drizzle migrator
  taking no lock, is why one replica per stage is a hard limit
  (`docs/azure-runtime-env.md`).
- `connectionTimeoutMillis` bounds the wait for a free client, so an exhausted pool
  or unreachable server fails into the stores' never-throw paths (and `/health`)
  instead of hanging requests.

The session timezone is pinned to UTC. The app's own queries are
timezone-independent anyway (`date_trunc(..., 'UTC')`, `timestamptz` columns), but
`now()` and ad-hoc expressions follow the session setting.

## One pool, two consumers

Both consumers share the same `getPool()` handle: one pool, one auth decision, no
lifecycle mismatch.

1. **Drizzle** (`getDb()` in `lib/db/index.ts`) for the `novedu_*` tables in schema
   `public`.
2. **Mastra** (`app/mastra/index.ts`): `PostgresStore` from `@mastra/pg` with
   `pool: getPool()` and `schemaName: "mastra"`. Mastra never closes a pool passed
   in this way. Its **workflows domain runs in memory** (`WorkflowsInMemory`): every
   agent run would otherwise write, read back and delete a transient snapshot, three
   round trips per turn for state nothing here resumes. Threads and messages (Mastra
   Memory) stay in Postgres.

With `DATABASE_URL` unset the app still boots and skips migrations, but chat fails,
because codes and the agents' memory need the database.

## Privilege model

Each stage's app role is a **plain login role**: not superuser, no `CREATEDB` /
`CREATEROLE`, and **not the database owner**. It holds `CONNECT` + `CREATE` on its
stage's database and `USAGE` + `CREATE` on exactly two schemas, `public` (the
`novedu_*` tables) and `mastra` (Mastra's tables). `REVOKE CREATE ON SCHEMA public
FROM public` closes the default-open schema. The role **owns the tables it creates
at boot** (Drizzle's migrations in `public`, Mastra's `init()` in `mastra`) and
nothing else.

**Why `CREATE` on the database.** It only permits creating schemas. Drizzle's
migrator always runs `CREATE SCHEMA IF NOT EXISTS` for its bookkeeping schema
(`public`) before anything else, and Postgres checks the privilege before the
`IF NOT EXISTS` shortcut. Without the grant every boot fails with `permission denied
for database`. The same grant lets `initMastraStorage()` create `mastra` on a
database where provisioning has not (a container, CI).

**Why ownership, not DML-only.** Mastra's `init()` runs `CREATE TABLE IF NOT EXISTS`
/ `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` on every boot, even when nothing needs
creating, and Postgres refuses `ALTER TABLE` to a non-owner. A DML-only role would
fail every boot. Table ownership is the role's actual runtime requirement.

**Revisit point.** Table owners bypass Row-Level Security unless a table is marked
`FORCE ROW LEVEL SECURITY`. If RLS is ever introduced, that is the point to decide on
a stricter split (a separate owner role, out-of-band migrations, a DML-only app
role), not before.

**The ownership hazard.** In Postgres the identity that creates an object owns it.
If anything other than the stage's app role creates a table or column the app later
alters (a developer session, an admin script, a restore), that identity owns it, and
the app role's next boot fails on Mastra's `ALTER TABLE` or a migration: the stage
is locked out of its own objects. In telemetry this shows as a failed boot statement
with SQLSTATE `42501` (`docs/telemetry.md`). Three guards prevent it:

- **Local boots act as the dev app role.** In `novedu_dev` only, the group
  `novedu-dev` is a member of `ca-novedu-dev` and carries the role default `alter
  role "novedu-dev" in database novedu_dev set role = 'ca-novedu-dev'`. Every
  developer session (a local `npm run dev`, an e2e run, an admin script) therefore
  acts as the app role from its first statement, and whatever it creates (a new
  migration's tables, a Mastra upgrade's columns) is owned by `ca-novedu-dev` as if
  the stage had booted it. Admin work that must not act as the app role starts with
  `SET ROLE NONE`.
- **Never point a local boot at `novedu_prod`.** It has no such default: there the
  group is a plain admin, so a local boot would create group-owned objects (and
  migrate prod ahead of its deployed image). Prod's objects are created only by the
  prod stage's own boot.
- **Provisioning creates `mastra` as the admin**, so the schema is owned by the admin
  with `USAGE` + `CREATE` granted to the app role, instead of by whichever identity
  happens to boot first.

**Provisioning.** `scripts/db/provision-stage.mjs <dev|prod>` (with
`scripts/db/provision-stage.sql`) sets up one stage: the Managed Identity's role, the
database owned by the admin group, the `mastra` schema, `revoke connect on database
… from public` (stage isolation), the grants above and the dev-only role default. It
is idempotent, run by a member of the admin group, and `--check` verifies a stage
without changing it. How to run it: `docs/azure-runtime-env.md`, "Postgres roles and
stage isolation".

## Schema & migrations

- The schema lives in two files, both in `drizzle.config.ts`'s `schema` array and
  migrated together: `lib/db/schema.ts` (the app's `novedu_*` tables) and
  `lib/db/auth-schema.ts` (the hand-maintained mirror of better-auth's tables; its
  header says how to re-check it after a better-auth upgrade).
- `npm run db:generate` (drizzle-kit, no database connection) writes a migration into
  the committed `drizzle/` folder. Creating and dropping a table in one generate run
  needs a `--hints` argument naming the create; otherwise drizzle-kit cannot tell it
  from a rename (`npx drizzle-kit generate --help`). A schema change without its
  migration fails `tests/unit/schema-drift.unit.test.ts`.
- Startup order (`instrumentation.ts`, whose header lists every step): the read-only **provenance preflight**
  (`lib/db/auth-mode-preflight.ts`, one sign-in mode per database, `docs/auth.md`
  "Demo mode"), then the Drizzle migrations (`lib/db/migrate.ts`), then
  `initMastraStorage()`, then (demo builds) the persona seed. Each step fails loud: a
  server must not run against a schema older than its code. The Dockerfile copies
  `drizzle/` into the image.
- **Mastra's tables are created at boot.** `PostgresStore` creates them only lazily,
  on the first agent run, but `lib/code-stats-store.ts` reads `mastra_threads` and
  `mastra_messages` directly. `initMastraStorage()` (`app/mastra/index.ts`) therefore
  creates the `mastra` schema and Mastra's tables at startup, so **once startup
  finishes, every table this server reads exists.** The schema statement lives in
  that function, beside the `init()` it guards, and not in a Drizzle migration, which
  would pull Mastra's schema into the `novedu_*` migration history.
- **User ids.** A migration seeded `novedu_user` and `novedu_account` from every user
  id the other tables already referenced, so those rows' `novedu_user.id` is the
  user's Entra `oid`, and the matching `novedu_account` row lets that identity's
  sign-in link to the seeded row. A user signing in for the first time gets a random
  id. Code must never assume `novedu_user.id` equals the `oid`.
- **HARD RULE: no foreign keys between `novedu_*` and `mastra_*` tables.** Mastra owns
  its data model; relationships are by value (`docs/codes.md`, the join model). The
  only foreign keys in the `novedu_*` space are `novedu_session.user_id`,
  `novedu_account.user_id` and `novedu_student_media.owner_id` → `novedu_user.id` (cascade, `docs/auth.md`); every other
  `user_id` / `created_by` column, and `novedu_user_chats.code`, joins by value.

### Query gotchas

- The temporal tables `novedu_files` and `novedu_images` enforce "at most one active
  version per name" with a partial unique index on `name WHERE valid_until IS NULL`
  (`docs/files.md`, `docs/images.md`).
- A duplicate-key branch goes through `isUniqueViolation()` (`lib/db/errors.ts`):
  drizzle wraps the driver error, so SQLSTATE `23505` sits on a nested `cause`. Plain
  upserts use `ON CONFLICT` instead.
- A conditional `UPDATE` (the optimistic-concurrency guards) reads its affected row
  count through `affectedRows()` (`lib/db/result.ts`).
- Mastra's columns are camelCase (`"resourceId"`, `"createdAt"`) and must be
  double-quoted in raw SQL; Postgres lower-cases unquoted identifiers.
- Rows from a raw `db.execute(sql\`…\`)` bypass drizzle's column mappers: timestamps
  arrive as strings and `COUNT` / `SUM` as bigint strings. Convert explicitly, as
  `lib/code-stats-store.ts` and `lib/usage-stats-store.ts` do.

## Tables

Each table's meaning and rules live in its feature doc:

| Tables | Doc |
| --- | --- |
| `novedu_codes`, `novedu_user_chats`, `novedu_recent_codes` | `docs/codes.md` |
| `novedu_writing_submissions` | `docs/writing.md` |
| `novedu_reports` | `docs/reports.md` |
| `novedu_coding_keys` | `docs/coding.md` |
| `novedu_files` | `docs/files.md` |
| `novedu_student_media` | `docs/student-media.md` |
| `novedu_images` | `docs/images.md` |
| `novedu_usage_by_code`, `novedu_usage_by_user` | `docs/usage-metering.md` |
| `novedu_achievements`, `novedu_quiz_results`, `novedu_user_settings` | `docs/home.md` |
| `novedu_moodle_links`, `novedu_moodle_targets` | `docs/moodle.md` |
| `novedu_youth_protection_hits` | `docs/youth-protection.md` |
| `novedu_user`, `novedu_session`, `novedu_account`, `novedu_verification` | `docs/auth.md` |
| `novedu_device_code` | `docs/api.md` |
| `novedu_drizzle_migrations` | Drizzle's bookkeeping (`lib/db/migrate.ts`) |

Mastra's own tables live in schema `mastra`.

## Deletion

There is no garbage collection (one exception below). Codes and their data live until a teacher deletes
them on `/codes`, or deletes the uploaded file they use on `/files` (`docs/files.md`,
"Versions"). Both run `deleteCodesAndData` (`lib/code-stats-store.ts`, whose comments give
the order). The rules it follows:

- Mastra threads and messages are deleted only through Mastra's own storage API
  (`deleteThread`), never by hand in `mastra.*`.
- The app-owned rows go in **one transaction** that first locks the selected
  `novedu_codes` rows `FOR UPDATE`, so a concurrent quiz-result save (which holds its
  code row `FOR SHARE`) either commits first or finds the code gone. The code row is
  deleted last, so a failure leaves the code listed and the delete safe to retry.
- `novedu_achievements` rows are never deleted: an earned badge holds no code
  (`docs/home.md`).
- `novedu_youth_protection_hits` is the one table with its own expiry: rows older
  than 30 days are deleted on every insert (`docs/youth-protection.md`).

## Store failures

A Drizzle error's message embeds the statement's parameter values: user ids, a
student's text, an API key. A store that catches a database error therefore never
hands it to the console. It reports through `reportStoreFailure`
(`lib/store-failure.ts`), which logs a fixed message plus the SQLSTATE and records the
same through `recordError` (`docs/telemetry.md`). Callers outside the stores that
catch a database error (a server action, a route's session lookup) use it too.
`tests/unit/store-failure-logging.unit.test.ts` guards the stores.

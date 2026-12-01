# services/db

Postgres access for the app. Database: **Supabase** (eu-west-2, London), moved
from Neon on 2026-12-01. Vercel functions run in `lhr1` (`vercel.json`) so the
app sits next to the database.

## Files

| File | Purpose |
|---|---|
| `client.ts` | `getSql()` / `requireSql()`: one memoized postgres.js client |
| `retry.ts` | `withRetry(fn)`: backoff for transient connection drops |
| `schema.sql` | The whole schema. Idempotent. Applied by `npm run db:push` |
| `client.test.ts` | Gate: client config (`prepare: false`), null when unconfigured |
| `jsonb-binding.test.ts` | Gate: no `${...}::jsonb` params (see the trap below) |

## Connection strings

| Var | Points at | Used by |
|---|---|---|
| `DATABASE_URL` | Supabase **transaction** pooler, port 6543 | the app (and Vercel) |
| `DATABASE_URL_UNPOOLED` | Supabase **session** pooler, port 5432 | `db:push`, `db:migrate-supabase` |
| `NEON_DATABASE_URL_UNPOOLED` | old Neon db (read only) | `db:migrate-supabase`, `eval:db-migration` |

- The transaction pooler cannot keep prepared statements, so the client runs
  with `prepare: false`. Do not remove it.
- URL-encode special characters in the password (`@` is `%40`). A raw `@`
  makes the URL parse to the wrong host.

## Writing queries (postgres.js)

```ts
const sql = requireSql();
const rows = await withRetry(() => sql`select * from nibbs_users where id = ${id}`);
```

- **Transactions**: `sql.begin(async (tx) => { await tx`...`; })`. Every
  statement must use `tx` inside the callback. A query built with `sql` outside
  the callback runs on its own connection, outside the transaction.
- **Trusted fragments**: `${sql.unsafe(SELECT_COLUMNS)}` splices raw SQL.
- **Arrays**: cast them, e.g. `any(${codes}::text[])`. An empty JS array needs the cast.
- **jsonb params, the trap**: write `${JSON.stringify(x)}::text::jsonb`.
  With a bare `${JSON.stringify(x)}::jsonb`, postgres.js sees a jsonb param and
  JSON-encodes the string a second time, so Postgres stores a jsonb *string*,
  not an object. `jsonb-binding.test.ts` fails the build on the bare form.
- **Dates**: read `date` columns as text (`to_char(...)` / `::text`). The driver
  would turn them into timezone-shifted JS Dates.
- **Types returned**: timestamptz is a `Date`, bigint is a `string` (exact),
  jsonb is a parsed object, int/boolean are native.

## Security

`schema.sql` enables row level security on every table with no policies. That
closes Supabase's public Data API (anon key) to these tables. The app connects
as the table owner, which bypasses RLS, so nothing changes for it. **Add every
new table to the RLS list at the bottom of `schema.sql`.**

## The Neon -> Supabase migration

`npm run db:migrate-supabase` (`scripts/db-migrate-neon-to-supabase.mjs`):

1. Refuses if the target has rows (unless `--replace-target`, which snapshots them first).
2. Reads Neon in one READ ONLY, REPEATABLE READ snapshot.
3. In ONE Supabase transaction: applies `schema.sql`, checks schema parity
   (only the legacy `(user_id, night_date)` constraint may differ), clears seed
   rows, copies every table in FK order as Postgres JSON text, and verifies
   per-table row count + md5 (columns hashed by name) against Neon.
   Any mismatch rolls everything back.
4. Re-verifies after commit. Writes `/tmp/neon-to-supabase/` progress log,
   Neon snapshot, `report.md`, `report.csv`.

`--dry-run` does all of it and rolls back. Pure helpers live in
`scripts/lib/migrate.mjs` with gate tests in `scripts/lib/migrate.test.mjs`.

`npm run eval:db-migration` checks live parity Neon vs Supabase, driver type
shapes through the transaction pooler, RLS coverage, and pooler concurrency.
After cutover Neon stops getting writes, so use `-- --skip-parity`.

## Afternoon-duty contract step

Supabase was built from `schema.sql`, which no longer creates the legacy
`nibbs_night_attendance_user_id_night_date_key` constraint. So on Supabase the
afternoon-duty contract step is already done, and `npm run db:contract-afternoon`
is a no-op.

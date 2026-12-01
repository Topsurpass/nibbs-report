// Live eval for the Neon -> Supabase move. Writes nothing that survives: every
// probe that inserts runs inside a transaction that is rolled back.
//
//   npm run eval:db-migration
//
// Checks:
//   1. Data parity: every Neon table has the same row count and md5 on Supabase.
//      (Once production writes to Supabase, Neon is frozen and this check is
//      expected to drift; pass --skip-parity after cutover.)
//   2. Driver parity through the APP's connection (DATABASE_URL, transaction
//      pooler, prepare:false): the value shapes the repositories rely on.
//   3. Unsafe-fragment splicing and empty-array binding, as the repositories use them.
//   4. RLS on every nibbs_ table (Supabase Data API closed).
//   5. Concurrency through the transaction pooler without prepared-statement clashes.
//
// Exit 0 only if every check passes.

import { isDeepStrictEqual } from "node:util";
import { connect, hostOf, loadEnvLocal, requireEnv } from "./lib/db.mjs";
import { checksumSql } from "./lib/migrate.mjs";

loadEnvLocal();
const SKIP_PARITY = process.argv.includes("--skip-parity");
const appUrl = requireEnv("DATABASE_URL");
const neonUrl = SKIP_PARITY ? null : requireEnv("NEON_DATABASE_URL_UNPOOLED", "NEON_DATABASE_URL");

let pass = 0;
let fail = 0;
function ok(name, cond, detail = "") {
	if (cond) pass++;
	else fail++;
	console.log(`${cond ? "✓" : "✗"} ${name}${detail ? `  (${detail})` : ""}`);
}

class Rollback extends Error {}
async function inRollback(sql, fn) {
	try {
		await sql.begin(async (tx) => {
			await fn(tx);
			throw new Rollback();
		});
	} catch (e) {
		if (!(e instanceof Rollback)) throw e;
	}
}

const app = connect(appUrl, { max: 5 });
console.log(`App connection: ${hostOf(appUrl)}`);

try {
	// ---- 1. Data parity ----------------------------------------------------
	if (!SKIP_PARITY) {
		const neon = connect(neonUrl);
		const sb = connect(requireEnv("DATABASE_URL_UNPOOLED", "DATABASE_URL"));
		try {
			const meta = async (db) => {
				await db`set time zone 'UTC'`;
				await db`set datestyle = 'ISO, MDY'`;
				const cols = await db`
					select table_name as t, column_name as c from information_schema.columns
					where table_schema = 'public' order by 1, ordinal_position`;
				const pks = await db`
					select c.conrelid::regclass::text as t, a.attname as c
					from pg_constraint c
					join unnest(c.conkey) with ordinality as k(attnum, ord) on true
					join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
					where c.contype = 'p' and c.connamespace = 'public'::regnamespace order by 1, k.ord`;
				const group = (rows) => rows.reduce((m, r) => m.set(r.t, [...(m.get(r.t) ?? []), r.c]), new Map());
				return { cols: group(cols), pks: group(pks) };
			};
			const [nm, sm] = [await meta(neon), await meta(sb)];
			for (const t of [...nm.cols.keys()].sort()) {
				if (!sm.cols.has(t)) {
					ok(`parity ${t}`, false, "missing on Supabase");
					continue;
				}
				const [a] = await neon.unsafe(checksumSql(t, nm.pks.get(t), nm.cols.get(t)));
				const [b] = await sb.unsafe(checksumSql(t, sm.pks.get(t), sm.cols.get(t)));
				ok(`parity ${t}`, a.n === b.n && a.md5 === b.md5, `neon ${a.n} / supabase ${b.n}${a.md5 === b.md5 ? "" : ", md5 differs"}`);
			}
		} finally {
			await Promise.allSettled([neon.end(), sb.end()]);
		}
	}

	// ---- 2 + 3. Driver parity through the app connection -----------------------
	await inRollback(app, async (tx) => {
		const [u] = await tx`
			insert into nibbs_users (first_name, last_name, email, password_hash)
			values ('Eval', 'Probe', ${`eval-probe-${Date.now()}@example.invalid`}, 'x')
			returning id, created_at, is_active`;
		ok("uuid default returns a string", typeof u.id === "string" && u.id.length === 36);
		ok("timestamptz parses to Date", u.created_at instanceof Date && !Number.isNaN(u.created_at.getTime()));
		ok("boolean parses to boolean", u.is_active === true);

		const [bank] = await tx`
			insert into nibbs_banks (code, name, collateral) values ('EVAL000001', 'Eval Bank', 9007199254740993)
			returning collateral`;
		ok("bigint comes back as an exact string", bank.collateral === "9007199254740993", String(bank.collateral));

		// The repository pattern (src/services/schedule/repository.ts). The param
		// must be typed text: cast straight to ::jsonb, postgres.js JSON-encodes
		// the already-JSON string again and the report is stored as a string.
		const report = { sections: [{ name: "x", items: [1, 2] }], note: "eval" };
		const [r] = await tx`
			insert into nibbs_schedule_reports (report_date, handover_type, data, created_by)
			values (${"2026-12-01"}, 'morning', ${JSON.stringify(report)}::text::jsonb, ${u.id})
			returning report_date::text as report_date, data, jsonb_typeof(data) as kind`;
		ok("JSON.stringify(...)::text::jsonb stores an object, not a string", r.kind === "object", r.kind);
		const [trap] = await tx`select jsonb_typeof(${JSON.stringify(report)}::jsonb) as kind`;
		ok("the bare ::jsonb cast really is the double-encoding trap (guard still needed)", trap.kind === "string", trap.kind);
		// jsonb stores keys in its own order, so compare structurally, not as text.
		ok("jsonb parses to the same object", isDeepStrictEqual(r.data, report), JSON.stringify(r.data));
		ok("date read via ::text is YYYY-MM-DD", r.report_date === "2026-12-01", r.report_date);

		const COLS = "id, to_char(night_date, 'YYYY-MM-DD') as night_date, shift";
		const [a] = await tx`
			insert into nibbs_night_attendance (user_id, night_date, shift, signed_in_at, source)
			values (${u.id}, ${"2026-11-30"}, 'night', ${new Date("2026-11-30T20:05:00Z")}, 'self')
			on conflict (user_id, night_date, shift) do nothing
			returning ${tx.unsafe(COLS)}`;
		ok("sql.unsafe fragment splices into returning", a?.night_date === "2026-11-30" && a?.shift === "night");
		const [b] = await tx`
			insert into nibbs_night_attendance (user_id, night_date, shift, signed_in_at, source)
			values (${u.id}, ${"2026-11-30"}, 'afternoon', ${new Date("2026-11-30T13:05:00Z")}, 'self')
			returning id`;
		ok("night + afternoon on the same date allowed (legacy constraint gone)", Boolean(b?.id));

		const hits = await tx`
			select ${tx.unsafe(COLS)} from nibbs_night_attendance
			where night_date = any(${["2026-11-30", "2026-12-01"]}::date[]) and user_id = ${u.id}`;
		ok("array param binds to date[]", hits.length === 2, `${hits.length} rows`);

		const before = await tx`select count(*)::int as n from nibbs_banks`;
		await tx`delete from nibbs_banks where not (code = any(${[]}::text[]))`;
		const after = await tx`select count(*)::int as n from nibbs_banks`;
		ok("empty text[] binds (syncBanks with an empty list deletes all)", before[0].n > 0 && after[0].n === 0);
	});

	const [{ n: leaked }] = await app`select count(*)::int as n from nibbs_users where email like 'eval-probe-%'`;
	ok("probe rows rolled back", leaked === 0, `${leaked} left`);

	// ---- 4. RLS ----------------------------------------------------------------
	const rls = await app`
		select relname, relrowsecurity from pg_class
		where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'nibbs\\_%'`;
	const open = rls.filter((r) => !r.relrowsecurity).map((r) => r.relname);
	ok(`RLS enabled on all ${rls.length} nibbs_ tables`, rls.length >= 10 && open.length === 0, open.join(", "));

	// ---- 5. Pooler concurrency ---------------------------------------------------
	const results = await Promise.allSettled(
		Array.from({ length: 25 }, (_, i) => app`select ${i}::int as i, count(*)::int as n from nibbs_banks`),
	);
	const errors = results.filter((r) => r.status === "rejected").map((r) => r.reason?.message);
	ok("25 concurrent queries through the transaction pooler", errors.length === 0, errors[0] ?? "");
} catch (err) {
	fail++;
	console.log(`✗ eval crashed: ${err instanceof Error ? err.message : err}`);
} finally {
	await app.end();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);

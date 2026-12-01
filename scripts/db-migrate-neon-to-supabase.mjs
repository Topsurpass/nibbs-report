// Copy every row of the Neon database into Supabase, then prove the copy.
//
//   npm run db:migrate-supabase -- --dry-run          # full rehearsal, rolls back
//   npm run db:migrate-supabase                       # real run; target must be empty
//   npm run db:migrate-supabase -- --replace-target   # re-copy over existing target rows
//
// Env (process env first, then .env.local):
//   NEON_DATABASE_URL_UNPOOLED (or NEON_DATABASE_URL)  source, only read
//   DATABASE_URL_UNPOOLED                              target, Supabase session pooler (5432)
//
// How it stays safe:
//   - Neon is read inside a READ ONLY, REPEATABLE READ transaction: one
//     consistent snapshot across all tables, and no write is possible.
//   - Every write to Supabase (schema.sql, clearing the schema's seed rows, the
//     copy, the verification) happens in ONE transaction. Any failure rolls the
//     whole thing back and Supabase is left exactly as it was.
//   - Rows travel as Postgres JSON text (json_agg -> json_populate_recordset),
//     never through JS Date/number parsing, so microsecond timestamps and
//     bigints arrive bit-for-bit.
//   - Verification is a server-side md5 over every row's text form, ordered by
//     primary key, on both sides. Counts AND hashes must match or it rolls back.
//   - The target must be empty unless --replace-target, which snapshots the
//     target's rows to /tmp before replacing them.
//
// Artifacts: /tmp/neon-to-supabase/progress.log (follow with tail -f) and a
// per-run folder with the Neon snapshot, report.md and report.csv.

import { mkdirSync, appendFileSync, writeFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { connect, hostOf, loadEnvLocal, projectRoot, requireEnv } from "./lib/db.mjs";
import {
	batchOffsets,
	checksumSql,
	diffSchemas,
	insertFromJsonSql,
	isNeonUrl,
	progressLine,
	quoteIdent,
	selectPageAsJsonSql,
	toCsv,
	topoSortTables,
} from "./lib/migrate.mjs";

const TITLE = "neon-to-supabase";
const BATCH = 500;
// Neon still has the pre-afternoon-duty (user_id, night_date) unique
// constraint; schema.sql no longer creates it and the code no longer uses it
// (repositories write `on conflict (user_id, night_date, shift)`). Supabase
// starts without it, i.e. with the afternoon-duty contract step already done.
const ALLOWED_DIFFS = [
	"constraint:nibbs_night_attendance.nibbs_night_attendance_user_id_night_date_key",
	"index:nibbs_night_attendance.nibbs_night_attendance_user_id_night_date_key",
];

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has("--dry-run");
const REPLACE = args.has("--replace-target");
for (const a of args) {
	if (!["--dry-run", "--replace-target"].includes(a)) {
		console.error(`Unknown flag ${a}`);
		process.exit(2);
	}
}

const baseDir = "/tmp/neon-to-supabase";
const runDir = `${baseDir}/run-${new Date().toISOString().replace(/[:.]/g, "-")}${DRY_RUN ? "-dry" : ""}`;
const logPath = `${baseDir}/progress.log`;
mkdirSync(`${runDir}/snapshot`, { recursive: true });

function log(line) {
	const stamped = `${new Date().toISOString()} ${line}`;
	console.log(line);
	appendFileSync(logPath, stamped + "\n");
}

class DryRunRollback extends Error {}

loadEnvLocal();
const sourceUrl = requireEnv("NEON_DATABASE_URL_UNPOOLED", "NEON_DATABASE_URL");
const targetUrl = requireEnv("DATABASE_URL_UNPOOLED");

if (isNeonUrl(targetUrl)) {
	console.error("DATABASE_URL_UNPOOLED points at Neon. The target must be Supabase. Refusing.");
	process.exit(1);
}
if (hostOf(sourceUrl) === hostOf(targetUrl)) {
	console.error("Source and target are the same host. Refusing.");
	process.exit(1);
}

console.log(`Follow progress: tail -f ${logPath}`);
log(`[${TITLE}] start${DRY_RUN ? " (DRY RUN, will roll back)" : ""}${REPLACE ? " (--replace-target)" : ""}`);
log(`[${TITLE}] source ${hostOf(sourceUrl)}  ->  target ${hostOf(targetUrl)}`);

const source = connect(sourceUrl);
const target = connect(targetUrl);

// Same canonical text output on both sides, so md5(row::text) is comparable.
const SESSION_SETTINGS = [
	"set time zone 'UTC'",
	"set datestyle = 'ISO, MDY'",
	"set intervalstyle = 'postgres'",
	"set extra_float_digits = 1",
	"set bytea_output = 'hex'",
];

async function introspect(db) {
	const tables = (
		await db`
			select table_name from information_schema.tables
			where table_schema = 'public' and table_type = 'BASE TABLE'
			order by 1`
	).map((r) => r.table_name);
	const columns = (
		await db`
			select table_name as table, column_name as column, udt_name as type,
			       (is_nullable = 'YES') as nullable, column_default as default, ordinal_position as pos
			from information_schema.columns where table_schema = 'public'
			order by table_name, ordinal_position`
	).map((r) => ({ ...r }));
	const constraints = (
		await db`
			select conrelid::regclass::text as table, conname as name, pg_get_constraintdef(oid) as def
			from pg_constraint where connamespace = 'public'::regnamespace and conrelid <> 0`
	).map((r) => ({ ...r }));
	const indexes = (
		await db`select tablename as table, indexname as name, indexdef as def from pg_indexes where schemaname = 'public'`
	).map((r) => ({ ...r }));
	const pks = await db`
		select c.conrelid::regclass::text as table, a.attname as column
		from pg_constraint c
		join unnest(c.conkey) with ordinality as k(attnum, ord) on true
		join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
		where c.contype = 'p' and c.connamespace = 'public'::regnamespace
		order by 1, k.ord`;
	const fks = (
		await db`
			select conrelid::regclass::text as table, confrelid::regclass::text as references
			from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace`
	).map((r) => ({ ...r }));
	const pkOf = new Map();
	for (const { table, column } of pks) pkOf.set(table, [...(pkOf.get(table) ?? []), column]);
	return { tables, columns, constraints, indexes, pkOf, fks };
}

async function checksums(db, tables, meta) {
	const out = new Map();
	for (const t of tables) {
		const cols = meta.columns.filter((c) => c.table === t).map((c) => c.column);
		const [r] = await db.unsafe(checksumSql(t, meta.pkOf.get(t) ?? [], cols));
		out.set(t, { n: r.n, md5: r.md5 });
	}
	return out;
}

const schemaSql = readFileSync(fileURLToPath(new URL("src/services/db/schema.sql", projectRoot)), "utf8");
const startedAt = Date.now();
const report = { tables: [], diffs: [], committed: false };

try {
	// ---- Preflight: what is already in the target? -------------------------
	const pre = await introspect(target);
	const targetBefore = new Map();
	for (const t of pre.tables) {
		const [r] = await target.unsafe(`select count(*)::int as n from ${quoteIdent(t)}`);
		targetBefore.set(t, r.n);
	}
	const occupied = [...targetBefore].filter(([, n]) => n > 0);
	if (occupied.length && !REPLACE) {
		log(`[${TITLE}] ABORT: target already has rows: ${occupied.map(([t, n]) => `${t}=${n}`).join(", ")}`);
		log(`[${TITLE}] Re-run with --replace-target to snapshot and replace them.`);
		process.exitCode = 1;
		throw new Error("target not empty");
	}
	if (occupied.length) {
		mkdirSync(`${runDir}/target-before`, { recursive: true });
		for (const [t] of occupied) {
			const [r] = await target.unsafe(`select coalesce(json_agg(x)::text, '[]') as rows from ${quoteIdent(t)} x`);
			writeFileSync(`${runDir}/target-before/${t}.json`, r.rows);
		}
		log(`[${TITLE}] snapshotted ${occupied.length} non-empty target tables to ${runDir}/target-before/`);
	}

	await source.begin("isolation level repeatable read read only", async (src) => {
		for (const s of SESSION_SETTINGS) await src.unsafe(s);
		const srcMeta = await introspect(src);
		const order = topoSortTables(srcMeta.tables, srcMeta.fks);
		const srcSums = await checksums(src, order, srcMeta);
		const total = [...srcSums.values()].reduce((a, b) => a + b.n, 0);
		log(`[${TITLE}] source: ${order.length} tables, ${total} rows. Copy order: ${order.join(" -> ")}`);

		await target.begin(async (dst) => {
			for (const s of SESSION_SETTINGS) await dst.unsafe(s.replace(/^set /, "set local "));

			// 1. Schema. Idempotent DDL, transactional, so it rolls back with everything else.
			await dst.unsafe(schemaSql).simple();
			log(`[${TITLE}] schema.sql applied (inside the transaction)`);

			// 2. Schema parity: same tables, columns, constraints, indexes.
			const dstMeta = await introspect(dst);
			const diffs = diffSchemas(srcMeta, dstMeta, ALLOWED_DIFFS);
			const missingTables = srcMeta.tables.filter((t) => !dstMeta.tables.includes(t));
			if (missingTables.length) throw new Error(`Tables missing in target after schema.sql: ${missingTables.join(", ")}`);
			report.diffs = diffs;
			for (const d of diffs) log(`[${TITLE}] schema diff ${d.allowed ? "(expected)" : "(UNEXPECTED)"} ${d.key}: ${d.detail}`);
			const unexpected = diffs.filter((d) => !d.allowed);
			if (unexpected.length) throw new Error(`${unexpected.length} unexpected schema difference(s); see log. Nothing committed.`);

			// 3. Clear the target (schema.sql seeds default banks; --replace-target rows), children first.
			for (const t of [...order].reverse()) await dst.unsafe(`delete from ${quoteIdent(t)}`);

			// 4. Copy, parents first.
			let done = 0;
			for (const t of order) {
				const cols = dstMeta.columns.filter((c) => c.table === t).map((c) => c.column);
				const pk = srcMeta.pkOf.get(t) ?? [];
				const { n } = srcSums.get(t);
				const pages = [];
				for (const offset of batchOffsets(n, BATCH)) {
					const [{ rows }] = await src.unsafe(selectPageAsJsonSql(t, pk, BATCH, offset));
					pages.push(rows);
					await dst.unsafe(insertFromJsonSql(t, cols), [rows]);
					done += JSON.parse(rows).length;
				}
				writeFileSync(`${runDir}/snapshot/${t}.json`, `[${pages.map((p) => p.slice(1, -1)).filter(Boolean).join(",")}]`);
				log(progressLine(TITLE, done, total, startedAt, Date.now(), `copied ${t} (${n})`));
			}

			// 5. Sequences (none today; uuids everywhere). Generic so a future serial column is covered.
			const seqs = await dst`
				select s.relname as seq, t.relname as table, a.attname as column
				from pg_class s
				join pg_depend d on d.objid = s.oid and d.deptype in ('a', 'i')
				join pg_class t on t.oid = d.refobjid
				join pg_attribute a on a.attrelid = t.oid and a.attnum = d.refobjsubid
				where s.relkind = 'S' and t.relnamespace = 'public'::regnamespace`;
			for (const { seq, table, column } of seqs) {
				await dst.unsafe(
					`select setval(${quoteIdent(seq).replace(/"/g, "'")}::regclass, coalesce((select max(${quoteIdent(column)}) from ${quoteIdent(table)}), 0) + 1, false)`,
				);
				log(`[${TITLE}] sequence ${seq} reset to max(${table}.${column}) + 1`);
			}

			// 6. Verify inside the transaction: counts and hashes must match the source snapshot.
			const dstSums = await checksums(dst, order, dstMeta);
			let bad = 0;
			for (const t of order) {
				const s = srcSums.get(t);
				const d = dstSums.get(t);
				const match = s.n === d.n && s.md5 === d.md5;
				if (!match) bad++;
				report.tables.push({
					table: t,
					neon: s.n,
					before: targetBefore.get(t) ?? 0,
					after: d.n,
					neonMd5: s.md5,
					supabaseMd5: d.md5,
					match,
				});
			}
			if (bad) throw new Error(`${bad} table(s) failed verification. Rolled back.`);
			log(`[${TITLE}] verified ${order.length}/${order.length} tables: counts and md5 match`);

			if (DRY_RUN) throw new DryRunRollback();
		});
	});
	report.committed = true;
	log(`[${TITLE}] COMMITTED to Supabase`);

	// 7. Re-verify after commit, from a fresh read of the target.
	const after = await checksums(target, report.tables.map((r) => r.table), await introspect(target));
	const drift = report.tables.filter((r) => after.get(r.table).md5 !== r.neonMd5);
	if (drift.length) throw new Error(`Post-commit check failed for ${drift.map((r) => r.table).join(", ")}`);
	log(`[${TITLE}] post-commit re-check: all tables still match`);
} catch (err) {
	if (err instanceof DryRunRollback) {
		log(`[${TITLE}] dry run complete: everything verified, then rolled back. Supabase unchanged.`);
	} else {
		process.exitCode = 1;
		log(`[${TITLE}] FAILED: ${err instanceof Error ? err.message : err}`);
	}
} finally {
	await Promise.allSettled([source.end(), target.end()]);
}

// ---- Report ---------------------------------------------------------------
if (report.tables.length) {
	const header = ["table", "neon_rows", "supabase_rows_before", "supabase_rows_after", "neon_md5", "supabase_md5", "match"];
	const rows = report.tables.map((r) => [r.table, r.neon, r.before, r.after, r.neonMd5, r.supabaseMd5, r.match]);
	writeFileSync(`${runDir}/report.csv`, toCsv(header, rows));

	const allMatch = report.tables.every((r) => r.match);
	const verdict = DRY_RUN
		? allMatch
			? "DRY RUN PASSED. Every table copied and verified, then rolled back."
			: "DRY RUN FAILED verification."
		: report.committed && allMatch
			? "MIGRATION SUCCEEDED. Supabase holds an exact copy of Neon."
			: "MIGRATION FAILED. Nothing was committed.";
	const md = [
		`# Neon -> Supabase migration`,
		``,
		`**${verdict}**`,
		``,
		`Run: ${runDir}  `,
		`Source: ${hostOf(sourceUrl)}  `,
		`Target: ${hostOf(targetUrl)}  `,
		`Duration: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
		``,
		`| table | Neon rows | Supabase before | Supabase after | md5 match |`,
		`|---|---:|---:|---:|:---:|`,
		...report.tables.map((r) => `| ${r.table} | ${r.neon} | ${r.before} | ${r.after} | ${r.match ? "yes" : "NO"} |`),
		``,
		`Schema differences: ${report.diffs.length ? "" : "none"}`,
		...report.diffs.map((d) => `- ${d.allowed ? "expected" : "UNEXPECTED"} \`${d.key}\`: ${d.detail}`),
		``,
	].join("\n");
	writeFileSync(`${runDir}/report.md`, md);
	console.log(`\n${md}`);
	console.log(`CSV: ${runDir}/report.csv`);
	console.log(`Neon snapshot: ${runDir}/snapshot/`);
}

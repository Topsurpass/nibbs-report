import { test } from "node:test";
import assert from "node:assert/strict";
import {
	batchOffsets,
	checksumSql,
	diffSchemas,
	insertFromJsonSql,
	isNeonUrl,
	normalizeIndexDef,
	progress,
	progressLine,
	quoteIdent,
	selectPageAsJsonSql,
	toCsv,
	topoSortTables,
} from "./migrate.mjs";

// The real FK graph of this schema: users is the parent of almost everything.
const TABLES = [
	"nibbs_banks",
	"nibbs_night_attendance",
	"nibbs_nip_bank_codes",
	"nibbs_password_resets",
	"nibbs_push_log",
	"nibbs_push_subscriptions",
	"nibbs_schedule_reports",
	"nibbs_sessions",
	"nibbs_shift_dismissals",
	"nibbs_users",
];
const FKS = [
	{ table: "nibbs_sessions", references: "nibbs_users" },
	{ table: "nibbs_password_resets", references: "nibbs_users" },
	{ table: "nibbs_schedule_reports", references: "nibbs_users" },
	{ table: "nibbs_nip_bank_codes", references: "nibbs_users" },
	{ table: "nibbs_night_attendance", references: "nibbs_users" },
	{ table: "nibbs_night_attendance", references: "nibbs_users" }, // recorded_by: duplicate edge
	{ table: "nibbs_push_subscriptions", references: "nibbs_users" },
	{ table: "nibbs_push_log", references: "nibbs_users" },
	{ table: "nibbs_shift_dismissals", references: "nibbs_users" },
];

test("topoSortTables puts every parent before its children", () => {
	const order = topoSortTables(TABLES, FKS);
	assert.equal(order.length, TABLES.length);
	for (const { table, references } of FKS) {
		assert.ok(order.indexOf(references) < order.indexOf(table), `${references} before ${table}`);
	}
});

test("topoSortTables is stable (alphabetical within a level)", () => {
	const order = topoSortTables(TABLES, FKS);
	assert.deepEqual(order.slice(0, 2), ["nibbs_banks", "nibbs_users"]);
	assert.deepEqual(topoSortTables([...TABLES].reverse(), [...FKS].reverse()), order);
});

test("topoSortTables handles a multi-level chain", () => {
	assert.deepEqual(
		topoSortTables(["c", "b", "a"], [
			{ table: "c", references: "b" },
			{ table: "b", references: "a" },
		]),
		["a", "b", "c"],
	);
});

test("topoSortTables ignores self-references and FKs to unknown tables", () => {
	assert.deepEqual(
		topoSortTables(["a", "b"], [
			{ table: "a", references: "a" },
			{ table: "b", references: "auth.users" },
		]),
		["a", "b"],
	);
});

test("topoSortTables throws on a cycle instead of looping", () => {
	assert.throws(
		() => topoSortTables(["a", "b"], [
			{ table: "a", references: "b" },
			{ table: "b", references: "a" },
		]),
		/cycle between: a, b/,
	);
});

test("batchOffsets pages exactly over the rows", () => {
	assert.deepEqual(batchOffsets(0, 500), []);
	assert.deepEqual(batchOffsets(1, 500), [0]);
	assert.deepEqual(batchOffsets(500, 500), [0]);
	assert.deepEqual(batchOffsets(501, 500), [0, 500]);
	assert.deepEqual(batchOffsets(1200, 500), [0, 500, 1000]);
	assert.throws(() => batchOffsets(10, 0), /positive integer/);
});

test("checksumSql hashes columns by name, so physical column order cannot change the hash", () => {
	// Neon has is_active at the END (added by ALTER TABLE); a fresh Supabase table
	// has it mid-row. Same columns in any order must produce the same SQL.
	const neonOrder = checksumSql("nibbs_users", ["id"], ["id", "email", "created_at", "is_active"]);
	const freshOrder = checksumSql("nibbs_users", ["id"], ["id", "is_active", "email", "created_at"]);
	assert.equal(neonOrder, freshOrder);
	assert.match(neonOrder, /row\(t\."created_at", t\."email", t\."id", t\."is_active"\)::text/);
	assert.doesNotMatch(neonOrder, /string_agg\(t::text/);
});

test("checksumSql orders rows by the full primary key and survives an empty table", () => {
	const q = checksumSql("nibbs_shift_dismissals", ["user_id", "shift", "night_date"], ["user_id", "shift", "night_date"]);
	assert.match(q, /order by t\."user_id", t\."shift", t\."night_date"\)/);
	assert.match(q, /md5\(coalesce\(.*, ''\)\)/);
	assert.match(q, /count\(\*\)::int as n/);
});

test("checksumSql refuses a table without a primary key or columns", () => {
	assert.throws(() => checksumSql("t", [], ["a"]), /no primary key/);
	assert.throws(() => checksumSql("t", ["a"], []), /no columns/);
});

test("selectPageAsJsonSql reads a page as one JSON text, ordered by PK", () => {
	const q = selectPageAsJsonSql("nibbs_users", ["id"], 500, 1000);
	assert.equal(
		q,
		`select coalesce(json_agg(p)::text, '[]') as rows from (select * from "nibbs_users" order by "id" limit 500 offset 1000) p`,
	);
});

test("insertFromJsonSql types the param as text so the driver cannot re-encode it", () => {
	const q = insertFromJsonSql("nibbs_banks", ["code", "name"]);
	assert.equal(
		q,
		`insert into "nibbs_banks" ("code", "name") select "code", "name" from json_populate_recordset(null::"nibbs_banks", $1::text::json)`,
	);
});

test("quoteIdent escapes embedded quotes", () => {
	assert.equal(quoteIdent('we"ird'), '"we""ird"');
});

const side = (over = {}) => ({
	columns: [
		{ table: "t", column: "id", type: "uuid", nullable: false, default: "gen_random_uuid()" },
		{ table: "t", column: "n", type: "int8", nullable: false, default: "0" },
	],
	constraints: [{ table: "t", name: "t_pkey", def: "PRIMARY KEY (id)" }],
	indexes: [{ table: "t", name: "t_pkey", def: "CREATE UNIQUE INDEX t_pkey ON public.t USING btree (id)" }],
	...over,
});

test("diffSchemas: identical schemas have no differences", () => {
	assert.deepEqual(diffSchemas(side(), side()), []);
});

test("diffSchemas ignores column position (compares by name)", () => {
	const s = side();
	const reordered = side({ columns: [...s.columns].reverse() });
	assert.deepEqual(diffSchemas(s, reordered), []);
});

test("diffSchemas flags type, nullability and default drift", () => {
	const target = side({
		columns: [
			{ table: "t", column: "id", type: "uuid", nullable: false, default: "gen_random_uuid()" },
			{ table: "t", column: "n", type: "int4", nullable: true, default: "0" },
		],
	});
	const diffs = diffSchemas(side(), target);
	assert.equal(diffs.length, 1);
	assert.equal(diffs[0].key, "column:t.n");
	assert.equal(diffs[0].allowed, false);
	assert.match(diffs[0].detail, /int8 not null .* != target int4 null/);
});

test("diffSchemas reports objects missing on either side and honours the allow-list", () => {
	const source = side({
		constraints: [
			...side().constraints,
			{ table: "t", name: "t_legacy_key", def: "UNIQUE (n)" },
		],
	});
	const target = side({
		indexes: [...side().indexes, { table: "t", name: "t_new_idx", def: "CREATE INDEX t_new_idx ON public.t USING btree (n)" }],
	});
	const diffs = diffSchemas(source, target, ["constraint:t.t_legacy_key"]);
	assert.deepEqual(
		diffs.map((d) => [d.key, d.allowed]),
		[
			["constraint:t.t_legacy_key", true],
			["index:t.t_new_idx", false],
		],
	);
	assert.match(diffs[0].detail, /only in source/);
	assert.match(diffs[1].detail, /only in target/);
});

test("normalizeIndexDef strips the schema qualifier", () => {
	assert.equal(
		normalizeIndexDef("CREATE INDEX x ON public.t USING btree (a)"),
		"CREATE INDEX x ON t USING btree (a)",
	);
	assert.equal(normalizeIndexDef("CREATE INDEX x ON ONLY public.t (a)"), "CREATE INDEX x ON ONLY t (a)");
});

test("progress computes percent, rate and ETA deterministically", () => {
	assert.deepEqual(progress(50, 100, 0, 10_000), { pct: 50, rate: 5, etaSec: 10 });
	assert.deepEqual(progress(100, 100, 0, 10_000), { pct: 100, rate: 10, etaSec: 0 });
	assert.deepEqual(progress(0, 0, 0, 1000), { pct: 100, rate: 0, etaSec: 0 });
	assert.equal(progress(0, 10, 0, 1000).etaSec, null);
});

test("progressLine leads with the job title", () => {
	const line = progressLine("neon-to-supabase", 50, 100, 0, 10_000, "copied t (50)");
	assert.equal(line, "[neon-to-supabase] 50.0% | ETA 10s | 50/100 rows | 5.0 rows/s | copied t (50)");
});

test("toCsv quotes commas, quotes and newlines", () => {
	assert.equal(toCsv(["a", "b"], [["x,y", 'say "hi"'], [null, 1]]), 'a,b\n"x,y","say ""hi"""\n,1\n');
});

test("isNeonUrl recognises Neon hosts only", () => {
	assert.equal(isNeonUrl("postgresql://u:p@ep-x-pooler.c-3.us-east-1.aws.neon.tech/db"), true);
	assert.equal(isNeonUrl("postgresql://u:p@aws-0-eu-west-2.pooler.supabase.com:5432/postgres"), false);
	assert.equal(isNeonUrl("not a url"), false);
});

// Pure helpers for scripts/db-migrate-neon-to-supabase.mjs. No I/O here, so
// every decision the migration makes (copy order, schema drift, checksum SQL,
// progress math, the report CSV) is unit-tested in migrate.test.mjs.

/** Double-quote a Postgres identifier. */
export function quoteIdent(name) {
	return `"${String(name).replace(/"/g, '""')}"`;
}

/**
 * Order tables so every table comes after the tables its foreign keys point at.
 * Self-references are ignored (a row can point at another row in the same
 * table; inserting in PK order is not required for that because all rows land
 * in one statement batch per table and no table here self-references today).
 * Ties break alphabetically so the order is stable run to run.
 *
 * @param {string[]} tables
 * @param {{ table: string, references: string }[]} foreignKeys
 * @returns {string[]}
 */
export function topoSortTables(tables, foreignKeys) {
	const known = new Set(tables);
	const deps = new Map(tables.map((t) => [t, new Set()]));
	for (const { table, references } of foreignKeys) {
		if (table === references) continue;
		if (!known.has(table) || !known.has(references)) continue;
		deps.get(table).add(references);
	}

	const order = [];
	const done = new Set();
	while (order.length < tables.length) {
		const ready = tables
			.filter((t) => !done.has(t) && [...deps.get(t)].every((d) => done.has(d)))
			.sort();
		if (ready.length === 0) {
			const stuck = tables.filter((t) => !done.has(t)).sort();
			throw new Error(`Foreign-key cycle between: ${stuck.join(", ")}`);
		}
		for (const t of ready) {
			order.push(t);
			done.add(t);
		}
	}
	return order;
}

/** Offsets for paging `total` rows `size` at a time: 0, size, 2*size, ... */
export function batchOffsets(total, size) {
	if (!Number.isInteger(size) || size <= 0) throw new Error("batch size must be a positive integer");
	const out = [];
	for (let offset = 0; offset < total; offset += size) out.push(offset);
	return out;
}

/**
 * SQL computing a table's row count and an md5 over every row's canonical text
 * form, ordered by primary key. Run on both databases with the same session
 * settings (TimeZone UTC) and the two results are equal iff the data is equal.
 * The hash is computed server-side, so it does not depend on how the Node
 * driver parses timestamps, bigints or json.
 *
 * Columns are hashed by NAME in sorted order, not as `t::text`: a column added
 * later with ALTER TABLE sits at the end of the physical row on the old
 * database but mid-row on a freshly created one, so `t::text` would differ even
 * when every value is identical.
 */
export function checksumSql(table, pkColumns, columns) {
	if (!pkColumns.length) throw new Error(`Table ${table} has no primary key; cannot order rows for a checksum`);
	if (!columns?.length) throw new Error(`Table ${table}: no columns given for the checksum`);
	const t = quoteIdent(table);
	const order = pkColumns.map((c) => `t.${quoteIdent(c)}`).join(", ");
	const row = [...columns]
		.sort()
		.map((c) => `t.${quoteIdent(c)}`)
		.join(", ");
	return `select count(*)::int as n, md5(coalesce(string_agg(row(${row})::text, E'\\n' order by ${order}), '')) as md5 from ${t} t`;
}

/**
 * SQL reading one page of a table as a single JSON array string. Paired with
 * `insertFromJsonSql`, rows travel as Postgres's own JSON text and never pass
 * through JS number/Date parsing: microsecond timestamps and bigints survive
 * exactly.
 */
export function selectPageAsJsonSql(table, pkColumns, limit, offset) {
	const t = quoteIdent(table);
	const order = pkColumns.map((c) => quoteIdent(c)).join(", ");
	return `select coalesce(json_agg(p)::text, '[]') as rows from (select * from ${t} order by ${order} limit ${Number(limit)} offset ${Number(offset)}) p`;
}

/**
 * SQL inserting a JSON array (param $1) into `table`, column by column. The
 * param is typed `text` then cast: typed as `json`, postgres.js would
 * JSON-encode the already-JSON string a second time into a scalar.
 */
export function insertFromJsonSql(table, columns) {
	const t = quoteIdent(table);
	const cols = columns.map(quoteIdent).join(", ");
	return `insert into ${t} (${cols}) select ${cols} from json_populate_recordset(null::${t}, $1::text::json)`;
}

/**
 * Schema objects present on one side and not (or differently) on the other.
 * `allowed` lists the keys of differences that are expected, e.g. the legacy
 * afternoon-duty constraint Neon still carries and schema.sql no longer makes.
 *
 * Each side: { columns, constraints, indexes }, rows shaped
 *   columns:     { table, column, type, nullable, default }
 *   constraints: { table, name, def }
 *   indexes:     { table, name, def }
 *
 * @returns {{ key: string, detail: string, allowed: boolean }[]}
 */
export function diffSchemas(source, target, allowed = []) {
	const allow = new Set(allowed);
	const out = [];

	const compare = (kind, srcRows, dstRows, keyOf, valueOf) => {
		const src = new Map(srcRows.map((r) => [keyOf(r), valueOf(r)]));
		const dst = new Map(dstRows.map((r) => [keyOf(r), valueOf(r)]));
		for (const [k, v] of src) {
			const key = `${kind}:${k}`;
			if (!dst.has(k)) out.push({ key, detail: `only in source: ${v}`, allowed: allow.has(key) });
			else if (dst.get(k) !== v)
				out.push({ key, detail: `source ${v} != target ${dst.get(k)}`, allowed: allow.has(key) });
		}
		for (const [k, v] of dst) {
			const key = `${kind}:${k}`;
			if (!src.has(k)) out.push({ key, detail: `only in target: ${v}`, allowed: allow.has(key) });
		}
	};

	compare(
		"column",
		source.columns,
		target.columns,
		(r) => `${r.table}.${r.column}`,
		(r) => `${r.type} ${r.nullable ? "null" : "not null"} default ${r.default ?? "none"}`,
	);
	compare("constraint", source.constraints, target.constraints, (r) => `${r.table}.${r.name}`, (r) => r.def);
	compare("index", source.indexes, target.indexes, (r) => `${r.table}.${r.name}`, (r) => normalizeIndexDef(r.def));

	return out.sort((a, b) => a.key.localeCompare(b.key));
}

/** pg_get_indexdef qualifies with the schema; strip it so defs compare across databases. */
export function normalizeIndexDef(def) {
	return String(def).replace(/\bON (ONLY )?public\./g, "ON $1");
}

/**
 * Percent, rate and ETA for a progress line. Deterministic so the progress log
 * never relies on eyeballed numbers.
 */
export function progress(done, total, startedAtMs, nowMs) {
	const elapsedSec = Math.max((nowMs - startedAtMs) / 1000, 0.001);
	const pct = total === 0 ? 100 : Math.min(100, (done / total) * 100);
	const rate = done / elapsedSec;
	const remaining = Math.max(total - done, 0);
	const etaSec = remaining === 0 ? 0 : rate > 0 ? remaining / rate : null;
	return { pct, rate, etaSec };
}

/** Format a progress line: title first so concurrent jobs stay distinguishable. */
export function progressLine(title, done, total, startedAtMs, nowMs, extra = "") {
	const { pct, rate, etaSec } = progress(done, total, startedAtMs, nowMs);
	const eta = etaSec === null ? "unknown" : `${Math.ceil(etaSec)}s`;
	return `[${title}] ${pct.toFixed(1)}% | ETA ${eta} | ${done}/${total} rows | ${rate.toFixed(1)} rows/s${extra ? ` | ${extra}` : ""}`;
}

/** RFC 4180 CSV. */
export function toCsv(header, rows) {
	const cell = (v) => {
		const s = v === null || v === undefined ? "" : String(v);
		return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
	};
	return [header, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n";
}

/** True when a connection URL points at Neon. Used to refuse Neon as the target. */
export function isNeonUrl(url) {
	try {
		return new URL(url).hostname.endsWith(".neon.tech");
	} catch {
		return false;
	}
}

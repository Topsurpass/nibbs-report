import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Guard against the postgres.js jsonb double-encoding trap.
 *
 * `${JSON.stringify(x)}::jsonb` looks right, but postgres.js sees the param is
 * jsonb and JSON-encodes the (already JSON) string a second time, so Postgres
 * stores a jsonb STRING, not an object. The Neon driver did not do this, so the
 * pattern was safe before the move to Supabase/postgres.js and silently broke
 * after it (caught by `npm run eval:db-migration`). The safe form types the
 * param as text first: `${JSON.stringify(x)}::text::jsonb`.
 */

const SRC = join(import.meta.dirname, "..", "..");

function walk(dir: string): string[] {
	const out: string[] = [];
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) out.push(...walk(p));
		else if (/\.tsx?$/.test(name) && !name.endsWith(".test.ts")) out.push(p);
	}
	return out;
}

/** `${...}::json` or `${...}::jsonb` with no `::text` in between. */
export const BARE_JSON_PARAM = /\$\{[^}]*\}::jsonb?\b/;

test("the guard regex matches the trap and not the safe form", () => {
	assert.match("data = ${JSON.stringify(report)}::jsonb,", BARE_JSON_PARAM);
	assert.match("${payload}::json)", BARE_JSON_PARAM);
	assert.doesNotMatch("data = ${JSON.stringify(report)}::text::jsonb,", BARE_JSON_PARAM);
	assert.doesNotMatch("jsonb_typeof(data) as kind", BARE_JSON_PARAM);
});

test("no source file binds a JSON param straight to ::json/::jsonb", () => {
	const offenders: string[] = [];
	for (const file of walk(SRC)) {
		readFileSync(file, "utf8")
			.split("\n")
			.forEach((line, i) => {
				if (BARE_JSON_PARAM.test(line)) offenders.push(`${file.slice(SRC.length + 1)}:${i + 1}: ${line.trim()}`);
			});
	}
	assert.deepEqual(offenders, [], "use ${JSON.stringify(x)}::text::jsonb instead");
});

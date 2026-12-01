import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { CONNECTION_OPTIONS, getSql, isDbConfigured, requireSql, resetSqlForTests } from "./client.ts";

const saved = process.env.DATABASE_URL;

afterEach(() => {
	resetSqlForTests();
	if (saved === undefined) delete process.env.DATABASE_URL;
	else process.env.DATABASE_URL = saved;
});

test("getSql returns null and requireSql throws when DATABASE_URL is unset", () => {
	delete process.env.DATABASE_URL;
	assert.equal(isDbConfigured(), false);
	assert.equal(getSql(), null);
	assert.throws(() => requireSql(), /DATABASE_URL is not configured/);
});

test("a blank DATABASE_URL counts as unset", () => {
	process.env.DATABASE_URL = "   ";
	assert.equal(isDbConfigured(), false);
	assert.equal(getSql(), null);
});

test("getSql builds one memoized client without connecting", async () => {
	// postgres.js connects lazily, so constructing against an unroutable host is safe.
	process.env.DATABASE_URL = "postgresql://u:p@127.0.0.1:1/postgres";
	const a = getSql();
	const b = getSql();
	assert.ok(a);
	assert.equal(a, b);
	assert.equal(typeof a.begin, "function");
	assert.equal(typeof a.unsafe, "function");
	await a.end({ timeout: 0 });
});

test("prepared statements are off: Supabase's transaction pooler cannot keep them", () => {
	assert.equal(CONNECTION_OPTIONS.prepare, false);
	assert.equal(CONNECTION_OPTIONS.ssl, "require");
	assert.ok(CONNECTION_OPTIONS.max >= 1 && CONNECTION_OPTIONS.max <= 10);
});

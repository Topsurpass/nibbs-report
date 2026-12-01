import { test } from "node:test";
import assert from "node:assert/strict";
import { CONNECTION_OPTIONS, hostOf, parseEnv } from "./db.mjs";

test("parseEnv: a duplicated key resolves to the LAST line, same as Next's dotenv", () => {
	// The original bug: .env.local had DATABASE_URL twice (Neon, then Supabase).
	// Next took the last, db-push took the first, so they hit different databases.
	const env = parseEnv('DATABASE_URL="postgresql://neon/x"\nDATABASE_URL="postgresql://supabase/y"\n');
	assert.equal(env.DATABASE_URL, "postgresql://supabase/y");
});

test("parseEnv strips matching quotes, keeps inner ones, ignores comments", () => {
	const env = parseEnv(`# comment\nA="x"\nB='y'\nC=plain\nD="has 'inner'"\n  E = spaced  \n`);
	assert.deepEqual(env, { A: "x", B: "y", C: "plain", D: "has 'inner'", E: "spaced" });
});

test("a password containing @ must be percent-encoded to parse to the right host", () => {
	// Raw '@' in the password makes the URL parser pick the wrong host.
	const raw = "postgresql://postgres.ref:pa@ss@aws-0-eu-west-2.pooler.supabase.com:6543/postgres";
	const encoded = `postgresql://postgres.ref:${encodeURIComponent("pa@ss")}@aws-0-eu-west-2.pooler.supabase.com:6543/postgres`;
	assert.equal(hostOf(encoded), "aws-0-eu-west-2.pooler.supabase.com:6543");
	assert.equal(decodeURIComponent(new URL(encoded).password), "pa@ss");
	assert.notEqual(new URL(raw).password, "pa@ss");
});

test("hostOf never leaks credentials", () => {
	assert.equal(hostOf("postgresql://user:secret@db.example.com:5432/postgres"), "db.example.com:5432");
	assert.equal(hostOf("garbage"), "(unparseable url)");
});

test("scripts disable prepared statements (Supabase transaction pooler)", () => {
	assert.equal(CONNECTION_OPTIONS.prepare, false);
	assert.equal(CONNECTION_OPTIONS.ssl, "require");
});

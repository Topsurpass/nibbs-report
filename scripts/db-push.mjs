// Applies src/services/db/schema.sql to the database.
//
//   npm run db:push
//
// Targets DATABASE_URL_UNPOOLED (Supabase session pooler, port 5432) when set,
// else DATABASE_URL. DDL belongs on a session connection; the transaction
// pooler (6543) is for the app's short queries. Reads the process env first
// (Vercel/CI), then .env.local. No local `psql` needed.
//
// The whole file runs as ONE simple-protocol request, which Postgres executes
// as a single implicit transaction: either every statement applies or none do.
// The schema is idempotent, so this is safe to run repeatedly.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { connect, hostOf, loadEnvLocal, projectRoot, requireEnv } from "./lib/db.mjs";

loadEnvLocal();
const url = requireEnv("DATABASE_URL_UNPOOLED", "DATABASE_URL");

const schemaPath = fileURLToPath(new URL("src/services/db/schema.sql", projectRoot));
const schema = readFileSync(schemaPath, "utf8");

const sql = connect(url);
console.log(`Applying schema.sql to ${hostOf(url)} ...`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let exitCode = 0;
try {
	for (let attempt = 1; ; attempt++) {
		try {
			await sql.unsafe(schema).simple();
			break;
		} catch (err) {
			// Only retry connection-level failures; a SQL error will not fix itself.
			const transient = /ECONNRESET|ETIMEDOUT|CONNECTION_CLOSED|CONNECT_TIMEOUT|ENOTFOUND|EAI_AGAIN/.test(
				`${err?.code ?? ""} ${err?.message ?? ""}`,
			);
			if (!transient || attempt === 5) throw err;
			const wait = Math.min(500 * 2 ** (attempt - 1), 8000);
			console.warn(`  … retry ${attempt}/4 after "${err.message}" (waiting ${wait}ms)`);
			await sleep(wait);
		}
	}
	const [{ n }] = await sql`
		select count(*)::int as n from information_schema.tables
		where table_schema = 'public' and table_name like 'nibbs\\_%'`;
	console.log(`✓ Schema applied. ${n} nibbs_ tables present.`);
} catch (err) {
	console.error("\nFailed to apply schema:", err instanceof Error ? err.message : err);
	exitCode = 1;
} finally {
	await sql.end();
}
process.exit(exitCode);

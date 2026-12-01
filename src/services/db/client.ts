import postgres from "postgres";

/**
 * Postgres connection for the NIBBS app (Supabase).
 *
 * postgres.js gives the same tagged-template API the repositories were written
 * against: `sql\`select ... ${value}\`` returns an array of rows, and
 * `${sql.unsafe(fragment)}` splices a trusted SQL fragment. Atomic multi-
 * statement work uses `sql.begin(async (tx) => { ... })`; queries must be
 * issued on `tx` inside the callback to be part of the transaction.
 *
 * `DATABASE_URL` should be Supabase's transaction pooler (port 6543). That
 * pooler hands each statement to whichever backend is free, so named prepared
 * statements cannot survive between calls: `prepare: false` is required.
 *
 * The client is created lazily and memoized on globalThis so Next's dev-mode
 * module reloads reuse one pool instead of leaking a new one per reload.
 *
 * When `DATABASE_URL` is absent (CI, unit tests, a dev box without a DB) this
 * returns `null` so callers can surface a clear error instead of the driver
 * throwing on construction.
 */

export type Sql = postgres.Sql;

/** Options shared by every connection. Exported for the gate test. */
export const CONNECTION_OPTIONS = {
	prepare: false,
	ssl: "require",
	max: 5,
	idle_timeout: 20,
	connect_timeout: 10,
	onnotice: () => {},
} as const satisfies postgres.Options<Record<string, postgres.PostgresType>>;

const globalForDb = globalThis as typeof globalThis & {
	__nibbsSql?: Sql | null;
};

export function getSql(): Sql | null {
	if (globalForDb.__nibbsSql !== undefined) return globalForDb.__nibbsSql;

	const url = process.env.DATABASE_URL?.trim();
	if (!url) {
		console.warn(
			"[db] DATABASE_URL not set — database features disabled. Add it to .env.local (see src/services/db/schema.sql).",
		);
		globalForDb.__nibbsSql = null;
		return null;
	}

	globalForDb.__nibbsSql = postgres(url, CONNECTION_OPTIONS);
	return globalForDb.__nibbsSql;
}

/** Like getSql() but throws when unconfigured — for paths that require a DB. */
export function requireSql(): Sql {
	const sql = getSql();
	if (!sql) {
		throw new Error("DATABASE_URL is not configured");
	}
	return sql;
}

/** True when a database is configured. */
export function isDbConfigured(): boolean {
	return Boolean(process.env.DATABASE_URL?.trim());
}

/** Forget the memoized client (tests only). Does not close connections. */
export function resetSqlForTests(): void {
	delete globalForDb.__nibbsSql;
}

// Shared plumbing for the scripts in scripts/: .env.local loading and a
// postgres.js connection configured the same way as the app
// (src/services/db/client.ts). Scripts used to each carry their own copy of the
// env loader and a database driver; both live here now.

import { readFileSync } from "node:fs";
import postgres from "postgres";

const root = new URL("../..", import.meta.url);

/**
 * Parse dotenv-style text into a map. Later duplicates win, the same rule
 * Next.js's dotenv uses, so a script and the app never disagree on which line
 * of a duplicated key is live.
 */
export function parseEnv(text) {
	const out = {};
	for (const line of text.split("\n")) {
		const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
		if (!m) continue;
		let value = m[2];
		if (
			value.length >= 2 &&
			((value.startsWith('"') && value.endsWith('"')) ||
				(value.startsWith("'") && value.endsWith("'")))
		) {
			value = value.slice(1, -1);
		}
		out[m[1]] = value;
	}
	return out;
}

/** Fill process.env from .env.local without overriding anything already exported. */
export function loadEnvLocal() {
	let text;
	try {
		text = readFileSync(new URL(".env.local", root), "utf8");
	} catch {
		return; // No .env.local: rely on the ambient environment (Vercel/CI).
	}
	for (const [key, value] of Object.entries(parseEnv(text))) {
		if (!(key in process.env)) process.env[key] = value;
	}
}

/** First non-empty env var among `names`, or exit with a clear message. */
export function requireEnv(...names) {
	for (const name of names) {
		const value = process.env[name]?.trim();
		if (value) return value;
	}
	console.error(`${names.join(" or ")} is not set. Add it to .env.local or export it, then re-run.`);
	process.exit(1);
}

/**
 * The connection options every caller shares. `prepare: false` is required by
 * Supabase's transaction pooler (port 6543), which cannot keep named prepared
 * statements across pooled backends. Harmless on a session/direct connection.
 */
export const CONNECTION_OPTIONS = Object.freeze({
	prepare: false,
	ssl: "require",
	connect_timeout: 15,
	idle_timeout: 20,
	onnotice: () => {},
});

/** Open a postgres.js client. Call `await sql.end()` when done. */
export function connect(url, options = {}) {
	return postgres(url, { ...CONNECTION_OPTIONS, max: 1, ...options });
}

/** Host part of a connection URL, for logs. Never returns credentials. */
export function hostOf(url) {
	try {
		return new URL(url).host;
	} catch {
		return "(unparseable url)";
	}
}

export const projectRoot = root;

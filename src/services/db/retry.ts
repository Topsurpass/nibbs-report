/**
 * Retry helper for database calls.
 *
 * A pooled connection can drop between calls (pooler restart, idle cut,
 * serverless instance thaw) and the first connect from a cold instance is
 * slow, so a single query occasionally fails with ECONNRESET / ETIMEDOUT /
 * CONNECTION_CLOSED. Retrying with backoff lets these transient blips heal.
 * Pass a function that builds the query: postgres.js queries are lazy, so each
 * attempt issues a fresh one.
 */

interface RetryOptions {
	/** Total attempts including the first. */
	attempts?: number;
	/** Base backoff in ms; doubles each retry, capped at `maxDelayMs`. */
	baseDelayMs?: number;
	maxDelayMs?: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function withRetry<T>(
	fn: () => Promise<T>,
	options: RetryOptions = {},
): Promise<T> {
	const { attempts = 5, baseDelayMs = 300, maxDelayMs = 2400 } = options;

	let lastError: unknown;
	for (let attempt = 1; attempt <= attempts; attempt++) {
		try {
			return await fn();
		} catch (err) {
			lastError = err;
			if (attempt === attempts) break;
			const delay = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
			console.warn(
				`[db] call failed (attempt ${attempt}/${attempts}), retrying in ${delay}ms:`,
				err instanceof Error ? err.message : err,
			);
			await sleep(delay);
		}
	}
	throw lastError;
}

import { requireSql } from "@/services/db/client";
import { withRetry } from "@/services/db/retry";
import type { NightDate } from "@/lib/attendance/nightWindow";
import type { UserActivity } from "@/lib/analytics/dutyAnalytics";

/**
 * Sign-in activity per user, read from `nibbs_sessions`.
 *
 * A session row is created at every sign-in, but rows are deleted on logout and
 * on password change, so this is "sign-ins still on file", not a full history.
 * The analytics page says so next to every number built from it.
 */
export async function listUserActivity(from: NightDate, to: NightDate): Promise<UserActivity[]> {
	const sql = requireSql();
	const [latest, weekly] = (await withRetry(() =>
		Promise.all([
			sql`
				select user_id::text as user_id,
				       max(created_at) as last_sign_in,
				       (count(*) filter (where expires_at > now()))::int as active
				from nibbs_sessions
				group by user_id
			`,
			// date_trunc('week') is Monday-based, matching the register's weeks.
			sql`
				select user_id::text as user_id,
				       to_char(date_trunc('week', created_at at time zone 'Africa/Lagos'), 'YYYY-MM-DD') as monday,
				       count(*)::int as n
				from nibbs_sessions
				where (created_at at time zone 'Africa/Lagos')::date between ${from} and ${to}
				group by 1, 2
			`,
		]),
	)) as unknown as [
		{ user_id: string; last_sign_in: Date | string | null; active: number }[],
		{ user_id: string; monday: string; n: number }[],
	];

	const byUser = new Map<string, UserActivity>();
	for (const r of latest) {
		byUser.set(r.user_id, {
			userId: r.user_id,
			lastSignInAt: r.last_sign_in ? new Date(r.last_sign_in).toISOString() : null,
			activeSessions: r.active,
			signInsByWeek: {},
		});
	}
	for (const r of weekly) {
		const a = byUser.get(r.user_id) ?? { userId: r.user_id, lastSignInAt: null, activeSessions: 0, signInsByWeek: {} };
		a.signInsByWeek[r.monday] = r.n;
		byUser.set(r.user_id, a);
	}
	return [...byUser.values()];
}

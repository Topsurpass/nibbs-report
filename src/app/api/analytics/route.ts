import { buildDutyAnalytics } from "@/lib/analytics/dutyAnalytics";
import { listUserActivity } from "@/services/analytics/repository";
import { listAttendanceBetween } from "@/services/attendance/repository";
import { parseRange } from "@/services/attendance/service";
import { requireAdmin } from "@/services/auth/guards";
import { listUsers } from "@/services/auth/users-repository";

export const runtime = "nodejs";

/**
 * Admin analytics for `?from=&to=` (inclusive, at most 366 days). Admins only:
 * analysts get 403. Every number on /analytics comes from `buildDutyAnalytics`.
 */
export async function GET(request: Request) {
	const auth = await requireAdmin();
	if ("response" in auth) return auth.response;

	const url = new URL(request.url);
	const range = parseRange(url.searchParams);
	if (!range.ok) return Response.json({ ok: false, error: range.error }, { status: 400 });

	try {
		const [users, entries, activity] = await Promise.all([
			listUsers(),
			listAttendanceBetween({ from: range.from, to: range.to }),
			listUserActivity(range.from, range.to),
		]);
		const analytics = buildDutyAnalytics({
			from: range.from,
			to: range.to,
			now: new Date().toISOString(),
			people: users.map((u) => ({
				id: u.id,
				firstName: u.firstName,
				lastName: u.lastName,
				email: u.email,
				role: u.role,
				isActive: u.isActive,
				mustChangePassword: u.mustChangePassword,
				createdAt: u.createdAt,
			})),
			entries,
			activity,
		});
		return Response.json({ ok: true, analytics });
	} catch (err) {
		console.error("[analytics] build failed", err);
		return Response.json({ ok: false, error: "Couldn't load the analytics right now." }, { status: 503 });
	}
}

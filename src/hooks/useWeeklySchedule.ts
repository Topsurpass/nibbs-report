"use client";

import { useEffect, useState } from "react";
import type { WeekSummary } from "@/lib/attendance/weeklySchedule";

interface Loaded {
	key: string;
	data: WeekSummary | null;
	error: string | null;
}

/**
 * The weekly schedule for the week holding `week`, from `/api/attendance/week`.
 *
 * Same keyed pattern as `useDutyTotals`: the result is stored with the request it
 * answers and `loading` is derived from the two disagreeing, so a stale week can
 * never be shown under a new week's dates. Pass `null` to skip the request.
 */
export function useWeeklySchedule(
	week: string | null,
	scope: "me" | "all",
	refreshKey = 0,
): { data: WeekSummary | null; loading: boolean; error: string | null } {
	const key = week ? `${week}|${scope}|${refreshKey}` : "";
	const [loaded, setLoaded] = useState<Loaded>({ key: "", data: null, error: null });
	const loading = key !== "" && loaded.key !== key;

	useEffect(() => {
		if (!week || !loading) return;
		let cancelled = false;
		const controller = new AbortController();
		const qs = new URLSearchParams({ week, scope });

		fetch(`/api/attendance/week?${qs}`, { signal: controller.signal })
			.then((res) => res.json())
			.then((body: { ok: boolean; error?: string } & Partial<WeekSummary>) => {
				if (cancelled) return;
				if (!body.ok || !body.rows || !body.days || !body.totals || !body.monday) {
					setLoaded({ key, data: null, error: body.error ?? "Couldn't load the weekly schedule." });
					return;
				}
				setLoaded({ key, data: body as WeekSummary, error: null });
			})
			.catch((err: unknown) => {
				if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
				setLoaded({ key, data: null, error: "Couldn't reach the server. Check your connection." });
			});

		return () => {
			cancelled = true;
			controller.abort();
		};
		// `key` encodes week + scope + refreshKey.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key, loading]);

	const current = loaded.key === key;
	return { data: current ? loaded.data : null, loading, error: current ? loaded.error : null };
}

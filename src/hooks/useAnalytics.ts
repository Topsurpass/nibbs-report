"use client";

import { useEffect, useState } from "react";
import type { DutyAnalytics } from "@/lib/analytics/dutyAnalytics";

interface Loaded {
	key: string;
	data: DutyAnalytics | null;
	error: string | null;
}

/**
 * Admin analytics for a range, from `/api/analytics`. Same keyed pattern as
 * `useDutyTotals`: the result is stored with the request it answers, so a stale
 * range is never shown under new dates. Pass `null` for an invalid range.
 */
export function useAnalytics(range: { from: string; to: string } | null): {
	data: DutyAnalytics | null;
	loading: boolean;
	error: string | null;
} {
	const key = range ? `${range.from}|${range.to}` : "";
	const [loaded, setLoaded] = useState<Loaded>({ key: "", data: null, error: null });
	const loading = key !== "" && loaded.key !== key;

	useEffect(() => {
		if (!range || !loading) return;
		let cancelled = false;
		const controller = new AbortController();
		fetch(`/api/analytics?${new URLSearchParams({ from: range.from, to: range.to })}`, { signal: controller.signal })
			.then((res) => res.json())
			.then((body: { ok: boolean; error?: string; analytics?: DutyAnalytics }) => {
				if (cancelled) return;
				if (!body.ok || !body.analytics) {
					setLoaded({ key, data: null, error: body.error ?? "Couldn't load the analytics." });
					return;
				}
				setLoaded({ key, data: body.analytics, error: null });
			})
			.catch((err: unknown) => {
				if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
				setLoaded({ key, data: null, error: "Couldn't reach the server. Check your connection." });
			});
		return () => {
			cancelled = true;
			controller.abort();
		};
		// `key` encodes the range; `range` is a fresh object each render.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key, loading]);

	const current = loaded.key === key;
	return { data: current ? loaded.data : null, loading, error: current ? loaded.error : null };
}

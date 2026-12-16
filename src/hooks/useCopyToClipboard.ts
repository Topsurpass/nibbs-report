"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface CopyPayload {
	html: string;
	tsv: string;
}

/**
 * Copy a table to the clipboard as rich HTML (pastes as a grid into email and
 * Excel) with a plain TSV fallback. `copiedKey` names what was last copied for
 * 1.8s so the right button can say "Copied". A clipboard the browser refuses is
 * reported through `error`, never shown as a success.
 */
export function useCopyToClipboard() {
	const [copiedKey, setCopiedKey] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => () => {
		if (timer.current) clearTimeout(timer.current);
	}, []);

	const copy = useCallback(async (payload: CopyPayload, key: string) => {
		setError(null);
		try {
			if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
				await navigator.clipboard.write([
					new ClipboardItem({
						"text/html": new Blob([payload.html], { type: "text/html" }),
						"text/plain": new Blob([payload.tsv], { type: "text/plain" }),
					}),
				]);
			} else {
				await navigator.clipboard.writeText(payload.tsv);
			}
		} catch {
			try {
				await navigator.clipboard.writeText(payload.tsv);
			} catch {
				setCopiedKey(null);
				setError("The browser blocked the clipboard. Allow clipboard access, or use the Excel download.");
				return;
			}
		}
		setCopiedKey(key);
		if (timer.current) clearTimeout(timer.current);
		timer.current = setTimeout(() => setCopiedKey(null), 1800);
	}, []);

	return { copy, copiedKey, error };
}

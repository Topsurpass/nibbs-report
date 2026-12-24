import type { ChartConfig } from "@/components/ui/chart";
import { SHIFTS, type Shift } from "@/lib/attendance/shifts";

/** Shift colours: the same design tokens as the register's shift chips. */
export const SHIFT_COLOR: Record<Shift, string> = {
	morning: "var(--warning)",
	afternoon: "var(--brand-teal)",
	night: "var(--brand-violet)",
};

export const SHIFT_LABEL: Record<Shift, string> = {
	morning: "Weekend morning",
	afternoon: "Afternoon",
	night: "Night",
};

export const SHIFT_CHART: ChartConfig = Object.fromEntries(
	SHIFTS.map((s) => [s, { label: SHIFT_LABEL[s], color: SHIFT_COLOR[s] }]),
) satisfies ChartConfig;

/** 725 -> 12.1 (hours, one decimal), for chart values. */
export function toHours(minutes: number): number {
	return Math.round((minutes / 60) * 10) / 10;
}

/** 725 -> "12h 05m"; null -> "—". */
export function hm(minutes: number | null | undefined): string {
	if (minutes === null || minutes === undefined) return "—";
	const sign = minutes < 0 ? "-" : "";
	const m = Math.abs(minutes);
	return `${sign}${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** Whole hours short ("8h"), otherwise "7h 30m". For scheduled lengths. */
export function hShort(minutes: number): string {
	return minutes % 60 === 0 ? `${minutes / 60}h` : hm(minutes);
}

/** 0.873 -> "87%"; null -> "—". */
export function pct(value: number | null | undefined): string {
	return value === null || value === undefined ? "—" : `${Math.round(value * 100)}%`;
}

/** Minutes after opening as a short label: "+12m", "-3m", "+1h 05m". */
export function delayLabel(minutes: number | null): string {
	if (minutes === null) return "—";
	const sign = minutes < 0 ? "-" : "+";
	const m = Math.abs(minutes);
	return m < 60 ? `${sign}${m}m` : `${sign}${hm(m)}`;
}

const LAGOS = new Intl.DateTimeFormat("en-GB", {
	timeZone: "Africa/Lagos",
	day: "numeric",
	month: "short",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});

/** ISO -> "21 Dec 2026, 20:05" in Lagos; null -> "—". */
export function lagosStamp(iso: string | null): string {
	return iso ? LAGOS.format(new Date(iso)) : "—";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-21" -> "Mon 21 Dec 2026". */
export function dayLabel(date: string): string {
	const [y, m, d] = date.split("-").map(Number);
	const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
	return `${wd} ${d} ${MONTHS[m - 1]} ${y}`;
}

"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Download, Image as ImageIcon } from "lucide-react";
import { addDays, currentMonth, monthBounds, toLagos, type MonthKey } from "@/lib/attendance/nightWindow";
import { SHIFTS } from "@/lib/attendance/shifts";
import { buildWeeklyImage, formatWeek, idleLine, WEEK_LEGEND, weekStart } from "@/lib/attendance/weeklySchedule";
import { weekQuerySchema } from "@/lib/validators/attendance";
import { useWeeklySchedule } from "@/hooks/useWeeklySchedule";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import WeeklyScheduleTable, { ShiftChip } from "./WeeklyScheduleTable";
import { downloadSummaryJpeg } from "./paintSummary";

/**
 * "Weekly" tab: one Monday-to-Sunday week at a time. Who worked, which shift on
 * which day, and their weekend mornings, afternoons, nights and total, with an
 * Excel and a JPEG of exactly the week on screen.
 */

interface Props {
	/** The month on screen: opens on its first week unless it is this month. */
	month: MonthKey;
	scope: "me" | "all";
	/** Bumped by the register after any edit, so the week re-reads. */
	refreshKey: number;
}

function initialWeek(month: MonthKey, today: string): string {
	return month === currentMonth(new Date()) ? weekStart(today) : weekStart(monthBounds(month).first);
}

export default function WeeklySchedulePanel({ month, scope, refreshKey }: Props) {
	const today = toLagos(new Date()).date;
	const thisWeek = weekStart(today);
	const [monday, setMonday] = useState(() => initialWeek(month, today));
	const [jump, setJump] = useState("");
	const [jumpError, setJumpError] = useState<string | null>(null);
	const [imageError, setImageError] = useState<string | null>(null);
	const { data, loading, error } = useWeeklySchedule(monday, scope, refreshKey);

	/** Move to the week holding `next`. Arrows and "This week" clear the jump box so it never shows a stale date. */
	const go = (next: string, fromJump = false) => {
		setMonday(weekStart(next));
		setImageError(null);
		if (!fromJump) {
			setJump("");
			setJumpError(null);
		}
	};
	const onJump = (value: string) => {
		setJump(value);
		if (!value) return setJumpError(null);
		const parsed = weekQuerySchema.safeParse({ week: value });
		if (!parsed.success) return setJumpError(parsed.error.issues[0]?.message ?? "Pick a real date.");
		setJumpError(null);
		go(parsed.data.week, true);
	};

	const exportHref = `/api/attendance/week/export?${new URLSearchParams({ week: monday, scope })}`;
	const saveImage = async () => {
		if (!data) return;
		setImageError(null);
		try {
			await downloadSummaryJpeg(buildWeeklyImage({ week: monday, summary: data, scope, generatedAt: new Date() }));
		} catch (err) {
			setImageError(err instanceof Error ? err.message : "Couldn't build the image.");
		}
	};

	const idle = data ? idleLine(data.idle) : null;
	const duties = data ? `${data.totals.total} ${data.totals.total === 1 ? "duty" : "duties"}` : "";

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-end gap-3">
				<div className="space-y-1.5">
					<p className="text-xs font-medium text-muted-foreground">Week (Mon to Sun)</p>
					<div className="flex items-center gap-1.5">
						<Button type="button" variant="outline" size="icon-sm" aria-label="Previous week" onClick={() => go(addDays(monday, -7))}>
							<ChevronLeft className="size-4" />
						</Button>
						<p className="tnum min-w-56 text-center text-sm font-semibold text-foreground" aria-live="polite">
							{formatWeek(monday)}
						</p>
						<Button type="button" variant="outline" size="icon-sm" aria-label="Next week" onClick={() => go(addDays(monday, 7))}>
							<ChevronRight className="size-4" />
						</Button>
						<Button
							type="button"
							variant={monday === thisWeek ? "secondary" : "ghost"}
							size="sm"
							onClick={() => go(today)}
						>
							This week
						</Button>
					</div>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="week-jump">Go to the week of</Label>
					<Input
						id="week-jump"
						type="date"
						className="w-40"
						value={jump}
						aria-invalid={Boolean(jumpError)}
						onChange={(e) => onJump(e.target.value)}
					/>
				</div>
				<div className="ml-auto flex gap-2">
					<Button type="button" variant="outline" size="sm" onClick={saveImage} disabled={!data || loading}>
						<ImageIcon className="size-3.5" />
						Image
					</Button>
					<Button type="button" size="sm" render={<a href={exportHref} download />}>
						<Download className="size-3.5" />
						Download Excel
					</Button>
				</div>
			</div>

			{jumpError && (
				<p role="alert" className="text-sm text-destructive">
					{jumpError}
				</p>
			)}

			<p className="text-xs text-muted-foreground">
				{data
					? scope === "all"
						? `${duties} by ${data.totals.active} of ${data.totals.people} analysts this week.`
						: `${duties} this week.`
					: `${formatWeek(monday)}.`}{" "}
				Only analysts with a duty this week are listed.
			</p>

			{(error || imageError) && (
				<Alert variant="destructive" role="alert">
					<AlertDescription>{error ?? imageError}</AlertDescription>
				</Alert>
			)}

			{!error && <WeeklyScheduleTable data={data} loading={loading} today={today} />}

			{!error && (
				<div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs text-muted-foreground">
					<p className="flex flex-wrap items-center gap-3" aria-label={WEEK_LEGEND}>
						{SHIFTS.map((s) => (
							<span key={s} className="inline-flex items-center gap-1.5">
								<ShiftChip shift={s} />
								{s === "morning" ? "Weekend morning" : s === "afternoon" ? "Afternoon" : "Night"}
							</span>
						))}
					</p>
					{idle && scope === "all" && <p className="text-muted-foreground">{idle}</p>}
				</div>
			)}
		</div>
	);
}

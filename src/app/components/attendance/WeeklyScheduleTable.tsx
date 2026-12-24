"use client";

import { dutyColumnLabel } from "@/lib/attendance/dutyTotals";
import { SHIFT_META, SHIFTS, type Shift } from "@/lib/attendance/shifts";
import { personName } from "@/lib/attendance/summary";
import { dayHeading, SHIFT_TAG, type WeekSummary } from "@/lib/attendance/weeklySchedule";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/**
 * One week, Monday to Sunday: who worked, which shift on which day, and their
 * counts. Reads the same `summarizeWeek` model the Excel and image paint.
 */

/** Per-shift chip colours, from design tokens only. */
export const SHIFT_CHIP: Record<Shift, string> = {
	morning: "bg-warning/15 text-warning ring-warning/30",
	afternoon: "bg-brand-teal/15 text-brand-teal ring-brand-teal/30",
	night: "bg-brand-violet/15 text-brand-violet ring-brand-violet/30",
};

export function ShiftChip({ shift }: { shift: Shift }) {
	return (
		<span
			title={SHIFT_META[shift].label}
			aria-label={SHIFT_META[shift].label}
			className={cn(
				"inline-flex size-5 items-center justify-center rounded-md text-[10px] font-bold ring-1 ring-inset",
				SHIFT_CHIP[shift],
			)}
		>
			{SHIFT_TAG[shift]}
		</span>
	);
}

interface Props {
	data: WeekSummary | null;
	loading: boolean;
	/** Lagos date of today, to outline its column. */
	today: string;
}

const head = "text-[11px] uppercase tracking-wide";
const num = "tnum text-right";

function isWeekend(index: number): boolean {
	return index >= 5;
}

export default function WeeklyScheduleTable({ data, loading, today }: Props) {
	const days = data?.days ?? [];
	const cols = 1 + 7 + SHIFTS.length + 1;
	const dayCell = (i: number, d: string) =>
		cn("px-1.5 text-center", isWeekend(i) && "bg-muted/50", d === today && "bg-primary/10");

	return (
		<div className="overflow-x-auto rounded-lg border border-border" aria-busy={loading}>
			<Table className="min-w-[860px]">
				<TableHeader>
					<TableRow className="hover:bg-transparent">
						<TableHead className={head}>Analyst</TableHead>
						{loading || !data
							? Array.from({ length: 7 }, (_, i) => (
									<TableHead key={i} className={cn(head, "text-center", isWeekend(i) && "bg-muted/50")}>
										<Skeleton className="mx-auto h-3 w-10" />
									</TableHead>
								))
							: days.map((d, i) => (
									<TableHead
										key={d}
										className={cn(head, dayCell(i, d), d === today && "text-primary")}
										aria-label={d === today ? `${dayHeading(d, i)} (today)` : undefined}
									>
										{dayHeading(d, i)}
									</TableHead>
								))}
						{SHIFTS.map((s) => (
							<TableHead key={s} className={cn(head, "text-right")}>
								{dutyColumnLabel(s)}
							</TableHead>
						))}
						<TableHead className={cn(head, "text-right")}>Total</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{loading &&
						Array.from({ length: 4 }, (_, r) => (
							<TableRow key={r} className="hover:bg-transparent">
								{Array.from({ length: cols }, (_, c) => (
									<TableCell key={c}>
										<Skeleton className={cn("h-4", c === 0 ? "w-32" : c <= 7 ? "mx-auto w-5" : "ml-auto w-8")} />
									</TableCell>
								))}
							</TableRow>
						))}

					{!loading &&
						data?.rows.map((r) => (
							<TableRow key={r.person.id}>
								<TableCell className="font-medium text-foreground">{personName(r.person)}</TableCell>
								{days.map((d, i) => (
									<TableCell key={d} className={dayCell(i, d)}>
										{r.byDay[d].length > 0 ? (
											<span className="inline-flex gap-1">
												{r.byDay[d].map((s) => (
													<ShiftChip key={s} shift={s} />
												))}
											</span>
										) : (
											<span className="text-muted-foreground/50" aria-label="No duty">
												·
											</span>
										)}
									</TableCell>
								))}
								{SHIFTS.map((s) => (
									<TableCell key={s} className={cn(num, r.counts[s] > 0 ? "text-foreground" : "text-muted-foreground")}>
										{r.counts[s]}
									</TableCell>
								))}
								<TableCell className={cn(num, "font-semibold text-foreground")}>{r.total}</TableCell>
							</TableRow>
						))}

					{!loading && data && data.rows.length === 0 && (
						<TableRow className="hover:bg-transparent">
							<TableCell colSpan={cols} className="py-8 text-center text-muted-foreground">
								Nobody signed in for a duty this week.
							</TableCell>
						</TableRow>
					)}
				</TableBody>
				{!loading && data && data.rows.length > 0 && (
					<TableFooter className="bg-primary/5">
						<TableRow className="hover:bg-transparent">
							<TableCell className="font-bold text-foreground">TOTAL</TableCell>
							{days.map((d, i) => (
								<TableCell key={d} className={cn(dayCell(i, d), "tnum font-bold text-foreground")}>
									{data.perDay[i]}
								</TableCell>
							))}
							{SHIFTS.map((s) => (
								<TableCell key={s} className={cn(num, "font-bold text-foreground")}>
									{data.totals.counts[s]}
								</TableCell>
							))}
							<TableCell className={cn(num, "font-bold text-foreground")}>{data.totals.total}</TableCell>
						</TableRow>
					</TableFooter>
				)}
			</Table>
		</div>
	);
}

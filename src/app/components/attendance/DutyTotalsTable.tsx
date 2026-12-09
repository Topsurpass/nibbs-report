"use client";

import { formatDuration } from "@/lib/attendance/nightWindow";
import { dutyColumnLabel, type DutyRow, type DutyTotals } from "@/lib/attendance/dutyTotals";
import { SHIFTS } from "@/lib/attendance/shifts";
import { personName } from "@/lib/attendance/summary";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/**
 * Every shift counted per analyst, with a totals row. Reads the same
 * `summarizeDuties` rows the Excel download paints, so the two cannot disagree.
 * Zero-duty analysts stay listed: that is who has not done a duty yet.
 */

interface Props {
	rows: DutyRow[] | null;
	totals: DutyTotals | null;
	loading: boolean;
	/** Hide the email column on one person's own register. */
	showEmail: boolean;
}

const head = "text-[11px] uppercase tracking-wide";
const num = "tnum text-right";

export default function DutyTotalsTable({ rows, totals, loading, showEmail }: Props) {
	const cols = 1 + (showEmail ? 1 : 0) + SHIFTS.length + 3;

	return (
		<div className="overflow-x-auto" aria-busy={loading}>
			<Table className="min-w-[680px]">
				<TableHeader>
					<TableRow className="hover:bg-transparent">
						<TableHead className={head}>Analyst</TableHead>
						{showEmail && <TableHead className={head}>Email</TableHead>}
						{SHIFTS.map((s) => (
							<TableHead key={s} className={cn(head, "text-right")}>
								{dutyColumnLabel(s)}
							</TableHead>
						))}
						<TableHead className={cn(head, "text-right")}>Total duties</TableHead>
						<TableHead className={cn(head, "text-right")}>Still open</TableHead>
						<TableHead className={cn(head, "text-right")}>Total hours</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{loading &&
						Array.from({ length: 4 }, (_, i) => (
							<TableRow key={i} className="hover:bg-transparent">
								{Array.from({ length: cols }, (_, c) => (
									<TableCell key={c}>
										<Skeleton className={cn("h-4", c === 0 ? "w-32" : "ml-auto w-10")} />
									</TableCell>
								))}
							</TableRow>
						))}

					{!loading &&
						rows?.map((r) => (
							<TableRow key={r.person.id}>
								<TableCell className="font-medium text-foreground">{personName(r.person)}</TableCell>
								{showEmail && <TableCell className="text-muted-foreground">{r.person.email}</TableCell>}
								{SHIFTS.map((s) => (
									<TableCell
										key={s}
										className={cn(num, r.counts[s] > 0 ? "text-foreground" : "text-muted-foreground")}
									>
										{r.counts[s]}
									</TableCell>
								))}
								<TableCell className={cn(num, "font-semibold text-foreground")}>{r.total}</TableCell>
								<TableCell className={cn(num, r.open > 0 ? "text-warning" : "text-muted-foreground")}>
									{r.open}
								</TableCell>
								<TableCell className={cn(num, "text-foreground")}>{formatDuration(r.totalMinutes)}</TableCell>
							</TableRow>
						))}

					{!loading && rows?.length === 0 && (
						<TableRow className="hover:bg-transparent">
							<TableCell colSpan={cols} className="text-center text-muted-foreground">
								No analysts to show.
							</TableCell>
						</TableRow>
					)}
				</TableBody>
				{!loading && totals && (
					<TableFooter className="bg-primary/5">
						<TableRow className="hover:bg-transparent">
							<TableCell className="font-bold text-foreground">TOTAL</TableCell>
							{showEmail && (
								<TableCell className="text-muted-foreground">
									{totals.active} of {totals.people} did a duty
								</TableCell>
							)}
							{SHIFTS.map((s) => (
								<TableCell key={s} className={cn(num, "font-bold text-foreground")}>
									{totals.counts[s]}
								</TableCell>
							))}
							<TableCell className={cn(num, "font-bold text-foreground")}>{totals.total}</TableCell>
							<TableCell className={cn(num, "font-bold text-foreground")}>{totals.open}</TableCell>
							<TableCell className={cn(num, "font-bold text-foreground")}>
								{formatDuration(totals.totalMinutes)}
							</TableCell>
						</TableRow>
					</TableFooter>
				)}
			</Table>
		</div>
	);
}

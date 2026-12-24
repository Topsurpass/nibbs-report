"use client";

import { AlarmClock, CalendarDays, Clock3, Moon, Sun, Sunset, Trophy, type LucideIcon } from "lucide-react";
import type { Leaders, RankRow, ShiftRanking } from "@/lib/analytics/shiftLeaders";
import { MIN_SIGN_INS } from "@/lib/analytics/shiftLeaders";
import type { Shift } from "@/lib/attendance/shifts";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import ChartCard from "./ChartCard";
import { hm, pct, SHIFT_COLOR, SHIFT_LABEL } from "./format";

/** "Who did each shift the most": leader tiles and one ranking per shift. */

const SHIFT_ICON: Record<Shift, LucideIcon> = { morning: Sun, afternoon: Sunset, night: Moon };
const SHIFT_NOUN: Record<Shift, [string, string]> = {
	morning: ["weekend morning", "weekend mornings"],
	afternoon: ["afternoon", "afternoons"],
	night: ["night", "nights"],
};

const allNames = (rows: { name: string }[]) => rows.map((r) => r.name).join(", ");
const names = (rows: { name: string }[]) =>
	rows.length <= 2 ? rows.map((r) => r.name).join(" and ") : `${rows.slice(0, 2).map((r) => r.name).join(", ")} +${rows.length - 2}`;

function LeaderTile({
	icon: Icon,
	label,
	who,
	detail,
	color,
	tied,
	all,
}: {
	icon: LucideIcon;
	label: string;
	who: string | null;
	detail: string;
	color?: string;
	tied?: boolean;
	/** Every tied name, for the tooltip when `who` is shortened. */
	all?: string;
}) {
	return (
		<Card className="gap-1.5 p-4">
			<div className="flex items-center justify-between gap-2">
				<p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
				<div
					className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
					style={color ? { color, backgroundColor: `color-mix(in oklab, ${color} 14%, transparent)` } : undefined}
				>
					<Icon className="size-4" />
				</div>
			</div>
			<p className="truncate text-lg font-bold text-foreground" title={all ?? who ?? undefined}>
				{who ?? "Nobody yet"}
			</p>
			<p className="text-xs text-muted-foreground">
				{detail}
				{tied && <Badge variant="secondary" className="ml-1.5 align-middle text-[10px]">tied</Badge>}
			</p>
		</Card>
	);
}

/** Six tiles: most of each shift, most duties/hours overall, most punctual. */
export function LeaderTiles({ leaders }: { leaders: Leaders }) {
	const count = (r: RankRow[], unit: [string, string]) => (r[0] ? `${r[0].value} ${r[0].value === 1 ? unit[0] : unit[1]}` : "none in this period");
	return (
		<div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
			{leaders.byShift.map((s) => (
				<LeaderTile
					key={s.shift}
					icon={SHIFT_ICON[s.shift]}
					label={`Most ${SHIFT_NOUN[s.shift][1]}`}
					who={s.leaders.length ? names(s.leaders) : null}
					detail={count(s.leaders, SHIFT_NOUN[s.shift]) + (s.leaders[0]?.share != null ? ` · ${pct(s.leaders[0].share)} of all` : "")}
					color={SHIFT_COLOR[s.shift]}
					tied={s.leaders.length > 1}
					all={allNames(s.leaders)}
				/>
			))}
			<LeaderTile
				icon={Trophy}
				label="Most duties"
				who={leaders.mostDuties.length ? names(leaders.mostDuties) : null}
				detail={count(leaders.mostDuties, ["duty", "duties"])}
				tied={leaders.mostDuties.length > 1}
				all={allNames(leaders.mostDuties)}
			/>
			<LeaderTile
				icon={Clock3}
				label="Most hours"
				who={leaders.mostHours.length ? names(leaders.mostHours) : null}
				detail={leaders.mostHours[0] ? hm(leaders.mostHours[0].value) : "none in this period"}
				tied={leaders.mostHours.length > 1}
				all={allNames(leaders.mostHours)}
			/>
		</div>
	);
}

/** Secondary leaders, shown under the rankings. */
export function MoreLeaders({ leaders }: { leaders: Leaders }) {
	const w = leaders.mostWeekend;
	const t = leaders.mostOnTime;
	return (
		<div className="grid gap-4 sm:grid-cols-2">
			<LeaderTile
				icon={CalendarDays}
				label="Most weekend duties"
				who={w.length ? names(w) : null}
				detail={w[0] ? `${w[0].value} duties on Sat/Sun` : "none in this period"}
				tied={w.length > 1}
				all={allNames(w)}
			/>
			<LeaderTile
				icon={AlarmClock}
				label="Most punctual"
				who={t.length ? names(t) : null}
				detail={t[0] ? `${pct(t[0].rate)} on time over ${t[0].measured} sign-ins` : `needs ${MIN_SIGN_INS}+ self sign-ins`}
				tied={t.length > 1}
				all={allNames(t)}
			/>
		</div>
	);
}

/** One shift's full ranking: rank, name, bar, count, share of the shift, hours. */
function RankingCard({ ranking }: { ranking: ShiftRanking }) {
	const max = ranking.rows[0]?.value ?? 0;
	const [one, many] = SHIFT_NOUN[ranking.shift];
	const color = SHIFT_COLOR[ranking.shift];
	return (
		<ChartCard
			title={`${SHIFT_LABEL[ranking.shift]}: who did it most`}
			description={`${ranking.total} ${ranking.total === 1 ? one : many} in this period.`}
			empty={ranking.rows.length ? null : `No ${many} in this period.`}
		>
			<ol className="space-y-2" aria-label={`${SHIFT_LABEL[ranking.shift]} ranking`}>
				{ranking.rows.map((r) => (
					<li key={r.id} className="grid grid-cols-[1.75rem_minmax(0,8.5rem)_1fr_auto] items-center gap-2 text-sm">
						<span
							className={cn(
								"tnum flex size-6 items-center justify-center rounded-full text-xs font-semibold",
								r.rank === 1 ? "text-background" : "bg-muted text-muted-foreground",
							)}
							style={r.rank === 1 ? { backgroundColor: color } : undefined}
							aria-label={`rank ${r.rank}`}
						>
							{r.rank}
						</span>
						<span className={cn("truncate", r.rank === 1 ? "font-semibold text-foreground" : "text-foreground")} title={r.name}>
							{r.name}
						</span>
						<span className="h-2.5 rounded-full bg-muted" aria-hidden>
							<span className="block h-full rounded-full" style={{ width: `${max ? (r.value / max) * 100 : 0}%`, backgroundColor: color }} />
						</span>
						<span className="tnum whitespace-nowrap text-right text-xs text-muted-foreground">
							<span className="font-semibold text-foreground">{r.value}</span> · {pct(r.share)} · {hm(r.minutes)}
						</span>
					</li>
				))}
			</ol>
			{ranking.never.length > 0 && (
				<p className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">
					No {one} yet: {ranking.never.join(", ")}
				</p>
			)}
		</ChartCard>
	);
}

/** The three per-shift rankings side by side. */
export function ShiftRankings({ leaders }: { leaders: Leaders }) {
	return (
		<div className="grid gap-6 xl:grid-cols-3">
			{leaders.byShift.map((r) => (
				<RankingCard key={r.shift} ranking={r} />
			))}
		</div>
	);
}

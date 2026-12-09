"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Download, Image as ImageIcon } from "lucide-react";
import { addMonths, currentMonth, monthBounds, toLagos, type MonthKey } from "@/lib/attendance/nightWindow";
import { buildDutyTotalsImage, formatRange } from "@/lib/attendance/dutyTotals";
import { dutyRangeSchema, type DutyRangeInput } from "@/lib/validators/attendance";
import { useDutyTotals } from "@/hooks/useDutyTotals";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import DutyTotalsTable from "./DutyTotalsTable";
import { downloadSummaryJpeg } from "./paintSummary";

/**
 * "Duty totals" tab: pick any From/To range and see every shift (weekend
 * mornings, afternoons, nights) counted per analyst, with an Excel and a JPEG
 * download of exactly that range. Independent of the shift picker above it.
 *
 * The range is validated by `dutyRangeSchema`, the same schema the routes
 * apply, so an invalid range is caught here with the server's own message and
 * never requested.
 */

interface Props {
	/** The month on screen when the tab opens: the default range. */
	month: MonthKey;
	scope: "me" | "all";
	/** Bumped by the register after any edit, so the totals re-read. */
	refreshKey: number;
}

function presets(): { label: string; from: string; to: string }[] {
	const today = toLagos(new Date()).date;
	const thisMonth = monthBounds(currentMonth(new Date()));
	const lastMonth = monthBounds(addMonths(currentMonth(new Date()), -1));
	const year = today.slice(0, 4);
	return [
		{ label: "This month", from: thisMonth.first, to: thisMonth.last },
		{ label: "Last month", from: lastMonth.first, to: lastMonth.last },
		{ label: "This year", from: `${year}-01-01`, to: `${year}-12-31` },
	];
}

export default function DutyTotalsPanel({ month, scope, refreshKey }: Props) {
	const bounds = monthBounds(month);
	const {
		register,
		control,
		setValue,
		formState: { errors },
	} = useForm<DutyRangeInput>({
		resolver: zodResolver(dutyRangeSchema),
		mode: "onChange",
		defaultValues: { from: bounds.first, to: bounds.last },
	});

	const from = useWatch({ control, name: "from" });
	const to = useWatch({ control, name: "to" });
	const parsed = dutyRangeSchema.safeParse({ from, to });
	const range = parsed.success ? parsed.data : null;
	const { data, loading, error } = useDutyTotals(range, scope, refreshKey);

	const exportHref = range
		? `/api/attendance/totals/export?${new URLSearchParams({ from: range.from, to: range.to, scope })}`
		: null;
	const rangeError = errors.from?.message ?? errors.to?.message ?? (parsed.success ? null : parsed.error.issues[0]?.message);

	const [imageError, setImageError] = useState<string | null>(null);
	// Painted from the rows on screen, so the picture always matches the table.
	const saveImage = async () => {
		if (!range || !data) return;
		setImageError(null);
		try {
			await downloadSummaryJpeg(
				buildDutyTotalsImage({ from: range.from, to: range.to, rows: data.rows, scope, generatedAt: new Date() }),
			);
		} catch (err) {
			setImageError(err instanceof Error ? err.message : "Couldn't build the image.");
		}
	};

	const pick = (p: { from: string; to: string }) => {
		setValue("from", p.from, { shouldValidate: true });
		setValue("to", p.to, { shouldValidate: true });
	};

	return (
		<div className="space-y-4">
			<form
				className="flex flex-wrap items-end gap-3"
				onSubmit={(e) => e.preventDefault()}
				aria-label="Duty totals date range"
			>
				<div className="space-y-1.5">
					<Label htmlFor="duty-from">From</Label>
					<Input id="duty-from" type="date" className="w-40" aria-invalid={Boolean(errors.from)} {...register("from")} />
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="duty-to">To</Label>
					<Input id="duty-to" type="date" className="w-40" aria-invalid={Boolean(errors.to)} {...register("to")} />
				</div>
				<div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick ranges">
					{presets().map((p) => (
						<Button
							key={p.label}
							type="button"
							variant={from === p.from && to === p.to ? "secondary" : "ghost"}
							size="sm"
							onClick={() => pick(p)}
						>
							{p.label}
						</Button>
					))}
				</div>
				<div className="ml-auto flex gap-2">
					<Button type="button" variant="outline" size="sm" onClick={saveImage} disabled={!data || loading}>
						<ImageIcon className="size-3.5" />
						Image
					</Button>
					{exportHref ? (
						<Button type="button" size="sm" render={<a href={exportHref} download />}>
							<Download className="size-3.5" />
							Download Excel
						</Button>
					) : (
						<Button type="button" size="sm" disabled>
							<Download className="size-3.5" />
							Download Excel
						</Button>
					)}
				</div>
			</form>

			{rangeError && (
				<p role="alert" className="text-sm text-destructive">
					{rangeError}
				</p>
			)}

			{range && (
				<p className="text-xs text-muted-foreground">
					{data
						? `${data.totals.total} ${data.totals.total === 1 ? "duty" : "duties"} from ${formatRange(range.from, range.to)}${
								scope === "all" ? `, by ${data.totals.active} of ${data.totals.people} analysts` : ""
							}. `
						: `${formatRange(range.from, range.to)}. `}
					Hours count signed-out duties only; an open duty is unknown, not zero.
				</p>
			)}

			{imageError && (
				<Alert variant="destructive" role="alert">
					<AlertDescription>{imageError}</AlertDescription>
				</Alert>
			)}

			{error && (
				<Alert variant="destructive" role="alert">
					<AlertDescription>{error}</AlertDescription>
				</Alert>
			)}

			{range && !error && (
				<DutyTotalsTable
					rows={data?.rows ?? null}
					totals={data?.totals ?? null}
					loading={loading}
					showEmail={scope === "all"}
				/>
			)}
		</div>
	);
}

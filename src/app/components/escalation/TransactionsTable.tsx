"use client";

import { useMemo } from "react";
import { AlertTriangle, Check, Copy } from "lucide-react";
import { buildAllTransactionsGrid } from "@/lib/escalation/allTransactions";
import { buildGridClipboard, type ClipboardPayload } from "@/lib/escalation/clipboard";
import { groupLabel } from "@/lib/escalation/names";
import { formatAmount } from "@/lib/escalation/parseRows";
import type { BankGroup, SplitOptions } from "@/lib/escalation/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/**
 * Every transaction in one table, bank resolved, ready to copy into an email.
 *
 * Tick the banks to include (all by default). The ticks also decide which banks
 * go into the ZIP and the combined workbook; the columns follow the column
 * picker above, exactly like the downloads. Copy puts the whole selection on the
 * clipboard as a real grid, not just the rows previewed here. The grid comes
 * from `buildAllTransactionsGrid`, the same builder as the combined workbook's
 * "All transactions" sheet, so the paste and the file always match.
 */

/** Rows drawn on screen. Copy always takes all of them. */
const PREVIEW_ROWS = 200;

interface Props {
	groups: BankGroup[];
	fileHeaders: string[];
	options: Pick<SplitOptions, "columns" | "includeBankName">;
	amountColumn: string | null;
	/** No columns ticked in the column picker: nothing to copy. */
	nothingSelected: boolean;
	/** The bank-code column has been confirmed; nothing is copied before that. */
	codeConfirmed: boolean;
	/** Unticked bank codes. Owned by the page so the downloads follow them too. */
	excluded: ReadonlySet<string>;
	onExcludedChange: (excluded: Set<string>) => void;
	copiedKey: string | null;
	onCopy: (payload: ClipboardPayload, key: string) => void;
}

export default function TransactionsTable({
	groups,
	fileHeaders,
	options,
	amountColumn,
	nothingSelected,
	codeConfirmed,
	excluded,
	onExcludedChange,
	copiedKey,
	onCopy,
}: Props) {
	// Unticked (not ticked) banks are stored, so a bank that appears later
	// (e.g. "Successful only" switched off) starts ticked.
	const setExcluded = onExcludedChange;

	const include = useMemo(
		() => new Set(groups.filter((g) => !excluded.has(g.code)).map((g) => g.code)),
		[groups, excluded],
	);
	const grid = useMemo(
		() => buildAllTransactionsGrid(groups, fileHeaders, options, amountColumn, include),
		[groups, fileHeaders, options, amountColumn, include],
	);
	const ticked = groups.filter((g) => include.has(g.code));
	const total = ticked.reduce((n, g) => n + g.total, 0);
	const count = grid.rows.length;
	const amountCol = grid.amountIndex - 1;
	const canCopy = count > 0 && !nothingSelected && codeConfirmed;

	const toggle = (code: string) => {
		const next = new Set(excluded);
		if (next.has(code)) next.delete(code);
		else next.add(code);
		setExcluded(next);
	};

	const show = (value: string | number, i: number) =>
		i === amountCol && typeof value === "number" ? formatAmount(value) : String(value);

	return (
		<Card className="gap-0 overflow-hidden py-0">
			<CardHeader className="flex-row flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
				<div>
					<CardTitle>All transactions ({count.toLocaleString()})</CardTitle>
					<CardDescription>
						{ticked.length} of {groups.length} bank{groups.length === 1 ? "" : "s"} ticked ·{" "}
						{count.toLocaleString()} transaction{count === 1 ? "" : "s"}
						{amountColumn ? ` · ${formatAmount(total)}` : ""} · pastes as a table into email or Excel
					</CardDescription>
				</div>
				<CardAction className="row-start-1 self-center">
					<Button
						type="button"
						size="sm"
						disabled={!canCopy}
						onClick={() => onCopy(buildGridClipboard(grid), "all")}
					>
						{copiedKey === "all" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
						{copiedKey === "all" ? "Copied" : `Copy ${count.toLocaleString()} transaction${count === 1 ? "" : "s"}`}
					</Button>
				</CardAction>
			</CardHeader>

			{/* Bank ticks: same layout as the column picker. */}
			<div className="space-y-3 border-b border-border px-5 py-4">
				<div className="flex items-center justify-between gap-3">
					<p className="text-sm font-medium text-foreground">Banks to include</p>
					<div className="flex gap-2">
						<Button type="button" variant="outline" size="sm" onClick={() => setExcluded(new Set())}>
							All
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => setExcluded(new Set(groups.map((g) => g.code)))}
						>
							None
						</Button>
					</div>
				</div>
				<div className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2 lg:grid-cols-3">
					{groups.map((g) => (
						<label key={g.code} className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
							<Checkbox checked={include.has(g.code)} onCheckedChange={() => toggle(g.code)} />
							{g.unmapped && <AlertTriangle className="size-3.5 shrink-0 text-warning" />}
							<span className="truncate" title={groupLabel(g)}>
								{groupLabel(g)}
							</span>
							<span className="shrink-0 font-mono text-xs text-muted-foreground">{g.code}</span>
							<Badge variant="secondary" className="tnum ml-auto shrink-0 text-[10px]">
								{g.rows.length.toLocaleString()}
							</Badge>
						</label>
					))}
				</div>
				{!codeConfirmed && (
					<p className="text-xs font-medium text-warning">Confirm the bank-code column above to copy.</p>
				)}
				{codeConfirmed && nothingSelected && (
					<p className="text-xs font-medium text-warning">Tick at least one column above to copy.</p>
				)}
			</div>

			{count === 0 ? (
				<p className="px-5 py-8 text-center text-sm text-muted-foreground">
					No banks ticked. Tick a bank above to see its transactions.
				</p>
			) : (
				<div className="max-h-[32rem] overflow-auto">
					<Table>
						<TableHeader className="sticky top-0 z-10 bg-card">
							<TableRow className="hover:bg-transparent">
								{grid.header.map((h, i) => (
									<TableHead
										key={`${h}-${i}`}
										className={cn(
											"whitespace-nowrap px-3 py-2.5 text-xs uppercase tracking-wide",
											i === amountCol && "text-right",
										)}
									>
										{h}
									</TableHead>
								))}
							</TableRow>
						</TableHeader>
						<TableBody>
							{grid.rows.slice(0, PREVIEW_ROWS).map((row, r) => (
								<TableRow key={r}>
									{row.map((v, i) => (
										<TableCell
											key={i}
											className={cn(
												"whitespace-nowrap px-3 py-2 text-sm text-foreground",
												i === amountCol && "tnum text-right",
											)}
										>
											{show(v, i)}
										</TableCell>
									))}
								</TableRow>
							))}
						</TableBody>
						{grid.totals && (
							<TableFooter>
								<TableRow className="hover:bg-transparent">
									{grid.totals.map((v, i) => (
										<TableCell
											key={i}
											className={cn(
												"whitespace-nowrap px-3 py-2.5 font-semibold text-foreground",
												i === amountCol && "tnum text-right",
											)}
										>
											{show(v, i)}
										</TableCell>
									))}
								</TableRow>
							</TableFooter>
						)}
					</Table>
				</div>
			)}

			{count > PREVIEW_ROWS && (
				<p className="border-t border-border px-5 py-2.5 text-xs text-muted-foreground">
					Showing {PREVIEW_ROWS.toLocaleString()} of {count.toLocaleString()}. Copy includes all{" "}
					{count.toLocaleString()}.
				</p>
			)}
		</Card>
	);
}

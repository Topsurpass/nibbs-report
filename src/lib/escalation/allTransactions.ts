import { buildSheetGrid, resolveHeaders, type Cell, type SheetGrid } from "./projectColumns.ts";
import type { BankGroup, SplitOptions } from "./types.ts";

/**
 * Every transaction in one grid, bank by bank: the on-screen "All transactions"
 * table, its clipboard copy and the combined workbook's "All transactions" sheet.
 *
 * Built from `buildSheetGrid` per bank, so each row is exactly the row that
 * bank's own escalation file carries: same columns, same resolved "Beneficiary
 * Bank" label, same numeric amount. The three can never disagree with the
 * per-bank files.
 */

/** Sheet name in the combined workbook. */
export const ALL_TRANSACTIONS_SHEET = "All transactions";

export function buildAllTransactionsGrid(
	groups: BankGroup[],
	fileHeaders: string[],
	options: Pick<SplitOptions, "columns" | "includeBankName">,
	amountColumn: string | null,
	/** Bank codes to keep. Omit for every bank. */
	include?: ReadonlySet<string>,
): SheetGrid {
	const header = resolveHeaders(fileHeaders, options);
	const kept = include ? groups.filter((g) => include.has(g.code)) : groups;

	// Group order is kept as is: biggest exposure first, unmapped last.
	const rows: Cell[][] = kept.flatMap((g) => buildSheetGrid(g, fileHeaders, options, amountColumn).rows);

	const amountIndex = amountColumn ? header.indexOf(amountColumn) + 1 : 0;
	const total = kept.reduce((n, g) => n + g.total, 0);
	const totals =
		amountIndex > 0
			? header.map((_, i) => (i === amountIndex - 1 ? total : i === 0 ? `TOTAL (${rows.length})` : ""))
			: null;

	return { header, rows, totals, amountIndex };
}

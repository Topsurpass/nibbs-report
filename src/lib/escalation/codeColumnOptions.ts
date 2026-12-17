import { extractCode, looksLikeInitiator, measureColumn, rank, type ColumnMeasure } from "./detectColumns.ts";
import type { CodeMode, DetectedColumns, Directory, Row } from "./types.ts";

/**
 * Every column the analyst can choose as the beneficiary bank-code column.
 *
 * Detection (`detectColumns`) only proposes columns that clear its thresholds.
 * The analyst still has the final say: a file can carry two code-like columns,
 * or the code may sit in a column detection rejected. So every header becomes
 * an option, with honest numbers, the detected default first.
 */

export interface CodeColumnOption extends ColumnMeasure {
	/** The column detection picked. At most one option has this. */
	isDefault: boolean;
	/** Cleared detection's thresholds (the default included). */
	suggested: boolean;
	/** Header names the sending side: picking it escalates to the wrong bank. */
	senderSide: boolean;
	/** Already identified as the amount, response-code or status column. */
	reserved: boolean;
}

export interface CodeSample {
	raw: string;
	code: string;
	/** Resolved bank name, or "" when the code is unknown or unreadable. */
	bank: string;
}

/**
 * Best reading of one column: whichever mode resolves more cells. `direct`
 * wins a tie, because a cell that is the code needs no slicing.
 */
export function describeColumn(rows: Row[], column: string, directory: Directory): ColumnMeasure {
	const direct = measureColumn(rows, column, "direct", directory);
	const prefix = measureColumn(rows, column, "prefix", directory);
	if (prefix.matchRate > direct.matchRate) return prefix;
	if (prefix.matchRate === direct.matchRate && prefix.shapeRate > direct.shapeRate) return prefix;
	return direct;
}

/**
 * One option per header. Order: the default, the other suggested candidates
 * in detection rank, every other column in file order, then the reserved
 * (amount / response code / status) columns last.
 */
export function buildCodeColumnOptions(
	rows: Row[],
	headers: string[],
	detected: DetectedColumns,
	directory: Directory,
): CodeColumnOption[] {
	const reserved = new Set(
		[detected.amount, detected.responseCode, detected.completionStatus].filter(Boolean) as string[],
	);
	const suggested = new Map(detected.candidates.map((c) => [c.column, c]));
	const defaultColumn = detected.code?.column ?? null;

	const options: CodeColumnOption[] = [];
	const seen = new Set<string>();
	const push = (m: ColumnMeasure) => {
		if (seen.has(m.column)) return;
		seen.add(m.column);
		options.push({
			...m,
			isDefault: m.column === defaultColumn,
			suggested: suggested.has(m.column),
			senderSide: looksLikeInitiator(m.column),
			reserved: reserved.has(m.column),
		});
	};

	// Candidates keep the mode detection chose for them.
	const ranked = [...detected.candidates].sort((a, b) => rank(b) - rank(a));
	if (defaultColumn) {
		const d = ranked.find((c) => c.column === defaultColumn);
		if (d) push(measureColumn(rows, d.column, d.mode, directory));
	}
	for (const c of ranked) push(measureColumn(rows, c.column, c.mode, directory));
	for (const h of headers) if (!reserved.has(h)) push(describeColumn(rows, h, directory));
	for (const h of headers) push(describeColumn(rows, h, directory));
	return options;
}

/** The first `n` non-empty cells of `column`, read under `mode`. */
export function sampleCodes(
	rows: Row[],
	column: string,
	mode: CodeMode,
	directory: Directory,
	n = 3,
): CodeSample[] {
	const out: CodeSample[] = [];
	for (const row of rows) {
		if (out.length >= n) break;
		const raw = String(row[column] ?? "").trim();
		if (!raw) continue;
		const code = extractCode(raw, mode);
		out.push({ raw, code, bank: code ? (directory[code] ?? "") : "" });
	}
	return out;
}

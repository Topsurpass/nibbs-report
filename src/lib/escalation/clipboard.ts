import { formatAmount } from "./parseRows.ts";
import type { Cell, SheetGrid } from "./projectColumns.ts";

/**
 * Clipboard payloads for an escalation grid, so a handful of transactions can be
 * pasted straight into an email or a sheet without downloading a workbook.
 *
 * - `html`: a bordered table with inline styles. Mail clients and Excel paste it
 *   as a real grid; amounts are formatted ("4,990,000.00") and right-aligned.
 * - `tsv`: the plain-text fallback. Amounts are bare numbers so Excel can sum
 *   them, and tabs or line breaks inside a cell become spaces, so a cell can
 *   never split a row or shift a column.
 *
 * Same idea as `buildBreachClipboard` in `lib/exportReport.ts`, over any grid.
 */

export interface ClipboardPayload {
	html: string;
	tsv: string;
}

function esc(s: string): string {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** One line, no tabs: safe as a TSV cell. */
export function tsvCell(value: Cell): string {
	return String(value).replace(/[\t\r\n]+/g, " ").trim();
}

const FONT = "font-family:Calibri,Arial,sans-serif;font-size:11pt;";
const TH = `border:1px solid #999;background:#4f46e5;color:#ffffff;padding:4px 8px;text-align:left;${FONT}`;
const TD = `border:1px solid #999;padding:4px 8px;${FONT}`;
const TOTAL_TD = `${TD}background:#f1f5f9;font-weight:bold;`;

export function buildGridClipboard(grid: SheetGrid): ClipboardPayload {
	const amountCol = grid.amountIndex - 1;
	const show = (value: Cell, i: number) =>
		i === amountCol && typeof value === "number" ? formatAmount(value) : String(value);
	const td = (style: string, value: Cell, i: number) =>
		`<td style="${style}text-align:${i === amountCol ? "right" : "left"};">${esc(show(value, i))}</td>`;

	const head = `<tr>${grid.header.map((h) => `<th style="${TH}">${esc(h)}</th>`).join("")}</tr>`;
	const body = grid.rows.map((row) => `<tr>${row.map((v, i) => td(TD, v, i)).join("")}</tr>`).join("");
	const foot = grid.totals ? `<tr>${grid.totals.map((v, i) => td(TOTAL_TD, v, i)).join("")}</tr>` : "";
	const html = `<table style="border-collapse:collapse;border:1px solid #999;">${head}${body}${foot}</table>`;

	const lines = [grid.header, ...grid.rows, ...(grid.totals ? [grid.totals] : [])].map((row) =>
		row.map(tsvCell).join("\t"),
	);
	return { html, tsv: lines.join("\n") };
}

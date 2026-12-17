"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Compass, ShieldAlert } from "lucide-react";
import PageHeader from "@/app/components/layout/PageHeader";
import BankGroupTable from "./BankGroupTable";
import EscalationSummaryPanel from "./EscalationSummaryPanel";
import SpoolDropHero from "./SpoolDropHero";
import ColumnPicker from "./ColumnPicker";
import CodeColumnPicker, { type ConfirmState } from "./CodeColumnPicker";
import UnmappedBanner from "./UnmappedBanner";
import TransactionsTable from "./TransactionsTable";
import { buildGridClipboard } from "@/lib/escalation/clipboard";
import { buildSheetGrid } from "@/lib/escalation/projectColumns";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { detectColumns, measureColumn } from "@/lib/escalation/detectColumns";
import { buildCodeColumnOptions, describeColumn, sampleCodes } from "@/lib/escalation/codeColumnOptions";
import {
	groupByBank,
	unmappedCodes,
	verifyRowAccounting,
} from "@/lib/escalation/groupByBank";
import {
	mergeDirectory,
	type NipOverride,
} from "@/lib/escalation/nipDirectory";
import { formatAmount } from "@/lib/escalation/parseRows";
import {
	readSpool,
	SpoolReadError,
	type Spool,
} from "@/lib/escalation/readSpool";
import type { BankGroup, CodeMode } from "@/lib/escalation/types";
import TourModal from "@/app/components/onboarding/TourModal";
import { ESCALATION_TOUR, ESCALATION_TOUR_STEPS } from "./escalationTour";
import { useTour } from "@/hooks/useTour";
import { Button } from "@/components/ui/button";

/**
 * Drop a spooled fraud export, get one escalation file per beneficiary bank.
 *
 * The preview is computed here in the browser with the same pure modules the
 * download route runs server-side, so the table on screen and the files in the
 * ZIP can never disagree. Only the styled-workbook build happens on the server
 * (exceljs cannot run usefully in the bundle, and there is no reason to ship it).
 */

const STORAGE_KEY = "escalation:columns:v1";

interface Props {
	initialOverrides: NipOverride[];
}

interface Preview {
	spool: Spool;
	codeColumn: string;
	codeMode: CodeMode;
	/** Grouping column confirmed by the analyst. Copy and downloads wait for it. */
	codeConfirm: ConfirmState;
}

/** What is remembered per file layout. The code fields are only set on confirm. */
interface Remembered {
	columns?: string[];
	includeBankName?: boolean;
	codeColumn?: string;
	codeMode?: CodeMode;
}

/** Remembered choices, keyed by the file's column signature. */
function loadRemembered(signature: string): Remembered | null {
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (!raw) return null;
		const store = JSON.parse(raw) as Record<string, Remembered>;
		return store[signature] ?? null;
	} catch {
		return null;
	}
}

/** Merge into the stored entry, so saving columns never forgets the code column. */
function remember(signature: string, value: Remembered): void {
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		const store = raw ? (JSON.parse(raw) as Record<string, Remembered>) : {};
		store[signature] = { ...store[signature], ...value };
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
	} catch {
		// A full or disabled localStorage must not break the split.
	}
}

export default function EscalationSplitter({ initialOverrides }: Props) {
	const [file, setFile] = useState<File | null>(null);
	const [preview, setPreview] = useState<Preview | null>(null);
	const [overrides, setOverrides] = useState<NipOverride[]>(initialOverrides);
	const [error, setError] = useState("");
	const [reading, setReading] = useState(false);

	const [selected, setSelected] = useState<string[]>([]);
	const [includeBankName, setIncludeBankName] = useState(true);
	const [successfulOnly, setSuccessfulOnly] = useState(false);
	const [downloading, setDownloading] = useState<string | null>(null);
	// Banks unticked in "Banks to include". Shared by the table, its Copy and
	// the ZIP / combined downloads, so all of them hold the same banks.
	const [excludedBanks, setExcludedBanks] = useState<Set<string>>(() => new Set());

	const tour = useTour(ESCALATION_TOUR);
	const clipboard = useCopyToClipboard();
	const gridOptions = useMemo(() => ({ columns: selected, includeBankName }), [selected, includeBankName]);

	const directory = useMemo(() => mergeDirectory(overrides), [overrides]);

	const signature = useMemo(
		() => (preview ? preview.spool.headers.join("|") : ""),
		[preview],
	);

	/** Re-derived on every relevant change — this is the single source of truth. */
	const analysis = useMemo(() => {
		if (!preview) return null;
		const { spool, codeColumn, codeMode } = preview;
		const columns = detectColumns(spool.rows, spool.headers, directory);
		const codeOptions = buildCodeColumnOptions(spool.rows, spool.headers, columns, directory);
		const codeMatch = codeColumn ? measureColumn(spool.rows, codeColumn, codeMode, directory).matchRate : 0;
		const samples = codeColumn ? sampleCodes(spool.rows, codeColumn, codeMode, directory) : [];
		const result = groupByBank({
			rows: spool.rows,
			columns,
			directory,
			codeColumn,
			codeMode,
			successfulOnly,
		});
		return { columns, codeOptions, codeMatch, samples, result, balanced: verifyRowAccounting(result) };
	}, [preview, directory, successfulOnly]);

	const allGroups = analysis?.result.groups;
	const tickedBanks = useMemo(
		() => (allGroups ?? []).filter((g) => !excludedBanks.has(g.code)).map((g) => g.code),
		[allGroups, excludedBanks],
	);
	const allBanks = allGroups?.length ?? 0;

	const onSelect = useCallback(
		async (picked: File) => {
			setError("");
			setReading(true);
			setFile(picked);
			setExcludedBanks(new Set());
			try {
				const spool = readSpool(await picked.arrayBuffer());
				const columns = detectColumns(
					spool.rows,
					spool.headers,
					directory,
				);

				const remembered = loadRemembered(spool.headers.join("|"));
				const keep = remembered?.columns;
				setSelected(keep ? spool.headers.filter((h) => keep.includes(h)) : [...spool.headers]);
				setIncludeBankName(remembered?.includeBankName ?? true);

				// A column confirmed for this exact layout before is used again and
				// shown as confirmed. Anything else waits for the analyst.
				const recalled =
					remembered?.codeColumn && spool.headers.includes(remembered.codeColumn)
						? { column: remembered.codeColumn, mode: remembered.codeMode ?? "direct" }
						: null;
				setPreview({
					spool,
					codeColumn: recalled?.column ?? columns.code?.column ?? columns.candidates[0]?.column ?? "",
					codeMode: recalled?.mode ?? columns.code?.mode ?? columns.candidates[0]?.mode ?? "direct",
					codeConfirm: recalled ? "remembered" : "pending",
				});
				if (!columns.code && !recalled) {
					setError(
						columns.candidates.length > 0
							? "No beneficiary bank-code column was detected. Confirm the column below before downloading."
							: "No bank-code column was found in that file. Check that it carries a beneficiary issuer code or a 13-character receiver value.",
					);
				}
			} catch (err) {
				setPreview(null);
				setError(
					err instanceof SpoolReadError
						? err.message
						: "Could not read that file. Use a .xlsx, .xls or .csv export.",
				);
			} finally {
				setReading(false);
			}
		},
		[directory],
	);

	// Persist the column choice per file shape, so the next identical spool
	// starts where the last one left off.
	useEffect(() => {
		if (!signature) return;
		remember(signature, { columns: selected, includeBankName });
	}, [signature, selected, includeBankName]);

	const saveOverride = useCallback(async (code: string, name: string) => {
		const res = await fetch("/api/escalations/nip-codes", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ code, name }),
		});
		const body = (await res.json()) as {
			ok: boolean;
			error?: string;
			override?: NipOverride;
		};
		if (!res.ok || !body.ok || !body.override) {
			throw new Error(body.error ?? "Couldn't save that mapping.");
		}
		const saved = body.override;
		// Re-grouping is driven by `directory`, so the table re-labels itself.
		setOverrides((list) => [
			...list.filter((o) => o.code !== saved.code),
			saved,
		]);
	}, []);

	const download = useCallback(
		async (target: string, busyKey: string) => {
			if (!file || !preview || preview.codeConfirm === "pending") return;
			setDownloading(busyKey);
			setError("");
			try {
				const form = new FormData();
				form.append("file", file);
				form.append(
					"options",
					JSON.stringify({
						columns: selected,
						includeBankName,
						successfulOnly,
						codeColumn: preview.codeColumn,
						codeMode: preview.codeMode,
						sheet: preview.spool.sheetName,
						// Every bank ticked: send nothing, the server takes all.
						banks: tickedBanks.length === allBanks ? undefined : tickedBanks,
						target,
					}),
				);

				const res = await fetch("/api/escalations/split", {
					method: "POST",
					body: form,
				});
				if (!res.ok) {
					const body = (await res.json().catch(() => null)) as {
						error?: string;
					} | null;
					throw new Error(
						body?.error ?? "Couldn't build the escalation files.",
					);
				}

				const blob = await res.blob();
				const name =
					res.headers
						.get("Content-Disposition")
						?.match(/filename="([^"]+)"/)?.[1] ?? "escalation.zip";

				const url = URL.createObjectURL(blob);
				const a = document.createElement("a");
				a.href = url;
				a.download = name;
				document.body.appendChild(a);
				a.click();
				a.remove();
				URL.revokeObjectURL(url);
			} catch (err) {
				setError(
					err instanceof Error ? err.message : "Download failed.",
				);
			} finally {
				setDownloading(null);
			}
		},
		[file, preview, selected, includeBankName, successfulOnly, tickedBanks, allBanks],
	);

	const toggle = (header: string) =>
		setSelected((list) =>
			list.includes(header)
				? list.filter((h) => h !== header)
				: [...list, header],
		);

	const result = analysis?.result;
	const unmapped = result ? unmappedCodes(result) : [];
	const nothingSelected = selected.length === 0 && !includeBankName;
	const codeConfirmed = preview?.codeConfirm !== "pending";

	return (
		<div className="space-y-6 p-4 md:p-6">
			<TourModal
				open={tour.open}
				title="Fraud Escalation"
				steps={ESCALATION_TOUR_STEPS}
				onDone={tour.complete}
			/>

			<PageHeader
				icon={ShieldAlert}
				eyebrow="Operations"
				title="Fraud Escalation"
				description="Turn a spooled fraudulent-transaction file into one escalation workbook per beneficiary bank, ready to send for lien placement."
				actions={
					/* Replay: the tour auto-shows once, but it has to stay
					    reachable afterwards or it may as well not exist. */
					<Button type="button" variant="outline" onClick={tour.replay}>
						<Compass className="size-4" />
						Show me around
					</Button>
				}
			/>

			{!preview || !result || !file ? (
				<SpoolDropHero reading={reading} error={error || null} onFile={(picked) => void onSelect(picked)} />
			) : (
				// One grid: narrow screens read setup → pack → banks; xl keeps the
				// pack (accounting + downloads) in a sticky right column.
				<div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[minmax(0,1fr)_21rem]">
					{/* Bank-code column: always visible, always overridable, and
					    confirmed before anything leaves the page. Getting this wrong
					    escalates to the sending bank instead of the receiving one. */}
					<CodeColumnPicker
						options={analysis?.codeOptions ?? []}
						column={preview.codeColumn}
						mode={preview.codeMode}
						matchRate={analysis?.codeMatch ?? 0}
						samples={analysis?.samples ?? []}
						confirm={preview.codeConfirm}
						onColumnChange={(column) => {
							const option = analysis?.codeOptions.find((o) => o.column === column);
							const mode = option?.mode ?? describeColumn(preview.spool.rows, column, directory).mode;
							setExcludedBanks(new Set());
							setError("");
							setPreview((p) => (p ? { ...p, codeColumn: column, codeMode: mode, codeConfirm: "pending" } : p));
						}}
						onModeChange={(mode) => {
							setExcludedBanks(new Set());
							setPreview((p) => (p ? { ...p, codeMode: mode, codeConfirm: "pending" } : p));
						}}
						onConfirm={() => {
							setError("");
							remember(signature, { codeColumn: preview.codeColumn, codeMode: preview.codeMode });
							setPreview((p) => (p ? { ...p, codeConfirm: "confirmed" } : p));
						}}
						onUnconfirm={() => setPreview((p) => (p ? { ...p, codeConfirm: "pending" } : p))}
						successfulOnly={successfulOnly}
						onToggleSuccessfulOnly={() => setSuccessfulOnly((v) => !v)}
						filteredOut={result.filteredOut}
						noCode={result.noCode.length}
					/>

					<EscalationSummaryPanel
						className="xl:sticky xl:top-20 xl:col-start-2 xl:row-span-2 xl:row-start-1"
						fileName={file.name}
						sheetName={preview.spool.sheetName}
						rowsInFile={result.inputRows}
						banks={result.groups.length}
						noCode={result.noCode.length}
						totalValue={formatAmount(result.grandTotal)}
						balanced={Boolean(analysis?.balanced)}
						nothingSelected={nothingSelected}
						codeConfirmed={codeConfirmed}
						banksTicked={tickedBanks.length}
						banksTotal={allBanks}
						downloading={downloading}
						onReplace={(picked) => void onSelect(picked)}
						onDownloadZip={() => void download("zip", "zip")}
						onDownloadCombined={() => void download("combined", "combined")}
					/>

					<div className="min-w-0 space-y-6 xl:col-start-1">
						<UnmappedBanner groups={unmapped} onSave={saveOverride} />

						<ColumnPicker
							headers={preview.spool.headers}
							selected={selected}
							includeBankName={includeBankName}
							onToggle={toggle}
							onToggleBankName={() => setIncludeBankName((v) => !v)}
							onSelectAll={() => {
								setSelected([...preview.spool.headers]);
								setIncludeBankName(true);
							}}
							onSelectNone={() => {
								setSelected([]);
								setIncludeBankName(false);
							}}
						/>

						<section className="space-y-3">
							<div>
								<h2 className="text-base font-semibold text-foreground">Beneficiary banks ({result.groups.length})</h2>
								<p className="text-sm text-muted-foreground">Copy a single bank&rsquo;s transactions, or download its workbook, from its row.</p>
							</div>
							<BankGroupTable
								groups={result.groups}
								grandTotal={result.grandTotal}
								downloading={downloading}
								onDownload={(group: BankGroup) => void download(group.code, group.code)}
								copiedKey={clipboard.copiedKey}
								canCopy={!nothingSelected && codeConfirmed}
								canDownload={codeConfirmed}
								onCopy={(group: BankGroup) =>
									void clipboard.copy(
										buildGridClipboard(
											buildSheetGrid(group, preview.spool.headers, gridOptions, analysis?.columns.amount ?? null),
										),
										group.code,
									)
								}
							/>
						</section>

						{clipboard.error && (
							<p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
								{clipboard.error}
							</p>
						)}

						<TransactionsTable
							groups={result.groups}
							fileHeaders={preview.spool.headers}
							options={gridOptions}
							amountColumn={analysis?.columns.amount ?? null}
							nothingSelected={nothingSelected}
							codeConfirmed={codeConfirmed}
							excluded={excludedBanks}
							onExcludedChange={setExcludedBanks}
							copiedKey={clipboard.copiedKey}
							onCopy={(payload, key) => void clipboard.copy(payload, key)}
						/>
					</div>
				</div>
			)}
		</div>
	);
}

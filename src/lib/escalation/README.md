# Fraud escalation splitter

Drop a spooled fraud export on `/escalations`. The page groups every transaction by
**beneficiary** bank and gives you three ways to send it out:

- **Download** one `.xlsx` per bank (per bank, or all of them as a ZIP), or one
  combined workbook.
- **Copy one bank** with the **Copy** button on its row in "Beneficiary banks".
  This puts that bank's transactions on the clipboard as a table.
- **Copy several banks** from the **All transactions** table. Tick the banks you
  want (all are ticked by default), then **Copy N transactions**.

The **Banks to include** ticks also decide what goes into **Download all (.zip)**
and the **Combined workbook**: their Summary, All transactions sheet and bank tabs.
The pack panel shows "3 of 8 banks ticked" when some are left out, and blocks the
download when none are ticked. A bank row's own **Copy** and **.xlsx** buttons
always build that bank, ticked or not, because clicking the row is an explicit
choice. The page sends the ticked codes as `banks` to `/api/escalations/split`,
which filters with `selectGroups` *after* checking row accounting on the whole
file. Nothing is sent when every bank is ticked.

Copying is the fast path when there are only a few transactions: paste straight
into the bank's email, with no workbook to open.

## One grid, everywhere

Every output is built from the same pure grid, so a paste, a per-bank file and the
combined workbook can never disagree.

| Output | Built by |
|---|---|
| A bank's `.xlsx`, a bank's Copy | `buildSheetGrid` (`projectColumns.ts`) |
| All transactions table, its Copy, combined workbook's "All transactions" sheet | `buildAllTransactionsGrid` (`allTransactions.ts`), which concatenates `buildSheetGrid` per bank |
| Clipboard payload | `buildGridClipboard` (`clipboard.ts`) |
| Styled workbooks | `workbook.ts`, which only paints |

- **Columns:** they follow the column picker, always in the file's own order. The
  resolved **Beneficiary Bank** column leads when ticked, which it is by default.
  An unknown code shows as `UNMAPPED-<code>` until someone maps it.
- **Rows:** banks are in exposure order (biggest total first, unmapped last), with
  each bank's rows in file order.
- **Totals:** a totals row sums the amount column, and is left out when the file
  has no amount column.

## Clipboard formats

`buildGridClipboard` writes two formats, and the paste target picks one:

- **`text/html`:** a bordered table. Mail clients and Excel paste it as a real
  grid, with amounts formatted (`4,990,000.00`) and right-aligned.
- **`text/plain`:** TSV. Amounts are bare numbers so Excel can sum them. Tabs and
  line breaks inside a cell become spaces, so a narration with a newline can't
  split a row or shift a column.

`hooks/useCopyToClipboard.ts` writes both formats, falls back to plain text, and
shows an error rather than a false "Copied" if the browser blocks the clipboard.

## Combined workbook

The sheets are, in order:
1. **Summary**
2. **All transactions:** every row, bank resolved, with a grand total.
3. **One sheet per bank.** Bank tabs always end in `(<code>)`, so they can't
   collide with the fixed names.

The per-bank files and the ZIP are unchanged.

## The invariant

No row disappears. Every input row lands in exactly one bank group, `noCode`, or
the "Successful only" filtered count (`verifyRowAccounting`). The All transactions
grid holds every grouped row exactly once.

## Testing

```bash
npm test                                   # gate: synthetic fixtures
npm run eval:escalation                    # real spools in the repo root (gitignored)
npm run eval:escalation -- path/to/spool.xlsx
```

The eval checks row accounting and routing on real exports. It also checks that
the All transactions grid, the clipboard copy and the combined workbook's sheet
all hold exactly the grouped rows, with every bank resolved.

# Duty attendance (morning, afternoon and night)

Page: `/attendance` (sidebar: **Duty Register**). An analyst signs in when their
shift starts and signs out when it ends. There are three shifts:

| Shift | Hours (Africa/Lagos) | Key |
|---|---|---|
| Morning | 08:00 → 14:00 **Sat-Sun only** | its own date |
| Afternoon | 12:00 → 20:00 Mon-Fri, 14:00 → 20:00 Sat-Sun | its own date |
| Night | 20:00 → 08:00 every day | the date the night started |

On a weekend the three tile the day with no gap and no overlap (night → 08:00
morning → 14:00 afternoon → 20:00 night). The morning shift does not exist
Monday to Friday: `shiftRunsOn(shift, date)` is the single rule, and every window
function answers "closed" for a shift on a day it doesn't run. Weekday public
holidays use weekday hours (no morning shift). Every shift has the same 30-minute
sign-out grace (a morning can be signed out of until 14:30).

`shifts.ts` owns the day-shift rules and wraps `nightWindow.ts` (unchanged) so
every caller uses one shift-aware API; routes take `?shift=morning|afternoon|night`
and default to night, so older clients keep working. Rows live in the same table
with a `shift` column; the register, calendar, per-analyst counts ("Mornings",
"Afternoons" per person), Excel and JPEG are all per shift. An admin can't record
a morning on a weekday (`adminEntrySchema`, shared by the dialog and the route).

The register opens on a shift the viewer still owes a sign-out (Saturday 08:10
lands on the night they worked), otherwise on the day shift whose sign-in is
open, otherwise the night (`defaultShift`).

### Migration: morning duty

`npm run db:push` redefines the two `shift` check constraints
(`nibbs_night_attendance_shift_check`, `nibbs_shift_dismissals_shift_check`) to
allow `'morning'`. It only widens them, so code that predates mornings is
unaffected. Run it before deploying the code.

### Migration (expand / contract, afternoon duty; done)

`npm run db:push` adds the `shift` column (existing rows become nights) and a
unique index on `(user_id, night_date, shift)`. The legacy `(user_id,
night_date)` constraint stays until the new code is deployed, because older
deployed code still writes `on conflict (user_id, night_date)`. After deploy,
run `npm run db:contract-afternoon` once to drop it. Until then one analyst
cannot hold a night and an afternoon on the same date.

### Reminder pop-up

Analysts often forget to sign in or out, so `ShiftReminder` (mounted in the app shell) shows a pop-up on any page except the Duty Register:

- **Sign in:** a shift is open and they have no entry for it. Buttons: *Sign in now* · *Remind me in 30 min* · *Not on duty today*. "Not on duty" silences that shift for that day only.
- **Sign out:** they're signed in and the shift ends within 30 minutes ("ends at 20:00"), or it has ended and the 30-minute grace is running. The grace version is urgent and shows a live countdown to the lock. A sign-out reminder beats a sign-in one.
- Closing the pop-up counts as "remind me later". It waits while another dialog (for example a first-visit tour) is open.

The rules are pure and tested in `reminders.ts` (`decideReminder`, built on `shifts.ts`). Dismissals are kept per user and per browser in `localStorage` (`nibbs:shift-reminders:<userId>`) and pruned after two days. Sign-in and sign-out go through `postShiftAction`, the same helper the register's card uses.

The rest of this document describes the night rules, which apply unchanged.

---

An analyst signs in when their night shift starts and signs out when it ends.
The register shows each analyst their own months; an admin sees the whole team,
can correct a night, and can download the month as Excel or as a JPEG.

## The one rule everything else follows

A **night** is keyed by the Africa/Lagos date the shift *started*.

```
        20:00              00:00              08:00            20:00
  ────────┼──────────────────┼──────────────────┼────────────────┼────────
          │◀────────── night of the 4th ───────▶│    closed      │ 5th…
       4 Sep                                  5 Sep
```

So a sign-in at 02:00 on the 5th belongs to the night of the **4th**, and shows
on the 4th in the calendar. Using a raw timestamp date as the key would split
one shift across two days and halve everybody's night count.

| | |
|---|---|
| Sign-in window | 20:00 → 08:00 Africa/Lagos |
| Sign-out grace | 30 minutes past the close (until 08:30) |
| One row per | analyst per night, enforced by a unique constraint |
| Missing sign-out | hours are **unknown**, never zero |

`nightWindow.ts` owns every one of these decisions and is the only place they are
computed. It is pure and dependency-free so the browser (which decides whether to
enable the button) and the route handler (which decides whether to accept the
write) run the identical rule. Drift between the two would show up as "the button
was there but the save was rejected".

Nigeria has observed no daylight saving since 1980, so Lagos is a fixed UTC+01:00
and the module needs no tzdata. `LAGOS_OFFSET_MINUTES` is the single constant to
change if that ever stops being true.

## Layout

| File | Does |
|---|---|
| `nightWindow.ts` | Window, night keys, durations, calendar grid, formatting. Pure. |
| `shifts.ts` | Afternoon window + one shift-aware API over both shifts. Pure. |
| `reminders.ts` | When to show the sign-in / sign-out reminder pop-up. Pure. |
| `summary.ts` | Per-analyst roll-ups over a month. Pure. |
| `dutyTotals.ts` | Duty totals: every shift counted per analyst over a date range, plus its workbook model. Pure. |
| `weeklySchedule.ts` | Weekly schedule: one Monday-to-Sunday week as a day grid plus shift counts, with its workbook and image models. Pure. |
| `exportAttendance.ts` | Content model for the workbook and the JPEG. Pure. |
| `excel.ts` | exceljs painter. Server only — decides looks, never content. |
| `types.ts` | Wire shapes. |
| `../paginate.ts` | Generic page clamping. Pure, and not attendance-specific. |
| `../../services/attendance/repository.ts` | Rows in, rows out. No clock logic. |
| `../../services/attendance/service.ts` | Scope rule: analysts see themselves. |
| `../../app/components/attendance/paintSummary.ts` | Canvas JPEG painter. |

The workbook, the JPEG and the on-screen totals all read `summarizeMonth`, so the
three cannot report different numbers. They differ only in who they *list*: the
on-screen table is a roster view and keeps the zero-night rows (a name with 0 is
the answer to "who has not done a night yet"), while both downloads run
`withNights` first, because a file that gets attached to a mail is the record of
who was on duty. The totals row keeps the roster denominator — `3 of 11 signed
in` — so a reader can still see that somebody is missing.

The Every-night list pages by **night**, never by row, so a night worked by six
analysts is never split across a page break. On the team register those analysts
are grouped under their night (`groupNights`), because the question that view
answers is "how many were on last night" and a flat list makes it a counting
exercise.

## Duty totals

The **Duty totals** tab answers "how many duties has each analyst done", across
every shift at once, for any From/To range (defaults to the month on screen;
quick picks for this month, last month, this year).

- `GET /api/attendance/totals?from=YYYY-MM-DD&to=YYYY-MM-DD&scope=all` returns
  `{ rows, totals }` for the on-screen table.
- `GET /api/attendance/totals/export?...` returns
  `duty-totals-<from>-to-<to>-all-analysts.xlsx`. It has two sheets. "Duty totals"
  has Weekend mornings / Afternoons / Nights / Total duties / Still open / Total
  hours per analyst, plus a TOTAL row. "Every duty" lists each duty with its shift.
- **Image** saves `duty-totals-<from>-to-<to>-all-analysts.jpg` for pasting
  into a chat. It shows the name, one count per shift, total duties and total
  hours, for the same people as the workbook. `buildDutyTotalsImage` builds it
  from the rows on screen, and `paintSummary.ts` paints it in the browser.
- All three read `summarizeDuties`, so the screen, the xlsx and the JPEG cannot disagree.
- The range is checked by `dutyRangeSchema` (`lib/validators/attendance.ts`) in
  the form and in both routes. Dates must be real, the end can't be before the
  start, and the range can be at most 366 days. A bad range gets a 400 with the
  message.
- `scope=all` is admin-only, the same rule as the register. An analyst gets
  their own row.
- Unlike the per-shift downloads, this report lists **everyone**, including
  zero-duty analysts. Its job is to count all users, so a 0 is part of the
  answer.
- Columns come from `SHIFTS`, so a new shift becomes a column without touching
  this code.

## Weekly schedule

The **Weekly** tab answers "who covered this week, and how". A week always runs
**Monday to Sunday** (`weekStart` snaps any date to its Monday using date-string
math, so no timezone can move it).

- **Rows:** only analysts with at least one duty that week, busiest first. Everyone
  else is named under the table ("No duty this week: …").
- **Day cells:** one chip per shift that day: **M** weekend morning, **A**
  afternoon, **N** night, in that order. Saturday and Sunday are shaded and today
  is highlighted.
- **Counts:** Weekend mornings, Afternoons, Nights and Total per analyst, plus a
  totals row that also shows duties per day.
- **Navigation:** Prev / This week / Next, or "Go to the week of" any date. The
  tab opens on this week, or on the first week of the month on screen.
- **Downloads:** `GET /api/attendance/week/export?week=` gives
  `weekly-schedule-<monday>-all-analysts.xlsx` with "Weekly schedule" (the grid,
  totals and the no-duty line) and "Every duty" (that week only). **Image** paints
  the same grid as a JPEG, 1200px wide so all 12 columns print in full.

`GET /api/attendance/week?week=<any date>&scope=` returns `summarizeWeek`. A
`WeekRow` is a `DutyRow` plus `byDay`, and the totals come from `dutyTotalsOf`, so
a week can never count differently from **Duty totals** over the same seven days.
`npm run eval:weekly-schedule` proves that over 26 random weeks.

## Gotchas worth knowing before you change anything

- **`night_date` is read with `to_char`.** A Postgres `date` deserialised into a
  JS `Date` lands at UTC midnight and renders as the *previous* day once a local
  offset is applied. The key must survive the round trip byte for byte.
- **The server never trusts a client-supplied night.** `/sign-in` computes it
  from the server clock, so a wrong device clock cannot book a night that was not
  worked.
- **Sign-out uses `signOutNightFor`, not `nightDateFor`.** During the grace the
  sign-in window is already shut but the finished night must still be closeable.
- **`instantForNight` splits at 20:00.** Within a night, `21:00` means that
  evening and `08:00` means the next morning. This is what makes an admin typing
  a time get the right calendar date.
- **A signed-out night is locked to the analyst.** `signOut` only updates rows
  `where signed_out_at is null`, so the database refuses the second write; the
  route turns that into an explicit 409 rather than a no-op reported as success,
  since a stale tab replaying a request must not look like it changed something.
  Admins are unaffected — they correct nights through `/api/attendance/entries`.
- **Removing a night is a hard delete.** There is no soft-delete column, so the
  UI asks first and names the analyst and the night in the confirm. The route
  answers `{ ok: true, removed: false }` when the row was already gone, which is
  a no-op and not an error: two admins clicking Remove on the same row must not
  produce a failure.
- **Open nights contribute no hours.** Counting them as zero would quietly
  understate somebody's month; they are reported separately as "still open".

## Testing

```bash
npm test                  # gate: pure clock/roll-up/export logic, no I/O
npm run dev               # then, in another terminal:
npm run eval:attendance   # end-to-end: real routes, real DB, real cookies
```

The gate tests cover the maths in isolation. The eval covers the seams they
cannot reach — the `date` round trip, authorisation actually being enforced on
the route rather than only in the UI, and the workbook's totals row agreeing with
its own body. Section J checks the duty totals end to end, from the JSON
counts to the parsed xlsx. It seeds a throwaway analyst and admin, then deletes both.

Which sign-in branch the eval takes depends on the wall clock: inside the window
it verifies the accept path, outside it verifies the refusal. Run it once at night
and once in the day to cover both.

## Push notifications

Reminders to sign in and out, and team alerts when someone signs in or out, are sent as push notifications even when the app is closed. They complement the in-app pop-up above. The schedule, the setup (VAPID keys, cron-job.org) and the tests are in `src/services/push/README.md`.


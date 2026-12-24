# Analytics (`/analytics`, admins only)

One pure function, `buildDutyAnalytics` in `dutyAnalytics.ts`, turns users, duties and
session activity for a date range into every number on the Analytics page. The route
(`src/app/api/analytics/route.ts`) only loads data and calls it; the UI
(`src/app/components/analytics/`) only draws what it returns. Charts and tables read the
same arrays, so they cannot disagree.

## Access

- Nav: "Analytics" under the admin config section (`configNav` in `navConfig.ts`).
- Page: `src/app/(app)/analytics/page.tsx` redirects non-admins to `/`.
- API: `GET /api/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD` uses `requireAdmin()`
  (401 signed out, 403 analysts). The range follows `dutyRangeSchema`: inclusive, at most 366 days.

## Definitions

| Term | Meaning |
|---|---|
| Duty date | The date the shift started (`nightDate`). A 02:00 sign-in on a night belongs to the evening before. |
| Slot | One shift on one date that has already opened (`shiftOpensAt <= now`). Night and afternoon run every day; weekend morning runs Saturday and Sunday only. Shifts that have not started yet are never counted. |
| Covered / uncovered / doubled | A slot with at least one duty, with none, with two or more. A doubled slot counts once as covered. |
| Hours | Signed-out duties only (`entryMinutes`). Open duties add no hours and are listed as "in progress" or "never signed out". Same numbers as Duty totals. |
| Hours per week / month | Weeks start Monday. A week or month that runs past the edge of the range is marked `*` and only counts the days inside it. |
| Scheduled length | `shiftOpensAt` to `shiftClosesAt`: night 12h, weekend morning 6h, afternoon 8h weekdays and 6h weekends. |
| Sign-in delay | Minutes from the shift opening to sign-in, self-recorded duties only (an admin-entered time is an estimate). On time = within 15 minutes (`ON_TIME_MINUTES`). |
| Early sign-out | A self sign-out before the shift's closing time. |
| Never signed out | No sign-out and past the sign-out deadline (close + 30 min grace). Before that it is "in progress". |
| Team | Active analysts plus anyone with a duty in the range. Revoked accounts with no duties and admins with no duties are left out of workload. |
| Equal share / spread / variation | Mean duties per team member; busiest minus lightest; coefficient of variation (standard deviation / mean). 0% means a perfectly even split. |
| Inactive | Active analyst with no duty in the last 14 days of the range (`INACTIVE_DAYS`). Needs a range of at least 14 days. |
| Longest gap / current run | Most consecutive days in the range without a duty; consecutive days with a duty ending on the last counted day. |
| Who did each shift most | `shiftLeaders.ts`: per shift, everyone who did it, ranked by count (ties share a rank: 1, 1, 3; hours break display order only). Leaders = everyone tied for the most. Each row shows count, share of that shift, and hours on it. "No X yet" lists active analysts who never did that shift in the range. Shown on Overview (tiles) and Workload (full rankings). |
| Most punctual | Highest on-time rate among people with at least 3 self sign-ins (`MIN_SIGN_INS`), so one lucky sign-in can't top the list. |
| Duties per day / week | Per day for ranges of 31 days or less, per Monday week beyond. |

## Sign-in history caveat

Sign-ins come from `nibbs_sessions` (`src/services/analytics/repository.ts`). A row is
created at every sign-in but deleted on logout and on password change, so "last sign-in",
"sign-ins per week" and "never signed in" describe sessions still on file, not a full login
history. The Users tab says so next to every number built from it.

## Tests and eval

```bash
node --experimental-strip-types --test src/lib/analytics/dutyAnalytics.test.ts   # gate tests (also in npm test)
npm run eval:analytics           # seeded 15 users x 180 days, seed 3
npm run eval:analytics -- 99     # another seed
```

The eval checks that duty counts, coverage (against an independent recount), per-analyst
numbers (against Duty totals), histograms and hours (per week, month, analyst, duty and
shift) all agree, that no future shift is counted, that nothing is NaN, and that additive
metrics over two halves of the range add up to the whole.

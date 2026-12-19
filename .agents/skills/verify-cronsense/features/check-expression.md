# Check a cron expression

The user pastes or links a five-field cron expression and gets a plain-English translation, the next firing time, and a table of the next ten firings in UTC and local time.

## Sub-features

- `expr-translate` renders the expression as a sentence in the summary block.
- `expr-next` shows the next UTC firing plus a relative time ("in N minutes").
- `expr-table` lists up to ten firings with UTC and local columns; the soonest row is marked, and a short list ends with a `.truncated` note.
- `expr-never` shows the never-fires state for unsatisfiable expressions like `0 0 30 2 *` (February 30); the always-predicate `high-load-delay-drop` card still renders alongside it, so do not assert a single card.
- `expr-error` shows an error block for invalid syntax such as `60 * * * *` or `@hourly`; error and scan-alert states also render a collapsed `1 note` disclosure holding the DST note alone (empty input renders no disclosure).
- `expr-empty` does not occur on a bare fresh `/` or `/#` load (the app seeds a default expression), but crafted empty permalinks such as `##` or whitespace-only hashes do fresh-load it; an in-page navigation to an empty `#` also clears the input, so verify via a spec or the unit test.

## How to get to it (user POV)

- Open `/` and type or paste an expression into the `Cron expression` field.
- Open a permalink `/` + `#<urlencoded expression>`.

## Driving it with playwright/curl

Preconditions:

- Preview is healthy per `doctor.sh` at `http://localhost:<PORT>`.
- Run dir exists: `mkdir -p artifact/verify/<run>`.

- **Translate + next firing.** Load `http://localhost:<PORT>/#*/15%209-17%20*%20*%20MON-FRI` and screenshot with `--wait-for-timeout 800`.
  The summary reads as a sentence starting `At every 15 minutes`, a `Next firing` UTC time appears, and a ten-row table renders.
- **Never-fires.** Load `/#0%200%2030%202%20*`.
  The summary still renders the translation, but a `never-fires` warning card states the reason (day-of-month 30 never occurs in month 2) and no firing rows render.
- **Parse error.** Load `/#%40hourly`.
  An error block states the rejection (`@hourly` carries the empirical stamp `confirmed empirically on 2026-07-24`).
- **Invalid field.** Load `/#60%20*%20*%20*%20*`.
  An error block reads `minute value 60 is out of range (0-59)` and the field gets a red border (`aria-invalid`).
- **Dark theme.** Repeat the first load with `--color-scheme dark`.
  All content remains readable.
- **Mobile.** Repeat the first load at `--viewport-size 390,844 --full-page`.
  All ten rows render and the page is usable - but see the overflow note under Gotchas before asserting on layout.

## Gotchas

- The app seeds `*/15 9-17 * * MON-FRI` when the hash is empty, so bare `/` is already a populated state - do not screenshot `/` as proof of an empty state.
- The relative time (`in N minutes`) re-renders on a live minute tick; assert its presence, not its exact text.
- Every `@`-shortcut (`@hourly`, `@daily`, ...) is rejected - GitHub Actions documents them as unsupported.
  `@hourly` alone carries the empirical confirmation stamp; the rest are static rejections.
- At 390px the firing table's minimum content width (~406px) exceeds the viewport, so the page scrolls horizontally - observed 2026-10-24 and reported as a product gap.
  Assert rows render, not `no horizontal overflow`, until the table gets a scroll container or wraps.

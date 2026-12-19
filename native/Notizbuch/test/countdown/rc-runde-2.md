# RC round 2 on the MacBook Pro: countdown, the active tab stays visible

Round 1 (`rc-runde.md`, commit 87e864b = 389) was green, with one side effect: with three tabs in portrait the tab
strip already scrolled, and when the countdown appeared next to it (most with "Mac offline") the strip got narrower but
did not scroll along: the right end of the active tab, with its ✕, was hidden. Fix: `TabStrip` (TabsModel.swift)
scrolls to the active tab again whenever its width changes (`onGeometryChange`). This round checks the fix and that the
three builds still compile.

Rules, setup and helper functions: exactly as in `rc-runde.md` of the same commit (read its "Rules" and "How to run
the blocks").

## 0.–1. Setup and builds

Steps 0 and 1 of `rc-runde.md`, unchanged (they fetch the new commit, write a new `/tmp/bn-countdown-env.sh`, build
Debug, Walter's edition and Release). Expected: all three exit 0, no `error:`; report any warning in TabsModel.swift.
Step 2 (the tests) is not needed: no server or helper file changed since round 1.

## 2. The app on a fresh server (port 8796), three tabs

The first block of step 3 of `rc-runde.md` (SERVE 8796 … setup link), tap Open and Apply, then:

```sh
. /tmp/bn-countdown-env.sh; O "settings?close"; O new; sleep 2; O new; sleep 2; O new; sleep 3; shot r00-tabs
```

The simulator in portrait. Report how many tabs the top line shows and whether the active one (the last new
notebook) is fully visible with its ✕. If fewer than three tabs are open, `O new` once more.

- 2a Countdown appears:
  `. /tmp/bn-countdown-env.sh; Z anlegen; HELFER; sleep 3; Z eta 200 230; sleep 3; shot r01-4min; O countdown; LOG`
  → hourglass and `4 min`, and the active tab fully visible with its ✕ (the strip scrolled along).
- 2b The widest text: `. /tmp/bn-countdown-env.sh; kill $(cat $W/helfer-ersatz.pid); sleep 4; shot r02-offline; O countdown; LOG`
  → `Mac offline`, the active tab still fully visible with its ✕.
- 2c Back and short: `. /tmp/bn-countdown-env.sh; HELFER; sleep 3; Z eta 30 45; sleep 2; shot r03-50s`
  → `50 s` (or `40 s`), active tab fully visible.
- 2d Tabs still work: tap the first (leftmost, perhaps partly hidden) tab → it becomes active and the strip scrolls so
  it is fully visible → `shot r04-erster`. Tap the last tab again → `shot r05-letzter`, fully visible.
- 2e The questions go: `. /tmp/bn-countdown-env.sh; Z loeschen; for i in 1 2 3 4 5; do sleep 10; O countdown; LOG | grep -q "offen 0" && { echo "weg nach $((i*10)) s"; break; }; done; shot r06-weg`
  → no hourglass, the active tab fully visible.

## 3. Cleanup and report

Step 4 of `rc-runde.md` (cleanup), then report: FETCH_HEAD, the count, the three build results, each of 2a–2e (✓ or
what differs, with the screenshot name and how the top line looks: tabs, which one is active, whether its ✕ shows), the
`Countdown-Debug` lines, and `$OUT`. Write the report to `$OUT/bericht-2.md` (`$OUT` is
`notizbuch-patches/countdown-<count>`).

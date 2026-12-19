# RC round 3 on the MacBook Pro: the active tab stays in place when the countdown gets shorter

Round 2 (`rc-runde-2.md`, cdc88cc = 390): scrolling to the active tab whenever the tab strip's width changed kept it
visible when the strip got narrower (8 of 8), but when it got wider (shorter countdown text, or the countdown gone
after it ran out) the tab moved too far right, by twice the widening, up to about 10 points cut off. Fix: `TabStrip`
(TabsModel.swift) now scrolls only when the strip gets narrower; when it gets wider, nothing scrolls (the tab stays
fully visible anyway). This round checks both directions.

Rules, setup and helper functions: exactly as in `rc-runde.md` of the same commit.

## 0.–1. Setup and builds

Steps 0 and 1 of `rc-runde.md`, unchanged (new commit, new `/tmp/bn-countdown-env.sh`, three builds). Expected: all
three exit 0, no `error:`; report any warning in TabsModel.swift.

## 2. The app with five tabs

The first block of step 3 of `rc-runde.md` (SERVE 8796 … setup link), tap Open and Apply, then
`. /tmp/bn-countdown-env.sh; O "settings?close"; for i in 1 2 3 4 5; do O new; sleep 2; done; shot s00-tabs` (portrait;
the active tab is the last new notebook). As in round 2, for every screenshot report whether the active tab is fully
visible with its ✕, and where its right end stands compared with the end of the tab strip and with the "correct" place
of round 2 (where it stands when nothing is off).

- 2a Appears: `. /tmp/bn-countdown-env.sh; Z anlegen; HELFER; sleep 3; Z eta 200 230; sleep 3; shot s01-4min`
- 2b Narrower: `. /tmp/bn-countdown-env.sh; kill $(cat $W/helfer-ersatz.pid); sleep 4; shot s02-offline`
- 2c Wider: `. /tmp/bn-countdown-env.sh; HELFER; sleep 3; Z eta 200 230; sleep 3; shot s03-4min`
- 2d `. /tmp/bn-countdown-env.sh; Z eta 3900 3900; sleep 3; shot s04-1h` (narrower or the same)
- 2e Wider ("1:05 h" → "50 s", 27 px off in round 2): `. /tmp/bn-countdown-env.sh; Z eta 40 45; sleep 3; shot s05-50s`
- 2f Runs out ("10 s" → "…", 34 px off in round 2): `. /tmp/bn-countdown-env.sh; sleep 50; shot s06-um; O countdown; LOG`
- 2g Gone after running out (44 px off in round 2): `. /tmp/bn-countdown-env.sh; Z loeschen; O "countdown?refresh"; sleep 3; shot s07-weg; O countdown; LOG`
- 2h Tabs still work: tap the first tab (it scrolls into view, fully visible) → `shot s08-erster`; then the last one →
  `shot s09-letzter`.

Expected: in every screenshot the active tab is fully visible with its ✕, and in 2c, 2e, 2f, 2g it ends where it
should (not further right than the end of the strip).

## 3. Cleanup and report

Step 4 of `rc-runde.md` (cleanup; take the test notebooks out again as in round 2), then report: FETCH_HEAD, count,
builds, a table of 2a–2h (✓ or what differs, screenshot, right end of the active tab vs. strip end vs. correct place),
the `Countdown-Debug` lines, and `$OUT`. Write the report to `$OUT/bericht-3.md`.

# RC round 3 on the MacBook Pro: "Undo Edit" in the lasso list after the merge

Branch `claude/project-thread-mhcz4s` (commit given in the job, or newer). Round 2 (`rc-runde-2.md`, report in
`Sascha/notizbuch-patches/undo2-367/bericht.md`) was all green. Since then the branch has a merge of
`claude/project-thread-ti8c3h`: the lasso menu is always the app's own list with short names, also when iPadOS adds its
own entries (wish of 16.12., tested for Walter's app in `test/walter/rc-runde-5.md`), plus Walter's manual. No server
or helper code changed; the two app changes meet in `CanvasController.askMenuItems`, where "Undo Edit" is one more
entry of the list.

This round checks only that: the three builds, and in Mathias' edition the list with "Undo Edit" after an edit, also
with the entries iPadOS adds on the iPad (`debug/menuextras`), and a real tap on "Undo Edit". Throwaway server and
folders as before; nothing real is touched.

## Rules

All rules of `rc-runde.md` apply unchanged (read its "Rules" section from the same commit): only the MacBook Pro; only
simulator `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` by UDID; load check in the live helper's `helfer.log` first (read only);
wait while another session's xcodebuild/simctl runs; never touch the live helper, real project folders, iCloud Drive, the
real server or `Sascha/notizbuch-zugang.txt`; never uninstall `de.beiglboeck.notizbuch`; no installs on real devices, no
archive or upload, no code changes of your own; never answer keychain or "SimulatorTrampoline" dialogs; `caffeinate`
during the round.

## 0. Setup

As step 0 of `rc-runde.md` (fetch, `$NUM`, archive to `$W`, `caffeinate`, the Walter line), but with
`W=$(mktemp -d /tmp/bn-undo3-XXXX)` and `OUT=$S/notizbuch-patches/undo3-$NUM`.

## 1. Builds (must)

Step 1 of `rc-runde.md` (Debug for the simulator, Walter's simulator build, Release compiled for the simulator without
signing), with `InkCanvasView` added to the last grep:

```sh
grep -hE "error:|warning:" $W/build-main.log $W/build-walter-sim.log $W/build-release.log \
  | grep -E "AnswerCard|Ask\.swift|AskOverlay|CanvasController|SyncEngine|InkCanvasView" | sort -u
```

Expected: all three exit 0. Report every `error:` line verbatim (and the listed warnings). If a build fails: stop, do
step 4, report.

## 2. Local server, test helper, app

As step 2 of `rc-runde-2.md` from `cd $N/server && ln -s …` on (the Debug build is done): wrangler on port 8795 with
`--persist-to $W/persist`, no server tests, the test helper `undo-sim-helfer.mjs`, the definitions `J`, `DOC`, `TMP`,
`PROJ`, `FAKE`, `STELLE`, `ASKS`, `WAIT`, `SENT` of step 2c of `rc-runde.md`, and

```sh
SRC() { grep -nE "^(Paragraph|Revised) 9 " $PROJ/main.tex | cut -c1-40; }
```

Then the Debug app exactly as step 3 of `rc-runde.md` (back up its settings, `log stream`, install, launch,
`setup?url=$B&key=testkey`, Open/Apply, `O "settings?close"`, define `O`).

## 3. One edit, then the lasso list

- 3a `O "folder?name=Seminar"`, `O "open?id=$DOC"`, `O "strike?text=Paragraph%209%20recalls&ask=write"` → `WAIT`.
  `ASKS` → one `write | answered` ask, answer "Done (test): the struck words are in paragraph 9 (main.tex, line 21); I
  revised them." `SRC` → line 21 starts with "Revised 9 recalls". `SENT` → `- durchgestrichen (main.tex, Zeile 21):
  „Paragraph 9 recalls“; die gedruckte Zeile: „Paragraph 9 recalls that a martingale is a process whose …“ [with
  stelle.png]`. Report the three outputs verbatim.
- 3b `O "tool?mode=lasso&edit"`, `O "fingerlasso?ink"`, `O lassoall` → wait 2 s → screenshot `r01-list`. Expected: the
  app's list opens by itself below the probe ink (top left of page 1), all entries at once as short words: Typeset,
  + Space, Edit−, Edit, Edit+, **Undo Edit** (curved arrow, a group of its own right after Edit+), Suggestion−,
  Suggestion, Suggestion+, Annotate−, Annotate, Annotate+, Ask−, Ask, Ask+, and the symbols scissors, copy, trash,
  duplicate. No arrow to page on, no long titles ("Undo Last Edit", "Edit LaTeX" …). Report the app.log lines
  containing „Menü mit allen Einträgen“, „Liste ohne“, „Menü nach dem Lasso“ and „Bearbeiten-Menü“ since this step
  began, verbatim (expected: „Menü mit allen Einträgen: …“ with „Undo Edit“ after „Edit+“, and „Menü nach dem Lasso:
  geht auf (Liste)“).
- 3c Tap an empty spot of the page far away from the ink (≥ 300 pt below it), wait 1 s. `O "menuextras?on=1"` (log
  „Asks-Debug: menuextras: an“), `O lassoall` → wait 2 s → screenshot `r02-list-extras`. Expected: the same list as in
  3b plus one text entry "Copy as Text" in a group of its own; no Look Up, no Translate, no second copy symbol, and NOT
  UIKit's dark edit menu with an arrow. Log: „Liste ohne: Look Up, Copy, UIDeferredMenuElement“ (order may differ).
  Report the lines.
- 3d Real tap on **Undo Edit** in this open list → the list closes (log „… geht zu (gewählt: Undo Edit)“ or similar) and
  the card of the paragraph 9 edit opens: "Waiting for the Mac to undo the edit …" or "Undoing the edit …", then within
  about 20 s the bold "Undone." and "The source is back to how it was before this edit (main.tex); later changes
  elsewhere stay. Your stroke is back." → screenshot `r03-undone`. Close the card (tap outside or swipe it down) →
  screenshot `r04-page` (the line through "Paragraph 9 recalls" is back). `SRC` → line 21 "Paragraph 9 recalls" again.
  `ASKS` → the ask with `undone`, no undoError. Report.
- 3e `O menu` → the `menu: …` line has no "Undo Edit" any more (nothing left to undo). Then tap far away from the ink,
  `O "menuextras?on=0"`, `O "fingerlasso?off"`, `O "tool?mode=pen"`, `O close`.

## 4. Report and cleanup

Report: FETCH_HEAD, `$NUM`, the three build results with every `error:` line, each of 3a–3e (✓ or what differs, with
the screenshot name and the log lines asked for), and the path of `$OUT`. Write the same report to `$OUT/bericht.md`. If
something fails: don't fix code; report what you saw (screenshot, the app.log lines around it, `tail -40
$TMP/helfer.out`, `ASKS`).

Cleanup exactly as step 11 of `rc-runde.md` (kill what you started by PID, port free, restore the app's settings, copy
the logs, `helfer.out`, `calls.jsonl`, `stelle-echt.jsonl` to `$OUT`, uninstall Walter's app only if step 1 added it).
Leave `de.beiglboeck.notizbuch` installed and the simulator booted.

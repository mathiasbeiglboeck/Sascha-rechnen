# RC round 2 on the MacBook Pro: the battery hides and shows the menu (Pencil Pro), no hide button (15.12. evening)

Branch `claude/project-thread-0t06nt`, the commit after 0dcb425 (round 1 = `rc-runde.md`, all green on 0dcb425). App
only, no package in this round: the joint package with the lecture mode is built by another thread afterwards.

Mathias' wish (15.12., 20:37): "Machen wir das Menü ausblenden auch einfach durch ein Tippen auf die Batterie, sodass es
keinen eigenen Ausblendknopf mehr braucht." Built, only on iPads with Pencil Pro in his edition:

- Tapping the battery (or the Wi-Fi symbol next to it) hides the menu; then only the time (top left) and the battery
  (top right) stay. Tapping the battery again brings the menu back. The time still goes to the library, the date still
  hides the menu too.
- The chevron button at the right end of the toolbar (build 350) is gone; the toolbar now ends with the share button.
- The battery symbol is always shown on such iPads, also in the simulator without a battery level (full, no percent).
- Pen ↔ eraser on these iPads only by double tap now (the battery no longer switches it there).
- iPads without Pencil Pro and Walter's edition: unchanged (battery = pen ↔ eraser, minimal menu button at the right).

## Rules

Exactly the rules of `rc-runde.md` (same folder): only on the MacBook Pro (`Mac15,12` = Air: stop), nothing of your
own, no installs, never touch the live helper, real folders, iCloud, the real server or `Sascha/notizbuch-zugang.txt`;
load check in `helfer.log` before booting the simulator and before xcodebuild; only simulator
`91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` by UDID; wait while another session's xcodebuild or simctl runs (check every 5
minutes, at most 30); never uninstall `de.beiglboeck.notizbuch`; `caffeinate -dimsu &`; links with
`xcrun simctl openurl $SIM "<link>"` and about 1.5 s between them; taps with your simulator tool (finger). No device,
no devicectl, no Release build, no package.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
REPO=$S/notizbuch-build            # fetch only
git -C $REPO fetch origin claude/project-thread-0t06nt
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); COMMIT=$(git -C $REPO rev-parse --short=7 FETCH_HEAD); echo "$NUM $COMMIT"
git -C $REPO merge-base --is-ancestor 0dcb425 FETCH_HEAD && echo "has 0dcb425"   # must print it
W=$(mktemp -d /tmp/bn-pencilpro2-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/pencilpro-1512/runde2 && mkdir -p $OUT
caffeinate -dimsu & echo $! > $W/caffeinate.pid
```

## 1. Debug build (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
grep -E "error:" $W/build-main.log | sort -u
grep -E "warning:" $W/build-main.log | grep -E "EditorView|StatusLine|PencilPro|TabsModel" | sort -u
```

Report every `error:` line verbatim. If the build fails: stop, do step 5 (cleanup), report the errors verbatim.

## 2. The app in the simulator

As step 2 of `rc-runde.md` (prefs backup, log stream into `$W/app.log` with `-Debug:` lines, install, remove
`menuCollapsed` and `pencilProSqueezed` from the prefs AFTER installing, launch), without copying a PDF.

## 3. Pencil Pro device (the simulator reports iPad16,4)

- 3a `notizbuch://debug/new`, `notizbuch://debug/tool?mode=pen&edit`, `notizbuch://debug/fingerlasso?ink`,
  `notizbuch://debug/tool?mode=pen`, `notizbuch://debug/status` → report the line (expected `Leiste an`, `Werkzeug
  pen`, `Pencil Pro ja (iPad16,4)`, `nur Uhr und Akku nein`). Screenshot `01-bar`: the toolbar ends with the share
  button (NO chevron, NO two diagonal arrows after it); top right of the top line a battery symbol (full, no percent),
  Wi-Fi left of it if connected. `notizbuch://debug/docs` → NB = the id of the new notebook.
- 3b Real tap on the battery symbol (top right) → wait 1 s → screenshot `02-hidden`, `notizbuch://debug/status` →
  expected `Leiste aus`, `nur Uhr und Akku ja`, `Werkzeug pen` (NOT eraser), `Hinweis -`. On the screenshot only the
  time (without date) top left and the battery top right.
- 3c Real tap on the battery again → wait 1 s → screenshot `03-back`, status → `Leiste an`, `nur Uhr und Akku nein`,
  `Werkzeug pen`. Toolbar, tab and date are back.
- 3d If a Wi-Fi symbol is shown: real tap on it → status `Leiste aus` (it acts like the battery), real tap on the
  battery → `Leiste an`. If there is no Wi-Fi symbol, say so.
- 3e Squeeze while hidden: real tap on the battery (hidden), `notizbuch://debug/status?tap=squeeze` → `Werkzeug lasso`,
  `Hinweis Lasso`; again → `Werkzeug pen`, `Hinweis Pen`. Then real tap on the time (top left) → wait 1.5 s →
  screenshot `04-library` (expected: the library). `notizbuch://debug/open?id=$NB` →
  screenshot `05-reopened` (toolbar visible), status → `Leiste an`.
- 3f Real tap on the date → status `Leiste aus`, `nur Uhr und Akku ja`; real tap on the battery → `Leiste an`.

## 4. Unchanged elsewhere

- 4a `notizbuch://debug/tool?pencilpro=0` → screenshot `10-no-pencilpro` (the two diagonal arrows are back at the
  right end of the toolbar; in the simulator NO battery symbol now, as before). `…/status?tap=device` → expected
  `Werkzeug eraser`, `Leiste an` (does not hide); again → `Werkzeug pen`.
- 4b Walter: `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`,
  `xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter`, `notizbuch://debug/open?id=$NB` →
  screenshot `11-walter` (no arrows, no chevron at the right end); `…/status?tap=device` → `Werkzeug eraser`, `Leiste
  an`; again → `Werkzeug pen`. Then terminate and launch normally, `notizbuch://debug/close`.

## 5. Cleanup (always)

As step 6 of `rc-runde.md` (stop log stream and caffeinate, terminate the app, restore the prefs, shut the simulator
down only if this round booted it, copy screenshots, `app.log` and the build error/warning lines to `$OUT`,
`rm -rf $W`).

## Report

Per step: done or failed, the Status-Debug lines, what the screenshots show (especially 01: the right end of the
toolbar and the top right corner; 02: what is left at the top), build errors verbatim, anything unexpected.

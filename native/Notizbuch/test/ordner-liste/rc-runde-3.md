# RC round 3 on the MacBook Pro: switching list ↔ tiles starts at the top

Branch `claude/project-thread-bk28ok` (commit given in the job, count 416) = round 2's 4912650 + one fix. Round 2
found: tiles at the top, open a folder, "All", then the list button → the list stood ~300 pt too deep (temp to
"Geteilt" out of sight). The scroll view kept its old position when its content switched between list and tiles. Now
switching (button or `debug/tiles`) scrolls to the very top: in the list to the first row (temp), in the tiles to the
first row of tiles. Nothing else changed (opening a folder and "All" as in round 2).

This round replaces the package of round 2: the package for Mathias' devices is built here, from this commit.

## Rules

Exactly the rules of `test/ordner-liste/rc-runde.md` (section "Rules", and through it `test/fotos/rc-runde.md` and
`test/vortrag/rc-runde.md`; read them in the checkout of this round's commit). No server is needed. Load check of the
live helper's helfer.log before the build and before booting; wait for other sessions' xcodebuild/simctl/devicectl.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
W=$(mktemp -d /tmp/bn-liste3-XXXX)
git -C $REPO fetch origin claude/project-thread-bk28ok
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM      # expected 416
git -C $REPO diff --stat 4912650 FETCH_HEAD                       # only LibraryView.swift and this file
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/ordner-liste-$NUM && mkdir -p $OUT
caffeinate -dimsu & echo $! > $W/caffeinate.pid
grep -c "scrollAfterLayoutToggle\|listAnchor" $N/Notizbuch/LibraryView.swift   # expected 6
```

## 1. Build (must)

As section 1 of `test/ordner-liste/rc-runde-2.md` (Debug, exit 0, every `error:` line verbatim, warnings of the listed
files). If it fails: stop, clean up (section 5), report.

## 2. Mathias' Debug app

As section 2 of `test/ordner-liste/rc-runde-2.md` (settings backup, log stream, install, launch, no setup link, then
`open settings?close`, `open close`, `open tiles?on=0`). `open X` = `xcrun simctl openurl $SIM "notizbuch://debug/X"`,
1–2 s after each, a space in a name as `%20`. Portrait.

## 3. Checks

- 3a Round 2's finding: tap the grid button (tiles; `open tiles?on=1`), make sure the tiles are at their top (swipe
  down if needed), tap the tile "Alpha" (on its name) → the folder opens; tap "All"; tap the list button
  (`open tiles?on=0`) → the list starts at the top: the row "temp" is the first row, directly under the title, nothing
  of the list hidden above → screenshot `t01-list-after-tiles-back` (report the first and last row you see). Do it a
  second time with the debug links only (`open tiles?on=1`, `open folder?name=Alpha`, `open folder`, `open tiles?on=0`)
  → same result (report).
- 3b The other way: `open emptyfolders?n=40`, `open folder?name=Zeta%20neu`, `open folder` → the list stands at its end
  ("Zeta neu" visible far down). Tap the grid button → the tiles start at their top (the row with temp first) →
  screenshot `t02-tiles-after-list-end`. Tap the list button → the list at its top, temp the first row → screenshot
  `t03-list-top`.
- 3c Round 2 still holds: `open folder?name=Zeta%20neu`, `open folder` (list at its end), tap the name "Zeta neu" → the
  folder opens with its notebook tile at the top → screenshot `t04-open-from-end`; tap "All" → the list again at its
  end with "Zeta neu" visible → screenshot `t05-all-back`.
- 3d Tidy up: `open emptyfolders?clear=1`, `open folders` → report both "Bibliothek-Debug" lines (no "Rolle …").

## 4. Package for Mathias' iPads and iPhone (Release, signed, NOT installed)

As section 4 of `test/ordner-liste/rc-runde-2.md` (= section 5 of `test/pencil-pro-menue/rc-runde.md` with
`PK=$S/notizbuch-patches/ordner-liste-$NUM`, `__PAKET__` → `ordner-liste-$NUM`, FETCH_HEAD still this round's commit,
load check first, never click a keychain window, report the three devices in the profile). Then mark round 2's package:
`echo "Ersetzt durch ordner-liste-$NUM (Umschalten Liste/Kacheln beginnt oben). Nicht installieren." > $S/notizbuch-patches/ordner-liste-415/ERSETZT.txt`
(change nothing else there).

## 5. Cleanup (always, also after a failure)

As section 5 of `test/ordner-liste/rc-runde-2.md` (log stream and caffeinate off, app terminated, settings back from
`$W/prefs-backup.plist`, logs and screenshots to `$OUT`, delete `$W` and this round's DerivedData, simulator as it was;
keep `$PK`).

## 6. Report

FETCH_HEAD, `$NUM`, the diff stat of section 0, the build result with every `error:` line, each of 3a–3d (✓ or what
differs, screenshot names, the first and last visible row for 3a and 3b, app.log lines), the package report of 4, and
`$OUT`; also save it as `$OUT/bericht.md`.

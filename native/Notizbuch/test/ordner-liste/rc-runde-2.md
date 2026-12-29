# RC round 2 on the MacBook Pro: the folder list together with "folders open at the top"

Branch `claude/project-thread-bk28ok` (commit given in the job, count 415) = round 1's commit e0c92c1 (folders as a
list, stars) merged with `claude/project-thread-g9b7c7` a2a1c62 (merge a24f86a, made in that thread) + a debug link.
The fix of g9b7c7 (28.12.: on the iPad Pro the folder "Stochastik lehramt latex" looked empty, all three documents were
on the device): the overview and an open folder share one scroll view; when it was scrolled far down, a folder with a
few documents opened at that position and its tiles lay out of sight above. Now:

- Opening a folder (tapping its row in the list, its tile, or `open folder?name=…`) always starts at the very top.
- "All" (back to the overview) scrolls to the row (list) or the tile (tile mode) of the folder you came from, centred
  if possible.
- New test link `debug/emptyfolders?n=40`: 40 empty folders "Rolle 01" … "Rolle 40" (only in this simulator's settings,
  so the prefs restore of the cleanup removes them); `debug/emptyfolders?clear=1` removes them at once.

This round replaces section 7 (package) of round 1: the package for Mathias' devices is built here, from this commit.

## Rules

Exactly the rules of `test/ordner-liste/rc-runde.md` (section "Rules", and through it `test/fotos/rc-runde.md` and
`test/vortrag/rc-runde.md`; read them in the checkout of this round's commit). No server is needed in this round: the
app keeps whatever server its settings had (sync errors don't matter here). Load check of the live helper's
helfer.log before the build and before booting; wait for other sessions' xcodebuild/simctl/devicectl.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
W=$(mktemp -d /tmp/bn-liste2-XXXX)
git -C $REPO fetch origin claude/project-thread-bk28ok
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM      # expected 415
git -C $REPO merge-base --is-ancestor a2a1c62 FETCH_HEAD && echo "g9b7c7 drin"
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/ordner-liste-$NUM && mkdir -p $OUT
caffeinate -dimsu & echo $! > $W/caffeinate.pid
grep -c "scrollAfterFolderChange\|emptyfolders" $N/Notizbuch/LibraryView.swift   # expected 8
```

## 1. Build (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
grep -hE "error:|warning:" $W/build-main.log | grep -E "LibraryView|FolderList|DocumentStore|SyncEngine|RemoteLibrary" | sort -u
```

Expected: exit 0 (report every `error:` line verbatim and the listed warnings). If it fails: stop, clean up (section
5), report. (Walter's edition and the decode test passed in round 1; the merge changes no edition code and no decoding.)

## 2. Mathias' Debug app

As section 3 of `test/vortrag/rc-runde.md` (back up its settings to `$W/prefs-backup.plist`, log stream into
`$W/app.log`, install, launch), but WITHOUT the setup link, and with the log predicate
`'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "Sterne")'`. Then
`open settings?close`, `open close`, `open tiles?on=0`. `open X` means `xcrun simctl openurl $SIM "notizbuch://debug/X"`;
give the app 1–2 s after each; write a space in a name as `%20`. Portrait orientation.

## 3. Open and back, in the list and in the tiles

- 3a A long list: `open emptyfolders?n=40` (app.log: "emptyfolders, jetzt <n> Ordner", report n). A folder with one
  document at the end of the list: `open folder?name=Zz%20Unten`, `open new`, `open close`. Now the folder "Zz Unten"
  is open (its notebook as a tile). Then `open folder` (= back) → the list, scrolled down so that the row "Zz Unten" is
  visible (it is the last row, so the list's end shows) → screenshot `r01-back-to-last-row`. Report the first and the
  last row you see.
- 3b The case of 28.12.: with the list still scrolled to its end, tap the NAME in the row "Zz Unten" → the folder opens
  and its notebook tile is visible right away at the top, under the toolbar (not an empty screen, no swiping) →
  screenshot `r02-open-from-the-end`.
- 3c Tap "All" at the top left → the list, again at its end with "Zz Unten" visible → screenshot `r03-all-back`.
- 3d The middle of the list: `open folder?name=Rolle%2020`, then tap "All" → the list scrolled so that "Rolle 20" stands
  roughly in the middle of the screen → screenshot `r04-back-to-middle` (report the first and last row you see).
- 3e If your tool can swipe in the simulator: swipe the list to its very top, then down again to its end; tap the row
  "Zz Unten" (name) → its tile visible at the top → screenshot `r05-after-swiping`; tap "All". Otherwise skip.
- 3f Tiles: tap the grid button at the top left (`open tiles?on=1`). `open folder?name=Zz%20Unten`, `open folder` → the
  tiles, scrolled so that the tile "Zz Unten" is visible → screenshot `r06-tiles-back`. Tap that tile (on its name,
  not on its star) → the folder opens with its notebook tile at the top → screenshot `r07-tiles-open`. Tap "All" →
  the tile "Zz Unten" visible again → screenshot `r08-tiles-all`. Back to the list with the button (`open tiles?on=0`).
- 3g Stars still work: tap the star in the row "Rolle 05" (`open favorite?name=Rolle%2005&on=1`) → "Rolle 05" moves into
  the white block at the top, star filled orange → screenshot `r09-star`. Then `open favorite?name=Rolle%2005&on=0`.
- 3h Tidy up in the app: `open emptyfolders?clear=1`, `open deletefolder?name=Zz%20Unten`, `open commit`,
  `open folders` → report both "Bibliothek-Debug" lines (no "Rolle …", no "Zz Unten").

## 4. Package for Mathias' iPads and iPhone (Release, signed, NOT installed)

Exactly section 5 of `test/pencil-pro-menue/rc-runde.md` (read it in the checkout), with
`COMMIT=$(git -C $REPO rev-parse --short=7 FETCH_HEAD)`,
`DATE=$(git -C $REPO log -1 --format=%cd --date=format-local:'%d.%m.%Y %H:%M' FETCH_HEAD)`,
`PK=$S/notizbuch-patches/ordner-liste-$NUM` and `__PAKET__` → `ordner-liste-$NUM` in the sed. FETCH_HEAD must still be
this round's commit (re-run the fetch of section 0 if unsure). Load check first. Never click a keychain window: if
codesign or xcodebuild hangs at one, stop your process and report. Report whether the profile contains the iPad Pro
(`00008132-001439343C45001C`), the iPad mini (`00008020-001D70D62246002E`) and the iPhone (`00008150-001645A61E08401C`).
If round 1 left a package `$S/notizbuch-patches/ordner-liste-412`, mark it:
`echo "Ersetzt durch ordner-liste-$NUM (enthält auch g9b7c7). Nicht installieren." > $S/notizbuch-patches/ordner-liste-412/ERSETZT.txt`
(change nothing else there).

## 5. Cleanup (always, also after a failure)

```sh
kill $(cat $W/logstream.pid) $(cat $W/caffeinate.pid) 2>/dev/null
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
cp $W/prefs-backup.plist "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"   # settings as before (no Rolle folders)
cp $W/app.log $W/*.log $OUT/ 2>/dev/null
```

Copy the screenshots to `$OUT`, then delete `$W` and this round's DerivedData. Leave the simulator as it was (shut
down if it was off). Keep `$PK`.

## 6. Report

FETCH_HEAD, `$NUM`, "g9b7c7 drin", the build result with every `error:` line, each of 3a–3h (✓ or what differs, with
screenshot names, app.log lines and what you see on them, for 3a, 3d and 3f the first and last visible row or tile),
the package report of 4, and `$OUT`; also save it as `$OUT/bericht.md`.

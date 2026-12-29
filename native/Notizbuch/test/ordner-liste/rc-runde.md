# RC round on the MacBook Pro: folders as a list, stars on folders (wish of 29.12.)

Branch `claude/project-thread-bk28ok` (commit given in the job, or newer) = `claude/project-thread-02kf67` (photos, 411)
+ this change. Mathias' words: a switchable mode that shows the folders as a list, rows so compact that as many as
possible fit, the list as the default; a star on every folder to tap, starred folders stand at the top.

New in the app (both editions):

- Top level of the library: folders as a **list** by default, one row per folder (height 38 pt): star, the folder's
  sign in its colour (grey folder, blue folder with sparkles = project, green cloud = iCloud project, clock = temp),
  name, on the right small "Shared with …"/"From …"/"kept 2 weeks" and the number of documents. Starred folders come
  first in a white block of their own, the others in a second block below (temp first, then by name). Documents without
  a folder stay below the list as tiles.
- A new toolbar button at the top left (after the gear, on the iPad after the Lernwörter book): `square.grid.2x2`
  in list mode (→ tiles), `list.bullet` in tile mode (→ list). Remembered per device (`foldersAsTiles`).
- Tiles: a star in a white circle at the top left of every folder tile; starred tiles first.
- Long press on a folder: first item "Add to Favorites" / "Remove from Favorites"; temp now has a menu with only that.
- Stars sync per account through the server (`server/src/favoriten.js`, `GET/PUT /api/favoriten`, field `favoriten` in
  the apps' library). With an older server (the live one now) the stars stay on the device and go up as soon as the
  server knows them. Rename takes the star along; Dissolve and Delete (once final) remove it.
- app.log: "Sterne-Debug: <n> hinauf, am Server <k> mit Stern: …" after each upload; `debug/folders` also logs
  "Bibliothek-Debug: Sterne … · noch hinauf … · Liste|Kacheln". Test links: `debug/favorite?name=<folder>&on=1|0`,
  `debug/tiles?on=1|0`.

## Rules

Exactly the rules of `test/fotos/rc-runde.md` (section "Rules", and through it `test/vortrag/rc-runde.md`; read them in
the checkout). In short: only this MacBook Pro; no code changes of your own, no installs of software; never touch the
live helper, the real server (*.workers.dev), iCloud Drive or real project folders; never read, print or copy
`Sascha/notizbuch-zugang.txt`; never uninstall `de.beiglboeck.notizbuch`; never hand simctl a file under ~/Documents;
never answer a keychain window or a macOS dialog; no install on real devices, no archive, no upload, no deploy.
Simulator A only (by UDID), wait for other sessions' xcodebuild/simctl, load check of the live helper's helfer.log
before the first build and before booting. Do not boot any other simulator. Only tap and type in the simulator; if your
tool can't tap somewhere, use the debug link given in brackets.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
W=$(mktemp -d /tmp/bn-liste-XXXX)
# the server that is live now (no stars): 99xvsb (its server = cf56955, deployed 20.12.)
git -C $REPO fetch origin claude/project-thread-99xvsb && OLD=$(git -C $REPO rev-parse FETCH_HEAD)
mkdir -p $W/old && git -C $REPO archive $OLD native/Notizbuch/server | tar -x -C $W/old
# this round's branch
git -C $REPO fetch origin claude/project-thread-bk28ok
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/ordner-liste-$NUM && mkdir -p $OUT
caffeinate -dimsu & echo $! > $W/caffeinate.pid
grep -c favoritenRoute $N/server/src/index.js $W/old/native/Notizbuch/server/src/index.js   # expected 1 and 0
```

## 1. Builds and the decode test (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
cd $N && BN_NUMBER=$NUM ./build-walter.sh simulator $SIM > $W/build-walter-sim.log 2>&1; echo "exit $?"
grep -hE "error:|warning:" $W/build-main.log $W/build-walter-sim.log \
  | grep -E "LibraryView|FolderList|DocumentStore|SyncEngine|RemoteLibrary" | sort -u
cd $N && swiftc -O Notizbuch/RemoteLibrary.swift test/bibliothek/main.swift -o $W/bibliothek-test && $W/bibliothek-test test/bibliothek | tail -12
```

Expected: both builds exit 0 (report every `error:` line verbatim and the listed warnings); the decode test ends with
"alle richtig" (the new section "Sterne an Ordnern" has 6 lines). If a build fails: stop, clean up (section 8), report.

## 2. Two local servers: the old one (as live now) and the new one

```sh
for d in $W/old/native/Notizbuch/server $N/server; do ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules $d/node_modules; done
lsof -iTCP:8793 -sTCP:LISTEN; lsof -iTCP:8794 -sTCP:LISTEN     # both must be empty (else other ports, adapt BN/BO)
(cd $W/old/native/Notizbuch/server && PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8794 --var SECRET:testkey --persist-to $W/persist-old > $W/wrangler-old.log 2>&1 & echo $! > $W/wrangler-old.pid)
(cd $N/server && PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8793 --var SECRET:testkey --persist-to $W/persist-new > $W/wrangler-new.log 2>&1 & echo $! > $W/wrangler-new.pid)
BO=http://127.0.0.1:8794; BN=http://127.0.0.1:8793; H="Authorization: Bearer testkey"
# wait (max 2 min each) until both answer with JSON:
curl -s -H "$H" $BO/api/library | head -c 120; echo; curl -s -H "$H" $BN/api/library | head -c 120; echo
curl -s -o /dev/null -w "%{http_code}\n" -H "$H" $BO/api/favoriten   # old: 404
curl -s -H "$H" $BN/api/favoriten                                     # new: {"favoriten":[]}
```

## 3. Mathias' Debug app on the OLD server

As section 3 of `test/vortrag/rc-runde.md` (back up its settings, log stream, install, launch, setup link, tap
Open/Apply, `open settings?close`), with the setup link `notizbuch://setup?url=$BO&key=testkey` and this log predicate:
`'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "Sterne")'`.
`open X` below means `xcrun simctl openurl $SIM "notizbuch://debug/X"`; give the app 1–2 s after each. Portrait
orientation.

## 4. The list, stars with the old server

- 4a `open close`, `open folder` (top level) → screenshot `l01-list`. Expected: folders as compact rows in one white
  block (no stars filled), temp first with the clock and "kept 2 weeks", project folders blue with sparkles (if the
  simulator library has any), documents without a folder as tiles below. Report: how many folder rows the screen shows
  at once, and how many folders there are in total (`open folders` → app.log line).
- 4b Test folders (each gets a notebook): for X in Alpha Beta Zeta: `open folder?name=X`, `open new`, `open close`;
  then `open folder` → screenshot `l02-test-folders`: Alpha, Beta, Zeta are rows with 1 document each.
- 4c Tap the star at the left of the Zeta row (`open favorite?name=Zeta&on=1`) → Zeta moves to a block of its own at
  the top, its star filled orange → screenshot `l03-zeta-star`. Wait 25 s. app.log: NO "Sterne-Debug: … hinauf" line,
  NO "Sterne nicht hinauf" error (the old server is never asked); `open folders` → "Sterne Zeta · noch hinauf zeta".
  `grep -c "Unbekannte Adresse" $W/wrangler-old.log` → report (expected 0).

## 5. The same app on the NEW server

Setup link `notizbuch://setup?url=$BN&key=testkey` → Open/Apply → `open settings?close`. Wait 25 s.

- 5a app.log: "Sterne-Debug: 1 hinauf, am Server 1 mit Stern: Zeta"; `curl -s -H "$H" $BN/api/favoriten` → Zeta
  `an: true`. Screenshot `l04-new-server` (Zeta still on top).
- 5b Tap the star of Beta → favorites block: Beta, Zeta (in this order) → screenshot `l05-two-stars`. Within a few
  seconds "Sterne-Debug: 1 hinauf, am Server 2 mit Stern: Beta | Zeta"; curl shows both.
- 5c Tap the NAME of the Zeta row (not the star) → folder Zeta opens (title "Zeta", its notebook) → screenshot
  `l06-open-zeta` → back with "All" at the top left.
- 5d Long press the Alpha row (~1 s) → menu with "Add to Favorites" first, then Rename Folder, Make iCloud Project,
  Share with …, Dissolve Folder, Delete Folder → screenshot `l07-menu` → tap "Add to Favorites" → Alpha joins the top
  block (Alpha, Beta, Zeta). Long press the temp row → a menu with only "Add to Favorites" → screenshot
  `l08-temp-menu` → tap outside (no change).
- 5e Tap the new grid button at the top left (`open tiles?on=1`) → tiles; every folder tile has a star at the top left
  (filled for Alpha, Beta, Zeta, which come first) → screenshot `l09-tiles`. Tap the star ON the Beta tile → Beta
  loses it and moves back among the others; the tile does NOT open → screenshot `l10-tiles-unstar`. Tap the button
  again (now a list icon; `open tiles?on=0`) → list → screenshot `l11-list-again`.
- 5f `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`, launch again, `open close` → still the list, stars Alpha and
  Zeta → screenshot `l12-relaunch`.
- 5g Another device changes stars (as the server would get it):
  `T=$(( $(date +%s) * 1000 + 1000 )); curl -s -X PUT -H "$H" -H "content-type: application/json" -d "{\"favoriten\":[{\"ordner\":\"Alpha\",\"an\":false,\"t\":$T},{\"ordner\":\"Beta\",\"an\":true,\"t\":$T}]}" $BN/api/favoriten`
  → within ~25 s the app shows Beta and Zeta on top, Alpha back among the others → screenshot `l13-from-server`;
  `open folders` → report both lines.
- 5h Rename: long press Zeta → Rename Folder → clear the field, type `Zeta neu`, OK → "Zeta neu" stays in the top block
  → screenshot `l14-renamed`. curl: `Zeta` with `an: false` and `Zeta neu` with `an: true`.
- 5i Delete with Undo: `open deletefolder?name=Beta` → Beta gone, "Undo" at the bottom; `open undo` → Beta back WITH
  its star. Then `open deletefolder?name=Beta`, `open commit` → gone; after ~5 s curl: `Beta` with `an: false`.
- 5j If your tool can rotate the simulator: landscape → screenshot `l15-landscape` (report the visible rows), back to
  portrait. Otherwise skip.

## 6. Walter's edition (look only)

`xcrun simctl terminate $SIM de.beiglboeck.notizbuch`, `xcrun simctl launch $SIM de.beiglboeck.notizbuch
-BNEditionOverride walter`, `open close`, `open folder` → screenshot `w01-walter-list` (the list with stars and the
toggle button; no Lernwörter book). Then terminate and launch again without the override.

## 7. Package for Mathias' iPads and iPhone (Release, signed, NOT installed)

Exactly section 5 of `test/pencil-pro-menue/rc-runde.md` (read it in the checkout), with
`COMMIT=$(git -C $REPO rev-parse --short=7 FETCH_HEAD)`,
`DATE=$(git -C $REPO log -1 --format=%cd --date=format-local:'%d.%m.%Y %H:%M' FETCH_HEAD)`,
`PK=$S/notizbuch-patches/ordner-liste-$NUM` and `__PAKET__` → `ordner-liste-$NUM` in the sed. FETCH_HEAD must still be
this round's commit (re-run the fetch of section 0 if unsure). Load check first. Never click a keychain window: if
codesign or xcodebuild hangs at one, stop your process and report. Report whether the profile contains the iPad Pro
(`00008132-001439343C45001C`), the iPad mini (`00008020-001D70D62246002E`) and the iPhone (`00008150-001645A61E08401C`).

## 8. Cleanup (always, also after a failure)

```sh
kill $(cat $W/wrangler-old.pid) $(cat $W/wrangler-new.pid) $(cat $W/logstream.pid) $(cat $W/caffeinate.pid) 2>/dev/null
pkill -f "persist-to $W/"; sleep 2; lsof -iTCP:8793 -sTCP:LISTEN; lsof -iTCP:8794 -sTCP:LISTEN   # both empty
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
cp $W/prefs-backup.plist "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"   # its settings as before (server, stars, list)
cp $W/app.log $W/*.log $OUT/ 2>/dev/null
```

The test folders may stay in the simulator's library. Copy the screenshots and the build error/warning lines to `$OUT`,
then delete `$W` and this round's DerivedData. Leave the simulator as it was (shut down if it was off). Keep `$PK`.

## 9. Report

FETCH_HEAD, `$NUM`, both build results with every `error:` line, the decode test's last lines, each of 4a–6 (✓ or what
differs, with screenshot names, app.log and curl lines and what you see on them), the visible row count of 4a (and
5j), the package report of 7, and `$OUT`; also save it as `$OUT/bericht.md`.

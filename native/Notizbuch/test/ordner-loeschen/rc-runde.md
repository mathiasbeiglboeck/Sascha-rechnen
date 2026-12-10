# RC round on the MacBook Pro: “Delete Folder” (11.12.)

Branch `claude/project-thread-wulmti`. New in the app: long press on a folder in the library → **Delete Folder**. The
folder and all its documents disappear at once, no question asked; a bar at the bottom offers **Undo** for 10 seconds.

- An ordinary folder: after the 10 s its documents get deleted (tombstones, like deleting a document).
- A project folder (the Mac reports it): the app only sends `POST /api/projekte/<folder>/loeschen` and hides the folder.
  The helper backs up every document of the folder into `<project>/.notizbuch/geloescht-<time>/` (one JSON per
  document with entry, strokes, answers; the PDF when it is not made from a .tex), then sets the folder aside: an
  iCloud project's folder goes from `<icloud>/Claude icloud/Notizbuch/<Name>` to `<icloud>/Claude icloud/Notizbuch
  gelöscht/<Name> (<time>)` and its Mac copy from `<icloudProjekte>/<Name>` to `<icloudProjekte> gelöscht/<Name>
  (<time>)`; any other project folder stays where it is and only its `notizbuch.json` is renamed to `notizbuch
  (gelöscht <time>).json`. Only then it deletes the documents. If the helper fails, the folder comes back in the app
  with a notice.

Everything runs against a throwaway local server (wrangler dev, port **8796**) and the test helper of the gaps round
(`test/luecken/sim-helfer.mjs`, everything in a throwaway folder). Nothing touches the real server, the live helper,
real folders or iCloud Drive.

## Rules

- Only on the MacBook Pro. If `sysctl -n hw.model` prints `Mac15,12` (the Air): do nothing, report that.
- No changes of your own to the app or any code, no builds besides the ones below, nothing installed (brew, npm
  install, installers, curl | bash). `npx wrangler` only from the symlinked node_modules. No app changes or builds of
  your own on Mathias' messages: only this job.
- Never touch: the live helper (`~/Library/Application Support/BetterNotes-Helfer`, its launchd job), real project
  folders (`~/Documents/ClaudeCode/*` except the checkout's `git fetch` and `Sascha/notizbuch-patches/ordner-loeschen-*`),
  iCloud Drive, the real server (`*.workers.dev`), `Sascha/notizbuch-zugang.txt` (secret: never read, print or copy).
  No device (no `devicectl`). Never `git checkout/reset/pull/merge` in `Sascha/notizbuch-build` (fetch only).
- Another thread runs helper tests on this Mac with its own server on port 8795: leave port 8795 and its processes
  alone.
- Load: before booting the simulator and before each xcodebuild, read `helfer.log` of the live helper (read only).
  Lernwort lines in the last 10 minutes → Sascha is practising: wait 10 minutes and check again.
- Simulator: only `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` (iPad Pro 11-inch M4), always by UDID, never `booted`. Before
  using it: `pgrep -fl xcodebuild; pgrep -fl simctl`. If another session's xcodebuild or simctl runs (a bare
  `log stream` does not count), wait: check every 5 minutes, at most 30 minutes, then report. Don't touch other apps,
  servers or dialogs that aren't from this round. Never uninstall `de.beiglboeck.notizbuch`.
- Keep the Mac awake: `caffeinate -dimsu &` (kill it at the end).
- Screenshots: `xcrun simctl io $SIM screenshot $OUT/<name>.png`. Report hosts/ports of servers only, never keys.
- All `notizbuch://…` links: `xcrun simctl openurl $SIM "<link>"`, then about 1.5 s before the next one (spaces in
  names as `%20`). App log lines come from `$W/app.log` (step 3).

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only
git -C $REPO fetch origin claude/project-thread-wulmti
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD)
COMMIT=$(git -C $REPO rev-parse --short=7 FETCH_HEAD)
DATE=$(git -C $REPO log -1 --format=%cd --date=format-local:'%d.%m.%Y %H:%M' FETCH_HEAD)
echo "$NUM $COMMIT $DATE"          # report
git -C $REPO merge-base --is-ancestor 3b00046 FETCH_HEAD && echo "has 3b00046"   # must print it
W=$(mktemp -d /tmp/bn-ordner-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/ordner-loeschen-1211 && mkdir -p $OUT
caffeinate -dimsu &
```

## 1. Debug build for the simulator (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
grep -E "error:|warning:" $W/build-main.log | grep -E "DocumentStore|LibraryView|SyncEngine|TabsModel" | sort -u
```

Report every `error:` line verbatim (file:line: message) and the warnings from these four files. If the build fails:
stop here, do step 11 (cleanup) and report.

## 2. Local server and test helper

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8796 -sTCP:LISTEN       # must be empty (else take 8797 and adapt B everywhere)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8796 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
B=http://127.0.0.1:8796; H="Authorization: Bearer testkey"; J="content-type: application/json"
# wait until this answers with JSON:
curl -s -H "$H" $B/api/library | head -c 200
BASE=$B KEY=testkey PATH=$NODEBIN:$PATH $NODEBIN/node $N/test/luecken/sim-helfer.mjs /Library/TeX/texbin > $W/sim-helfer.json 2> $W/sim-helfer.err &
# wait (max 4 min) for a line {"doc":"…","ordner":"Gaps",…,"tmp":"…","log":"…"} in $W/sim-helfer.json
TEX=…        # its doc
T=…          # its tmp folder
mkdir -p "$T/icloud-drive"    # the test helper's “iCloud Drive” (iCloud projects need it)
```

Helpers for later:

```sh
entry() { curl -s -H "$H" "$B/api/library?alle=1" | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s).docs.find(x=>x.id===process.argv[1]);console.log(d?JSON.stringify({title:d.title,folder:d.folder,kind:d.kind,deleted:d.deleted,strokeSeq:d.strokeSeq}):"not on the server")})' $1; }
projects() { curl -s -H "$H" $B/api/projekte | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log("projects:",r.projekte.map(p=>p.ordner+(p.icloud?" (icloud)":"")).join(", ")||"-");for(const o of r.ops.filter(o=>o.kind==="loeschen"||o.kind==="anlegen"))console.log("op",o.kind,o.ordner,o.status,o.meldung||"")})'; }
applib() { curl -s -H "$H" $B/api/library | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{console.log(JSON.stringify(JSON.parse(s).projekte))})'; }
```

## 3. The app in the simulator

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check): xcrun simctl boot $SIM
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:")' > $W/app.log 2>&1 &
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data); P="$C/Library/Preferences/de.beiglboeck.notizbuch.plist"
xcrun simctl launch $SIM de.beiglboeck.notizbuch
xcrun simctl openurl $SIM "notizbuch://setup?url=http://127.0.0.1:8796&key=testkey"
```

If iPadOS asks “Open in …?”, tap Open. In the app's alert tap **Apply**; the settings open. Close them with
`notizbuch://debug/settings?close`, then `notizbuch://debug/folder` (top level).

## 4. Test data

- 4a A notebook with ink: `notizbuch://debug/new`, `notizbuch://debug/tool?mode=pen&edit`,
  `notizbuch://debug/fingerlasso?ink`, `notizbuch://debug/fingerlasso?off`, wait 5 s, `notizbuch://debug/close`.
  `notizbuch://debug/docs` → NB = the id of the new “Notes …” notebook (report its line).
- 4b An ordinary folder with two documents: `notizbuch://debug/copy?id=$NB&folder=Delete%20Me` twice → report both
  „Bibliothek-Debug: copy …“ lines (D1, D2). Open D1 in a tab and go back: `notizbuch://debug/open?id=<D1>`, 2 s,
  `notizbuch://debug/close`.
- 4c The project folder “Gaps” (test helper, classic project with main.tex = TEX): add ink to TEX like in 4a
  (`debug/open?id=$TEX`, tool, fingerlasso?ink, fingerlasso?off, 5 s, close) and copy NB into it:
  `notizbuch://debug/copy?id=$NB&folder=Gaps` → G1.
- 4d An iCloud project: `curl -s -X POST -H "$H" "$B/api/projekte/Cloud%20Probe/anlegen"`; wait until `projects`
  lists “Cloud Probe (icloud)” (max 60 s), then `ls "$T/icloud-drive/Claude icloud/Notizbuch/Cloud Probe" "$T/icloud-lokal/Cloud Probe"`.
  Then `notizbuch://debug/copy?id=$NB&folder=Cloud%20Probe` → K1.
- 4e The same for a second iCloud project “Fail Probe” → F1 (`.../Fail%20Probe/anlegen`, copy NB into it).
- 4f Wait 30 s (library sync). `notizbuch://debug/folder` → screenshot `00-library`. `notizbuch://debug/folders` →
  report the „Bibliothek-Debug: folders …“ line. `entry` for D1, D2, G1, K1, F1, TEX → report (all on the server,
  not deleted). `projects` → report.

## 5. Ordinary folder: Undo, then for real

- 5a `notizbuch://debug/deletefolder?name=Delete%20Me` → at once screenshot `10-deleted` (no “Delete Me” card; bar at
  the bottom “Folder “Delete Me” and 2 documents deleted” with Undo). Report the „Bibliothek-Debug: deletefolder …“
  line and whether a “Back to …”/tabs control still shows D1.
- 5b `notizbuch://debug/undo` → screenshot `11-undone` (card back with 2 documents; the D1 tab back). Report the line.
- 5c `notizbuch://debug/deletefolder?name=Delete%20Me` again, then wait 15 s WITHOUT any link (the 10 s must run out),
  screenshot `12-gone` (no bar any more). `notizbuch://debug/folders` and `notizbuch://debug/docs` → report (Delete Me
  and D1, D2 gone).
- 5d Wait 25 s. `entry <D1>`, `entry <D2>` → both `deleted: true` on the server, `entry $NB` → not deleted.

## 6. Classic project folder “Gaps”

- 6a `notizbuch://debug/deletefolder?name=Gaps`, screenshot `20-gaps-deleted`, then `notizbuch://debug/commit` (no
  waiting) and at once `notizbuch://debug/folders` → report (Gaps must not be in “folders”; it shows under “wird
  gelöscht” or “Auftrag offen”).
- 6b Wait 40 s. `projects` → report (op loeschen Gaps erledigt with its message; Gaps no longer a project).
  `entry $TEX`, `entry <G1>` → both deleted.
- 6c On disk (test helper's folder): `ls -la "$T/ClaudeCode/Gap Probe"` (main.tex still there, no `notizbuch.json`,
  a `notizbuch (gelöscht <time>).json`), `ls -la "$T/ClaudeCode/Gap Probe/.notizbuch/"geloescht-*` (expected: one
  JSON per document, for main only a JSON, no PDF), and for the JSON of G1:
  `$NODEBIN/node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1]));console.log(j.eintrag.title,j.eintrag.folder,j.striche.length)' "<that file>"`
  → its stroke count equals NB's (4a).
- 6d `notizbuch://debug/folders`, `notizbuch://debug/docs` → report (no Gaps, no TEX, no G1). Screenshot `21-library`.
- 6e `grep -E "Projekt|gelöscht|loeschen" "<log of the sim-helfer JSON line>" | tail -n 20` → report.

## 7. iCloud project “Cloud Probe”

- 7a `notizbuch://debug/deletefolder?name=Cloud%20Probe`, `notizbuch://debug/commit`, wait 40 s.
- 7b `projects` → op erledigt, no Cloud Probe. `entry <K1>` → deleted.
- 7c `ls "$T/icloud-drive/Claude icloud/Notizbuch/"` (no Cloud Probe), `ls "$T/icloud-drive/Claude icloud/Notizbuch gelöscht/"`
  (a “Cloud Probe (<time>)” with CLAUDE.md), `ls "$T/icloud-lokal"` (no Cloud Probe), `ls -la "$T/icloud-lokal gelöscht/"*`
  (a “Cloud Probe (<time>)” with notizbuch.json and `.notizbuch/geloescht-*` holding K1's JSON). Report.
- 7d Wait another 40 s (the helper adopts new iCloud folders every 30 s): `projects` → Cloud Probe must not be back.

## 8. A deletion the Mac can't do: the folder comes back with a notice

- 8a `chmod 555 "$T/icloud-lokal gelöscht"` (the Mac copy can't be moved there now).
- 8b `notizbuch://debug/deletefolder?name=Fail%20Probe`, `notizbuch://debug/commit`. Take screenshots `30-fail-1`,
  `30-fail-2`, … every 5 s for 45 s. Expected: Fail Probe disappears, then comes back with a notice at the bottom
  ““Fail Probe” was not deleted on the Mac: Kein Zugriff …. It's back with its documents.”
- 8c `projects` (op loeschen Fail Probe “fehler” with the message; Fail Probe still a project), `applib` (Fail Probe
  with `loeschenFehler`), `entry <F1>` (not deleted), `ls "$T/icloud-drive/Claude icloud/Notizbuch/"` (Fail Probe
  still there: the iCloud move was undone), `ls "$T/icloud-lokal"` (Fail Probe still there). Report.
- 8d `chmod 755 "$T/icloud-lokal gelöscht"`.

## 9. The real context menu

`notizbuch://debug/copy?id=$NB&folder=Menu%20Test`, `notizbuch://debug/folder` (top level). With the simulator tool,
press and hold about 1.5 s on the card “Menu Test” → screenshot `40-context-menu` (expected: Rename Folder, Make iCloud
Project, Share with …, Dissolve Folder, Delete Folder). Tap “Delete Folder” → screenshot `41-deleted` (bar with Undo).
Tap “Undo” → screenshot `42-undone` (Menu Test back). If the tool can't hold a press, say so and go on. Also press
and hold on “temp” → screenshot `43-temp` (no menu or no Delete Folder).

## 10. Package for the iPads (Release, signed, NOT installed)

Load check first. Then:

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Release -destination 'generic/platform=iOS' \
  -allowProvisioningUpdates DEVELOPMENT_TEAM=R5W5PMUZKF CODE_SIGN_STYLE=Automatic \
  PRODUCT_BUNDLE_IDENTIFIER=de.beiglboeck.notizbuch.R5W5PMUZKF MARKETING_VERSION=$NUM CURRENT_PROJECT_VERSION=$NUM \
  SYMROOT=$W/rel build > $W/build-release.log 2>&1; echo "exit $?"
APP=$W/rel/Release-iphoneos/Notizbuch.app
codesign -d --entitlements - --xml "$APP" > $W/ent.plist 2>/dev/null || codesign -d --entitlements :- "$APP" > $W/ent.plist
plutil -lint $W/ent.plist
codesign -d --extract-certificates=$W/cert "$APP" && SHA=$(shasum -a 1 $W/cert0 | awk '{print toupper($1)}')
security find-identity -v -p codesigning | grep -c "$SHA"     # must be 1
plutil -insert BNCommit -string "$COMMIT" "$APP/Info.plist"
plutil -insert BNDate -string "$DATE" "$APP/Info.plist"
codesign -f -s "$SHA" --entitlements $W/ent.plist "$APP"
codesign --verify --deep --strict "$APP"; echo "verify $?"
codesign -d --entitlements - "$APP" 2>&1 | grep -oE "application-identifier|team-identifier|get-task-allow|keychain-access-groups|[a-z.-]*icloud[a-z.-]*|aps-environment" | sort -u
plutil -extract CFBundleIdentifier raw "$APP/Info.plist"; plutil -extract CFBundleShortVersionString raw "$APP/Info.plist"; plutil -extract BNCommit raw "$APP/Info.plist"
PK=$S/notizbuch-patches/ordner-loeschen-$NUM && mkdir -p $PK
(cd $W/rel/Release-iphoneos && ditto -c -k --keepParent Notizbuch.app $PK/Notizbuch-$NUM.zip)
sed -e "s/__NUMMER__/$NUM/g" -e "s/__PAKET__/ordner-loeschen-$NUM/g" $N/ipad-installieren.sh > $PK/ipad-installieren.sh
grep -c "__" $PK/ipad-installieren.sh      # must be 0
zsh -n $PK/ipad-installieren.sh; echo "syntax $?"
ls -la $PK
```

Report: exit codes, verify, the entitlement keys found (expected only application-identifier, team-identifier,
get-task-allow, maybe keychain-access-groups), bundle id, version, BNCommit, the package listing. If the Release build
or signing fails: report verbatim, don't try other ways.

## 11. Cleanup (always, also after a failure)

- `chmod 755 "$T/icloud-lokal gelöscht"` if it exists.
- Stop the test helper (`kill -TERM` of the sim-helfer node process; it stops its helper), wrangler on 8796
  (`kill -TERM`, then `lsof -iTCP:8796 -sTCP:LISTEN` empty), the `log stream`, caffeinate. Not the processes on 8795.
- `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`; settings back: if `$W/prefs-backup.plist` exists copy it
  back to `$P`, else `plutil -remove syncURL "$P"; plutil -remove syncKey "$P"`.
- If this round booted the simulator: `xcrun simctl shutdown $SIM`.
- Copy to `$OUT`: screenshots, `app.log`, error/warning lines of both build logs, `sim-helfer.err`, the test helper's
  log, last 50 lines of `wrangler.log`, and `ls -laR` of `$T/ClaudeCode/Gap Probe/.notizbuch`, `$T/icloud-drive`,
  `$T/icloud-lokal gelöscht`. Then `rm -rf $W` and the test helper's `tmp` folder. Keep `$PK`.

## Report

Per step: done or failed, the values and log lines asked for, screenshot names and what you see on them; build
errors verbatim; anything unexpected with its log lines.

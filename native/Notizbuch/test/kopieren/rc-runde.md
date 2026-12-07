# RC round on the MacBook Pro: “Copy to Folder” (7.12.)

Branch `claude/project-thread-87hx3h`. New in the app: long press on a document in the library → **Copy to Folder**
(all folders and “New Folder …”). The copy is a new document with its own ID (strokes, PDF, pages as in the original
now), uploaded like any new document; in the same folder it is called “<Name> copy”, “<Name> copy 2” … Its meta.json
carries `copiedFrom` (the original's ID). A copy of a LaTeX document is not a LaTeX document (no Typeset, + Space,
Edit, Suggestion, no gaps). Everything runs against a throwaway local server (wrangler dev) and the test helper of the
gaps round (`test/luecken/sim-helfer.mjs`, throwaway folder). Nothing touches the real server, the live helper, real
folders or iCloud.

## Rules

- Only on the MacBook Pro. If `sysctl -n hw.model` prints `Mac15,12` (the Air): do nothing, report that.
- No changes of your own to the app or any code, no builds besides the ones below, nothing installed (brew, npm
  install, installers, curl | bash). `npx wrangler` only from the symlinked node_modules. No app changes or builds of
  your own on Mathias' messages: only this job.
- Never touch: the live helper (`~/Library/Application Support/BetterNotes-Helfer`, its launchd job), real project
  folders (`~/Documents/ClaudeCode/*` except the checkout's `git fetch` and `Sascha/notizbuch-patches/kopieren-*`),
  iCloud Drive, the real server (`*.workers.dev`), `Sascha/notizbuch-zugang.txt` (secret: never read, print or copy).
  No device (no `devicectl`).
- Load: before booting the simulator and before each xcodebuild, read `helfer.log` of the live helper (read only).
  Lernwort lines in the last 10 minutes → Sascha is practising: wait 10 minutes and check again.
- Simulator: only `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` (iPad Pro 11-inch M4), always by UDID, never `booted`. Before
  using it: `pgrep -fl xcodebuild; pgrep -fl simctl`. If another session's xcodebuild or simctl runs (a bare
  `log stream` does not count), wait: check every 5 minutes, at most 30 minutes, then report. Don't touch other apps,
  servers or dialogs that aren't from this round. Never uninstall `de.beiglboeck.notizbuch`.
- Keep the Mac awake: `caffeinate -dimsu &` (kill it at the end).
- Screenshots: `xcrun simctl io $SIM screenshot $OUT/<name>.png`. Report hosts/ports of servers only, never keys.
- All `notizbuch://…` links: `xcrun simctl openurl $SIM "<link>"`, then about 1.5 s before the next one. App log lines
  come from `$W/app.log` (step 3).

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-87hx3h
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD)
COMMIT=$(git -C $REPO rev-parse --short=7 FETCH_HEAD)
DATE=$(git -C $REPO log -1 --format=%cd --date=format-local:'%d.%m.%Y %H:%M' FETCH_HEAD)
echo "$NUM $COMMIT $DATE"          # report
git -C $REPO merge-base --is-ancestor cf28d4a FETCH_HEAD && echo "has cf28d4a"   # must print it
W=$(mktemp -d /tmp/bn-kopie-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/kopieren-1207 && mkdir -p $OUT
caffeinate -dimsu & 
```

## 1. Debug build for the simulator (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
grep -E "error:|warning:" $W/build-main.log | grep -E "DocumentStore|LibraryView|SyncEngine|CanvasController" | sort -u
```

Report every `error:` line verbatim (file:line: message) and the warnings from these four files. If the build fails:
stop here, do step 10 (cleanup) and report.

## 2. Local server and test helper (a real LaTeX document in folder “Gaps”)

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take 8796 and adapt B)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
B=http://127.0.0.1:8795; H="Authorization: Bearer testkey"; J="content-type: application/json"
# wait until this answers with JSON:
curl -s -H "$H" $B/api/library | head -c 200
BASE=$B KEY=testkey PATH=$NODEBIN:$PATH $NODEBIN/node $N/test/luecken/sim-helfer.mjs /Library/TeX/texbin > $W/sim-helfer.json 2> $W/sim-helfer.err &
# wait (max 4 min) for a line {"doc":"…","ordner":"Gaps",…,"tmp":"…","log":"…"} in $W/sim-helfer.json
TEX=…   # its doc
```

Small helpers for later:

```sh
# number of live strokes of a document on the server
strokes() { curl -s -X POST -H "$H" -H "$J" $B/api/doc/$1/sync -d '{"since":0}' | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(r.changes.filter(c=>c.data).length)})'; }
# a document's library entry (without strokeSeq noise)
entry() { curl -s -H "$H" $B/api/library | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s).docs.find(x=>x.id===process.argv[1]);console.log(d?JSON.stringify({title:d.title,folder:d.folder,kind:d.kind,deleted:d.deleted,copiedFrom:d.copiedFrom,hasPDF:d.hasPDF,strokeSeq:d.strokeSeq,pageCount:d.pageCount,pdfVersion:d.pdfVersion,pagesVersion:d.pagesVersion}):"not on the server")})' $1; }
```

## 3. The app in the simulator

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check): xcrun simctl boot $SIM
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:")' > $W/app.log 2>&1 &
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
# The data container can move with an install: determine it again AFTER installing
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data); P="$C/Library/Preferences/de.beiglboeck.notizbuch.plist"
xcrun simctl launch $SIM de.beiglboeck.notizbuch
xcrun simctl openurl $SIM "notizbuch://setup?url=http://127.0.0.1:8795&key=testkey"
```

If iPadOS asks “Open in …?”, tap Open. In the app's alert tap **Apply**; the settings open. Close them with
`notizbuch://debug/settings?close`, then `notizbuch://debug/folder` (top level).

## 4. Two originals with ink

- 4a Notebook: `notizbuch://debug/new` (a new notebook “Notes …” opens), `notizbuch://debug/tool?mode=pen&edit`,
  `notizbuch://debug/fingerlasso?ink` (probe ink top left on page 1; report the „Asks-Debug: fingerlasso …“ line),
  `notizbuch://debug/fingerlasso?off`, wait 5 s, `notizbuch://debug/close`.
- 4b LaTeX document: `notizbuch://debug/open?id=$TEX`, then the same four links as in 4a (tool, fingerlasso?ink,
  fingerlasso?off, 5 s, close).
- 4c `notizbuch://debug/docs` → report all „Bibliothek-Debug: doc …“ lines. Note NB = the id of the new “Notes …”
  notebook. Expected: NB at top level (“in -”) with some strokes, TEX “main” in Gaps, kind pdf, with PDF pages and the
  probe strokes; both “Kopie von -”.
- 4d Wait 25 s. Server: `strokes $NB`, `strokes $TEX` (must equal the app's counts from 4c), `entry $NB`, `entry $TEX`.

## 5. Copies

- 5a `notizbuch://debug/copy?id=$NB&folder=Copies` → at once screenshot `10-notice` (a notice at the bottom: “Copied
  to “Copies””). Report the „Bibliothek-Debug: copy …“ line; C1 = the new id.
- 5b The same link again → report the line; expected title “<NB's title> copy” (C2).
- 5c `notizbuch://debug/copy?id=$TEX&folder=Copies` → title “main” (C3).
- 5d `notizbuch://debug/copy?id=$TEX&folder=Gaps` → title “main copy” in Gaps (C4), notice “Copied as “main copy””
  → screenshot `11-notice-same-folder`.
- 5e `notizbuch://debug/folder?name=Copies` → wait 2 s → screenshot `12-copies` (three cards with ink in the
  thumbnails). `notizbuch://debug/folder?name=Gaps` → screenshot `13-gaps` (main and main copy).
- 5f `notizbuch://debug/docs` → report all lines. Expected: C1, C2 with NB's stroke count, C3, C4 with TEX's stroke
  count and PDF pages; “Kopie von” = NB resp. TEX; NB and TEX unchanged.
- 5g Wait 30 s (library sync). For C1…C4: `entry <id>` and `strokes <id>`. Expected: on the server, folder Copies
  (C4: Gaps), copiedFrom = original, C3/C4 hasPDF true, stroke counts as in 5f. Also
  `curl -s -H "$H" $B/api/pdf/$TEX | shasum` and the same for C3 and C4 → all three equal. Report.
- 5h The test helper and the copy in its project folder: `tail -n 40 <log from the sim-helfer JSON line>` → report
  lines mentioning C4 or errors since 5d. Then `curl -s -H "$H" $B/api/pdf/<C4> | shasum` once more after 30 s → same
  as in 5g (the helper must not touch the copy).

## 6. A LaTeX copy has no LaTeX menu

- 6a `notizbuch://debug/open?id=<C3>`, `notizbuch://debug/tool?mode=lasso&edit`, `notizbuch://debug/menu`,
  `notizbuch://debug/gaps` → report the „Asks-Debug: menu: …“ and „Lücken-Debug: …“ lines. Expected: “kein
  LaTeX-Dokument: Annotate, Annotate+, Ask, Ask+” and “LaTeX false”. Screenshot `20-latex-copy`. `debug/close`.
- 6b Same for the original: `debug/open?id=$TEX`, `debug/tool?mode=lasso&edit`, `debug/menu`, `debug/gaps` → report.
  Expected: “LaTeX-Dokument: Typeset, + Space, Edit, Edit+, Suggestion, Suggestion+, Annotate, Annotate+, Ask, Ask+”
  and “LaTeX true”. `debug/close`.

## 7. A copy made on another device

```sh
NOW=$(date +%s); X=$(uuidgen); Y=$(uuidgen)
curl -s -X PUT -H "$H" -H "$J" $B/api/library/$X -d "{\"id\":\"$X\",\"title\":\"Remote copy\",\"kind\":\"notebook\",\"created\":$NOW,\"modified\":$NOW,\"pageCount\":1,\"layoutVersion\":2,\"folder\":\"Copies\",\"copiedFrom\":\"$NB\"}"
curl -s -X PUT -H "$H" -H "$J" $B/api/library/$Y -d "{\"id\":\"$Y\",\"title\":\"Odd entry\",\"kind\":\"notebook\",\"created\":$NOW,\"modified\":$NOW,\"pageCount\":1,\"layoutVersion\":2,\"folder\":\"Copies\",\"copiedFrom\":\"not-a-uuid\"}"
```

Wait 30 s, `notizbuch://debug/docs` → report the lines of “Remote copy” (expected in Copies, “Kopie von” = NB) and
“Odd entry” (expected in Copies, “Kopie von -”). Both must be there: an odd entry must not stop the library sync.

## 8. The real context menu

`notizbuch://debug/folder` (top level). With the simulator tool, press and hold about 1.5 s on the card of the
notebook NB → screenshot `30-context-menu` (expected: Rename, Move to Folder, Copy to Folder, Delete). Tap “Copy to
Folder” → screenshot `31-copy-menu` (all folders, among them temp, Copies, Gaps, and “New Folder …”). Tap “Gaps” →
screenshot `32-copied` (notice “Copied to “Gaps””). `notizbuch://debug/docs` → the new copy in Gaps. If the tool
can't hold a press, say so and go on.

## 9. Package for the iPad Pro (Release, signed, NOT installed)

Load check first. Then:

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Release -destination 'generic/platform=iOS' \
  -allowProvisioningUpdates DEVELOPMENT_TEAM=R5W5PMUZKF CODE_SIGN_STYLE=Automatic \
  PRODUCT_BUNDLE_IDENTIFIER=de.beiglboeck.notizbuch.R5W5PMUZKF MARKETING_VERSION=$NUM CURRENT_PROJECT_VERSION=$NUM \
  SYMROOT=$W/rel build > $W/build-release.log 2>&1; echo "exit $?"
APP=$W/rel/Release-iphoneos/Notizbuch.app
# Version and commit into the Info.plist (never into the entitlements), then re-sign with the SAME identity and the
# UNCHANGED entitlements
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
PK=$S/notizbuch-patches/kopieren-$NUM && mkdir -p $PK
(cd $W/rel/Release-iphoneos && ditto -c -k --keepParent Notizbuch.app $PK/Notizbuch-$NUM.zip)
sed -e "s/__NUMMER__/$NUM/g" -e "s/__PAKET__/kopieren-$NUM/g" $N/ipad-installieren.sh > $PK/ipad-installieren.sh
grep -c "__" $PK/ipad-installieren.sh      # must be 0
zsh -n $PK/ipad-installieren.sh; echo "syntax $?"
ls -la $PK
```

Report: exit codes, verify, the entitlement keys found (expected only application-identifier, team-identifier,
get-task-allow, maybe keychain-access-groups), bundle id, version, BNCommit, the package listing. If the Release build
or signing fails: report verbatim, don't try other ways.

## 10. Cleanup (always, also after a failure)

- Stop the test helper (`kill -TERM` of the sim-helfer node process; it stops its helper), wrangler (`kill -TERM`,
  then `lsof -iTCP:8795 -sTCP:LISTEN` empty), the `log stream`, caffeinate.
- `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`; settings back: if `$W/prefs-backup.plist` exists copy it
  back to `$P`, else `plutil -remove syncURL "$P"; plutil -remove syncKey "$P"`.
- If this round booted the simulator: `xcrun simctl shutdown $SIM`.
- Copy to `$OUT`: screenshots, `app.log`, error/warning lines of both build logs, `sim-helfer.err`, the test helper's
  log, last 50 lines of `wrangler.log`. Then `rm -rf $W` and the test helper's `tmp` folder. Keep `$PK`.

## Report

Per step: done or failed, the values and log lines asked for, screenshot names and what you see on them; build
errors verbatim; anything unexpected with its log lines.

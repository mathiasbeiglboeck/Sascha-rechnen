# RC round 2 on the MacBook Pro: check the fixes, then build the iPad package (6.12.)

Branch `claude/project-thread-o5pd5k` (commit `ed42a0a` or newer). Same rules as round 1 (`rc-runde.md`, section
“Rules”): only on the Pro, nothing installed, never the real server, live helper, real folders, iCloud or
`Sascha/notizbuch-zugang.txt`; load check before the simulator and before each xcodebuild; only simulator
`91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` by UDID; never uninstall `de.beiglboeck.notizbuch`; `caffeinate -dimsu &`.
New in this round: a Release build for the iPad Pro, packed into `Sascha/notizbuch-patches/` and NOT installed (no
`devicectl`, no device at all).

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-o5pd5k
git -C $REPO rev-parse FETCH_HEAD  # report it; must be ed42a0a… or newer
NUM=$(git -C $REPO rev-list --count FETCH_HEAD)
COMMIT=$(git -C $REPO rev-parse --short=7 FETCH_HEAD)
DATE=$(git -C $REPO log -1 --format=%cd --date=format-local:'%d.%m.%Y %H:%M' FETCH_HEAD)
echo "$NUM $COMMIT $DATE"          # report
W=$(mktemp -d /tmp/bn-o5pd5k-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/luecken-1206-2 && mkdir -p $OUT
```

## 1. Debug build for the simulator (must)

As round 1 step 1 (`-derivedDataPath $W/dd`, log `$W/build-main.log`). Report `error:` lines verbatim and warnings
from Gaps, ShareFolderView, CanvasController, SyncEngine, LibraryView. On failure: step 8 (cleanup), report.

## 2. Local server, accounts, test helper

Exactly as round 1 step 2 (port 8795, accounts haupt “Mathias” and walter “Walter” with root “Walter”, `$WK`,
`sim-helfer.mjs` → `$W/sim-helfer.json`, `DOC=…`). Also note `TMP=<"tmp" from that JSON line>`.

## 3. The app in the simulator

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check)
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "Claude fragen")' > $W/app.log 2>&1 &
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
# The data container can move with an install: determine it again AFTER installing (round 1 lost the path here)
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data); P="$C/Library/Preferences/de.beiglboeck.notizbuch.plist"
xcrun simctl launch $SIM de.beiglboeck.notizbuch
xcrun simctl openurl $SIM "notizbuch://setup?url=http://127.0.0.1:8795&key=testkey"
```

Tap Open / Apply as in round 1, close the settings with `notizbuch://debug/settings?close`.

## 4. Usage display (format as the helper sends it now)

```sh
T=$(TZ=Europe/Vienna date +%F); NOW=$(date +%s)
curl -s -X PUT -H "$H" -H "$J" $B/api/nutzung -d "{\"tage\":[{\"konto\":\"haupt\",\"tag\":\"$T\",\"eingabe\":15200,\"ausgabe\":3100,\"cacheSchreiben\":5000,\"cacheLesen\":160000,\"kosten\":1.87,\"laeufe\":12},{\"konto\":\"walter\",\"tag\":\"$T\",\"eingabe\":4100,\"ausgabe\":900,\"cacheSchreiben\":0,\"cacheLesen\":30000,\"kosten\":0.42,\"laeufe\":3}],\"limit\":{\"five_hour\":{\"status\":\"allowed_warning\",\"resetsAt\":$((NOW+7200)),\"t\":$NOW},\"seven_day\":{\"status\":\"allowed\",\"utilization\":0.35,\"resetsAt\":$((NOW+259200)),\"overage\":\"rejected\",\"t\":$NOW}}}"
```

`notizbuch://debug/settings` → screenshot `01-usage`. Expected, top to bottom in “Claude on the Mac”: “Weekly limit
65 % left · resets …”, “5-hour limit Close to the limit · resets …”, then Mathias (“This week: $1.87 · 12 runs · 183k
tokens”) and Walter. Close with `debug/settings?close`.

Then the same PUT with `seven_day.resetsAt` = `$((NOW-3600))` → `debug/settings` → screenshot `02-usage-stale`
(expected “Weekly limit  Reset <day> <time>, no report since”) → close.

## 5. Two gaps on one page (the fix of round 1's offset)

- 5a `notizbuch://debug/open?id=$DOC`, `notizbuch://debug/tool?mode=pen&edit`; 5 s → screenshot `10-doc`.
- 5b `notizbuch://debug/gapline?y0=300&y1=450`; every 3 s `debug/gaps` until a gap `S.0 y ~300 h 150` is listed with
  “×” (max 90 s) → screenshot `11-gap1`.
- 5c Second gap on the same A4 page: with Y and h of the first gap from `debug/gaps`,
  `notizbuch://debug/gapline?y0=<Y+h+120>&y1=<Y+h+220>`; wait as above until two gaps are listed → screenshot
  `12-gap2`.
- 5d Look at `11-gap1` and `12-gap2` yourself and describe: Is the text directly above and below each dashed band
  normal running text (same line spacing as elsewhere)? Any blank stretch outside the bands taller than about two
  lines? Any lines drawn over each other? Is the space between the two bands filled with text?
- 5e The PDF itself: `curl -s -H "$H" $B/api/library` → the doc's `pdfVersion`; then
  `curl -s -H "$H" -o $W/stack.pdf $B/api/pdf/$DOC` and
  `gs -q -dNOPAUSE -dBATCH -sDEVICE=png16m -r40 -dFirstPage=1 -dLastPage=1 -sOutputFile=$OUT/13-pdf-page1.png $W/stack.pdf`.
  Look at it and answer the same questions as in 5d (the bands are empty white space there).

## 6. Typeset and the usage counter end to end

```sh
echo '{"mode":"ok","usage":true,"rateLimit":true}' > $TMP/fake/mode.json
```

`notizbuch://debug/gapink?id=<first gap>` → `debug/gaps` lists it with “Typeset” → `notizbuch://debug/gaptap?id=<first
gap>&kind=typeset` → flash “Typeset request sent to Claude”. Wait until the newest ask in
`curl -s -H "$H" $B/api/doc/$DOC/asks` is answered (max 2 min), then 10 s more. Report from
`curl -s -H "$H" $B/api/nutzung`: `limit.arten` (all fields) and Mathias' and Walter's `woche`. Expected: the helper
reports its own count for today, which replaces step 4's numbers for Mathias: eingabe 1200 and kosten 0.1234 per run
(report laeufe); Walter unchanged (4100, 3 runs). Limit: if that run used stream-json, only seven_day with utilization
0.35 (resetsAt 1796853600), else still step 4's stale one; report which. Then `debug/settings` → screenshot
`20-usage-after-typeset` → close.

## 7. Package for the iPad Pro (Release, signed, NOT installed)

Load check first. Then:

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Release -destination 'generic/platform=iOS' \
  -allowProvisioningUpdates DEVELOPMENT_TEAM=R5W5PMUZKF CODE_SIGN_STYLE=Automatic \
  PRODUCT_BUNDLE_IDENTIFIER=de.beiglboeck.notizbuch.R5W5PMUZKF MARKETING_VERSION=$NUM CURRENT_PROJECT_VERSION=$NUM \
  SYMROOT=$W/rel build > $W/build-release.log 2>&1; echo "exit $?"
APP=$W/rel/Release-iphoneos/Notizbuch.app
# Version and commit into the Info.plist (never into the entitlements: package 208 failed that way), then re-sign with
# the SAME identity and the UNCHANGED entitlements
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
PK=$S/notizbuch-patches/luecken-teilen-$NUM && mkdir -p $PK
(cd $W/rel/Release-iphoneos && ditto -c -k --keepParent Notizbuch.app $PK/Notizbuch-$NUM.zip)
sed -e "s/__NUMMER__/$NUM/g" -e "s/__PAKET__/luecken-teilen-$NUM/g" $N/ipad-installieren.sh > $PK/ipad-installieren.sh
grep -c "__" $PK/ipad-installieren.sh      # must be 0
zsh -n $PK/ipad-installieren.sh; echo "syntax $?"
ls -la $PK
```

Report: exit codes, verify, the entitlement keys found (expected only application-identifier, team-identifier,
get-task-allow, maybe keychain-access-groups), bundle id, version, BNCommit, the package listing. If the Release build
or signing fails: report verbatim, don't try other ways.

## 8. Cleanup (always, also after a failure)

As round 1 step 9: stop sim-helfer (SIGTERM), wrangler (SIGTERM, port 8795 free), `log stream`, caffeinate;
`xcrun simctl terminate $SIM de.beiglboeck.notizbuch`; settings back with the `$P` from step 3 (copy
`$W/prefs-backup.plist` back if it exists, else remove syncURL and syncKey); shut the simulator down if this round
booted it. Copy to `$OUT`: screenshots, `app.log`, error/warning lines of both build logs, `sim-helfer.err`, the test
helper's log, last 50 lines of `wrangler.log`. Then `rm -rf $W` and the test helper's `tmp` folder. Keep `$PK`.

## Report

Per step: done or failed, the values asked for, screenshot names and what you saw in 5d/5e; anything unexpected
with its log lines.

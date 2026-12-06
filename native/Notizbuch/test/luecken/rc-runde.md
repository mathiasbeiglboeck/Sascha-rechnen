# RC round on the MacBook Pro: gaps, folder sharing, usage counter, Walter's edition (6.12.)

Branch `claude/project-thread-o5pd5k`. Everything runs against a throwaway local server (wrangler dev) and a test
helper in a throwaway folder (`test/luecken/sim-helfer.mjs`). Nothing touches the real server, the live helper, real
folders or iCloud.

## Rules

- Only on the MacBook Pro. If `sysctl -n hw.model` prints `Mac15,12` (the Air): do nothing, report that.
- No changes of your own to the app or any code, no builds besides the ones below, no installing software (brew, npm
  install, installers, curl | bash). `npx wrangler` only from the symlinked node_modules.
- Never touch: the live helper (`~/Library/Application Support/BetterNotes-Helfer`, its launchd job), real project
  folders (`~/Documents/ClaudeCode/*` except the checkout's `git fetch` and `Sascha/notizbuch-patches/luecken-1206`),
  iCloud Drive, the real server (`*.workers.dev`), `Sascha/notizbuch-zugang.txt` (secret: never read out, print or copy).
- Load: before booting the simulator or running xcodebuild, read `helfer.log` of the live helper (read only). Lernwort
  lines in the last 10 minutes → Sascha is practising: wait 10 minutes and check again.
- Simulator: only `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` (iPad Pro 11-inch M4), always by UDID, never `booted`. Before
  using it: `pgrep -fl xcodebuild; pgrep -fl simctl`. If another session's xcodebuild or simctl runs (a bare
  `log stream` does not count), wait: check every 5 minutes, at most 30 minutes, then report. Don't touch other apps,
  servers or dialogs that aren't from this round.
- Never uninstall `de.beiglboeck.notizbuch` (it holds other threads' test library). The Walter app
  (`de.beiglboeck.notizbuch.walter`) is installed by this round only and uninstalled at its end.
- Keep the Mac awake for the round: `caffeinate -dimsu &` (kill it at the end).
- Screenshots: `xcrun simctl io $SIM screenshot $OUT/<name>.png`. Report only hosts/ports of servers, never keys.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # the checkout earlier rounds used; fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-o5pd5k
git -C $REPO rev-parse FETCH_HEAD  # report it; must be 1c67af8… or newer
W=$(mktemp -d /tmp/bn-o5pd5k-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/luecken-1206 && mkdir -p $OUT
```

## 1. Build (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
grep -E "error:|warning:" $W/build-main.log | grep -E "Gaps|ShareFolderView|Edition|CanvasController|SyncEngine|LibraryView|DocumentStore|EditorView|InkCanvasView|Ask\.swift" | sort -u
```

Report every `error:` line verbatim (file:line: message) and the warnings from these files. If the build fails: stop
here, do step 9 (cleanup) and report.

## 2. Local server and test helper

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take 8796 and adapt B below)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
B=http://127.0.0.1:8795; H="Authorization: Bearer testkey"; J="content-type: application/json"
# wait until this answers with JSON:
curl -s -H "$H" $B/api/library | head -c 200
curl -s -X PUT -H "$H" -H "$J" $B/api/konten/haupt -d '{"name":"Mathias"}'
curl -s -X PUT -H "$H" -H "$J" $B/api/konten/walter -d '{"name":"Walter","wurzel":"Walter"}'
WK=$(curl -s -X POST -H "$H" $B/api/konten/walter/schluessel | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).schluessel))')
BASE=$B KEY=testkey PATH=$NODEBIN:$PATH $NODEBIN/node $N/test/luecken/sim-helfer.mjs /Library/TeX/texbin > $W/sim-helfer.json 2> $W/sim-helfer.err &
# wait (max 4 min) for a line {"doc":"…","ordner":"Gaps","seiten":…,"ansicht":"a4","tmp":"…","log":"…"} in $W/sim-helfer.json
DOC=…   # its doc
```

## 3. The app in the simulator

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check): xcrun simctl boot $SIM
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
P="$C/Library/Preferences/de.beiglboeck.notizbuch.plist"
cp "$P" $W/prefs-backup.plist 2>/dev/null; plutil -extract syncURL raw "$P"   # report host:port only
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "InkCanvasView" OR eventMessage CONTAINS "Claude fragen")' > $W/app.log 2>&1 &
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
xcrun simctl launch $SIM de.beiglboeck.notizbuch
xcrun simctl openurl $SIM "notizbuch://setup?url=http://127.0.0.1:8795&key=testkey"
```

If iPadOS asks “Open in …?”, tap Open. In the app's alert tap **Apply**; the settings open. Screenshot
`01-settings` (Account row, section “Claude on the Mac”). Close with `notizbuch://debug/settings?close`.
All further `notizbuch://…` links: `xcrun simctl openurl $SIM "<link>"`.

## 4. Usage counter (numbers as the helper would report them)

```sh
T=$(TZ=Europe/Vienna date +%F); NOW=$(date +%s)
curl -s -X PUT -H "$H" -H "$J" $B/api/nutzung -d "{\"tage\":[{\"konto\":\"haupt\",\"tag\":\"$T\",\"eingabe\":15200,\"ausgabe\":3100,\"cacheSchreiben\":5000,\"cacheLesen\":160000,\"kosten\":1.87,\"laeufe\":12},{\"konto\":\"walter\",\"tag\":\"$T\",\"eingabe\":4100,\"ausgabe\":900,\"cacheSchreiben\":0,\"cacheLesen\":30000,\"kosten\":0.42,\"laeufe\":3}],\"limit\":{\"seven_day\":{\"status\":\"allowed\",\"utilization\":0.31,\"resetsAt\":$((NOW+259200))},\"five_hour\":{\"status\":\"allowed_warning\",\"resetsAt\":$((NOW+7200))}}}"
```

`notizbuch://debug/settings` → screenshot `02-usage`. Expected: Mathias “This week: $1.87 · 12 runs · 183k tokens”,
Walter “$0.42 · 3 runs · 35k tokens”, “Weekly limit 31 % used · resets …”, “5-hour limit Close to the limit · resets …”.
Close with `debug/settings?close`.

## 5. Sharing a folder

`notizbuch://debug/share?folder=Gaps` → sheet with a “Walter” switch → screenshot `03-share` → tap the switch → 2 s →
screenshot `04-shared` → `debug/share?close` → `notizbuch://debug/folder` → screenshot `05-library` (card “Gaps” with
the two-person badge and “Shared with Walter”).

Server, as Walter: `curl -s -H "Authorization: Bearer $WK" $B/api/library` → report docs (title, folder), `freigaben`,
`konto`. Expected: the document in folder “Gaps”, freigaben `{"Gaps":{"von":"Mathias"}}`, konto walter/Walter.

## 6. Gaps (main app)

- 6a `notizbuch://debug/open?id=$DOC`, then `notizbuch://debug/tool?mode=pen&edit`; 5 s → screenshot `10-doc`;
  `notizbuch://debug/gaps` → report the „Lücken-Debug:“ line (expect `LaTeX true`).
- 6b `notizbuch://debug/gapline?y0=300&y1=450` → screenshot at once `11-making-space` (gray band “Making space …”). Then
  every 3 s `debug/gaps` until a gap `S.0 y ~300 h 150` is listed and shown with “×” (max 90 s) → screenshot `12-gap`
  (the text below moved down). Report the log lines with times.
- 6c Real gesture: `debug/tool?mode=lasso&edit`, `debug/fingerlasso`; then with the simulator tool drag a straight
  line DOWNWARDS (about 120 pt, slowly, ≥ 0.4 s) on the page between two text lines well below the first gap. Expect
  „Asks-Debug: Lasso-Weg zu Ende“ in the log and after the rebuild a second gap (`debug/gaps`) → screenshot
  `13-second-gap`. If the tool can't draw such a path, say so and go on.
- 6d `notizbuch://debug/gapink?id=<first gap>` → `debug/gaps` lists it with “Typeset” → screenshot `14-typeset-button`.
- 6e Tap the “×” of the second (empty) gap at the window point that `debug/gaps` reports as „Knöpfe <id> bei x,y“ (a
  real tap) → band “Closing …”, after the rebuild the gap is gone → `debug/gaps`, screenshot `15-closed`. (No second gap
  from 6c: first make one with `debug/gapline` 200 pt below the first gap, 100 pt long.)
- 6f `notizbuch://debug/gaptap?id=<first gap>&kind=close` (it has ink) → within ~10 s the flash “There is writing in
  this space. Erase it first, or use Typeset.” → screenshot `16-close-refused`; the gap stays.
- 6g Shrink: Y and h of the first gap from `debug/gaps` (page points), then `debug/gapline?y0=<Y+140>&y1=<Y+60>`.
  Expected: flash “The space can't get smaller than the writing in it”, after the rebuild h ≈ 75–80 (not 70) →
  `debug/gaps`, screenshot `17-shrunk`.
- 6h `notizbuch://debug/gaptap?id=<first gap>&kind=typeset` → flash “Typeset request sent to Claude”, band
  “Typesetting …” → screenshot `18-typesetting`. `curl -s -H "$H" $B/api/doc/$DOC/asks` → report mode and luecke of
  the newest ask (expected `typeset` and the first gap's id). The test helper answers with a fake Claude that changes
  nothing (the gap stays): report what the app shows afterwards → screenshot `19-after-typeset`.
- 6i Lasso menu: `debug/tool?mode=lasso&edit`, `debug/fingerlasso?ink` (probe ink top left on page 1, the log gives its
  window rect) → circle it with a finger drag → screenshot `20-menu`, then `debug/menu` → report the log line.
  Expected: Typeset, + Space, Edit, Edit+, Suggestion, Suggestion+, Annotate, Annotate+, Ask, Ask+ ‖ Cut, Copy,
  Delete, Duplicate.
- 6j Tap “+ Space” in that list → flash “Making space below – the Mac typesets it in a moment” → after the rebuild a new
  gap under the probe ink → `debug/gaps`, screenshot `21-plus-space`.

## 7. Walter's edition

- 7a The same app as Walter's edition (launch argument, nothing stored):
  `xcrun simctl terminate $SIM de.beiglboeck.notizbuch; xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter`
  → screenshot `30-walter-library` (no Lernwörter button). `debug/open?id=$DOC` → screenshot `31-walter-toolbar` (no
  pointer pen). Tap the share icon → screenshot `32-walter-share` (only This Page as PDF, This Page as Image,
  Everything as PDF); tap outside to close. `debug/tool?mode=lasso&edit`, `debug/fingerlasso?ink`, circle the probe ink
  → screenshot `33-walter-menu` + `debug/menu`. Expected: Typeset, + Space, Edit, Edit+, Ask, Ask+ ‖ Cut, Copy, Delete
  (no Duplicate, Suggestion, Annotate). Then `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`.
- 7b Walter's own app (bundle check): `cd $N && ./build-walter.sh simulator $SIM > $W/build-walter.log 2>&1; echo "exit $?"`
  (builds with BN_EDITION=walter, installs `de.beiglboeck.notizbuch.walter`). Report errors. Then
  `xcrun simctl launch $SIM de.beiglboeck.notizbuch.walter -syncURL http://127.0.0.1:8795 -syncKey $WK` (launch
  arguments only) → ~10 s → screenshot `34-walter-app` (folder “Gaps” with the badge and “From Mathias”); tap it →
  screenshot `35-walter-folder`. Report `CFBundleDisplayName` and `BNEdition` from the installed app's Info.plist
  (`xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch.walter` + `plutil -extract … raw`; expected
  “Notizbuch”, “walter”). Then `xcrun simctl terminate $SIM de.beiglboeck.notizbuch.walter` and
  `xcrun simctl uninstall $SIM de.beiglboeck.notizbuch.walter`.

## 8. What Claude Code reports about usage (structure only)

```sh
D=$(mktemp -d) && cd $D && ~/.local/bin/claude -p "Reply with the single word OK." --output-format stream-json --verbose --max-turns 1 > $D/out.jsonl 2> $D/err.txt; echo "exit $?"
$NODEBIN/node -e 'const fs=require("fs");for(const l of fs.readFileSync(process.argv[1],"utf8").split("\n")){if(!l.trim())continue;let m;try{m=JSON.parse(l)}catch{console.log("unparsable line",l.length);continue}delete m.session_id;delete m.uuid;if(m.type==="rate_limit_event")console.log("RATE",JSON.stringify(m));else if(m.type==="result")console.log("RESULT keys",Object.keys(m).join(","),"| usage",JSON.stringify(m.usage),"| cost",m.total_cost_usd,"| modelUsage",Object.keys(m.modelUsage||{}).join(","));else console.log(m.type,m.subtype||"")}' $D/out.jsonl
cd / && rm -rf $D
```

Report the output (rate-limit fields and token counts are fine; never account, e-mail or session ids).

## 9. Cleanup (always, also after a failure)

- Stop the test helper (`kill -TERM` of the sim-helfer node process; it stops its helper), wrangler (`kill -TERM`,
  then `lsof -iTCP:8795 -sTCP:LISTEN` empty), the `log stream`, caffeinate.
- `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`; settings back: if `$W/prefs-backup.plist` exists copy it
  back to `$P`, else `plutil -remove syncURL "$P"; plutil -remove syncKey "$P"`.
- Walter app gone: `xcrun simctl listapps $SIM | grep -c notizbuch.walter` → 0.
- If this round booted the simulator: `xcrun simctl shutdown $SIM`.
- Copy to `$OUT`: screenshots, `app.log`, error/warning lines of both build logs, `sim-helfer.err`, the test helper's
  log (path `log` in its JSON line), last 50 lines of `wrangler.log`. Then `rm -rf $W` and the test helper's `tmp`
  folder (path `tmp` in its JSON line).

## Report

Per step: done or failed, the log lines asked for, screenshot names; build errors verbatim; anything unexpected with
its log lines.

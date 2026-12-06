# RC round on the MacBook Pro: Walter's app, second TestFlight build (6.12. evening)

Branch `claude/project-thread-o5pd5k`. Changes since build 294: Annotate and Annotate+ in Walter's lasso menu, live
sharing by link in Walter's app, own link scheme `notizbuch-walter://` for Walter's app (Mathias' app keeps
`notizbuch://`), a "Setup Link" section with a Paste button in the settings, "New Folder" in Walter's app only when
connected, version "1.294 (<build>)". Everything runs against a throwaway local server (wrangler dev). Nothing touches
the real server, the live helper, real folders or iCloud.

## Rules

- Same rules as `test/luecken/rc-runde.md` (section "Rules"): only on the Pro, no code changes, no installing software,
  never touch the live helper, real folders, iCloud Drive, `*.workers.dev` or `Sascha/notizbuch-zugang.txt`; load check
  before xcodebuild or booting the simulator; only simulator `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59`, by UDID; never
  uninstall `de.beiglboeck.notizbuch`; `caffeinate -dimsu &` for the round; report hosts/ports only, never keys.
- No upload and no change in App Store Connect in this round. Uploading is step 8 and only after Mathias writes "ja"
  in the thread.
- Setup links only with `$B` and the test key of this round, never the real server or a real key.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-o5pd5k
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM   # build number, must be > 294
W=$(mktemp -d /tmp/bn-walter2-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/walter-testflight-$NUM && mkdir -p $OUT
```

## 1. Builds (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
cd $N && BN_NUMBER=$NUM ./build-walter.sh simulator $SIM > $W/build-walter-sim.log 2>&1; echo "exit $?"
grep -hE "error:|warning:" $W/build-main.log $W/build-walter-sim.log \
  | grep -E "LibraryView|EditorView|CanvasController|Edition" | sort -u
for A in $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app \
         $N/build-walter/sim/Build/Products/Debug-iphonesimulator/Notizbuch.app; do
  echo "$A"; for K in CFBundleURLTypes.0.CFBundleURLSchemes.0 CFBundleShortVersionString CFBundleVersion BNEdition; do
    printf '  %s = ' $K; plutil -extract $K raw "$A/Info.plist" 2>&1; done; done
```

Expected: both exit 0; Mathias' app scheme `notizbuch`; Walter's app scheme `notizbuch-walter`, version `1.294`,
build `$NUM`, BNEdition `walter`. Report every `error:` line verbatim. If a build fails: stop, do step 7, report.

## 2. Local server

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take 8796 and adapt B)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
B=http://127.0.0.1:8795; H="Authorization: Bearer testkey"; J="content-type: application/json"
# wait (max 2 min) until this answers with JSON:
curl -s -H "$H" $B/api/library | head -c 200
curl -s -X PUT -H "$H" -H "$J" $B/api/konten/haupt -d '{"name":"Mathias"}'
curl -s -X PUT -H "$H" -H "$J" $B/api/konten/walter -d '{"name":"Walter Schachermayer","wurzel":"Walter"}'
WK=$(curl -s -X POST -H "$H" $B/api/konten/walter/schluessel | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).schluessel))')
```

## 3. Walter's app in the simulator

Installed by step 1 (`de.beiglboeck.notizbuch.walter`, fresh, not connected). Screenshots:
`xcrun simctl io $SIM screenshot $OUT/<name>.png`.

```sh
xcrun simctl launch $SIM de.beiglboeck.notizbuch.walter
```

- 3a Not connected: the library is titled "Notizbuch". Tap the New Folder icon (top right, folder with +). Expected: a
  note "Connect first: tap the setup link from Mathias, or paste it under Settings (gear, top left)." and no new
  folder. Screenshot `w01-connect-first`.
- 3b Paste a whole mail with the link (a period right after the key, text after it):
  `printf 'Dear Walter,\n\nhere is your link: notizbuch-walter://setup?url=%s&key=%s.\nBest, Mathias\n' "$B" "$WK" | xcrun simctl pbcopy $SIM`
  Gear (top left): a section "Setup Link" with a Paste button → screenshot `w02-settings`. Tap Paste (report if iOS
  asks "Allow Paste"; it should not) → alert "Sync with This Server?" naming 127.0.0.1 → screenshot `w03-alert` →
  Apply → within ~5 s "Connected, 0 documents on the server" and Account "Walter Schachermayer" → `w04-connected`.
- 3c `printf 'hello' | xcrun simctl pbcopy $SIM`, Paste again → "No setup link on the clipboard. …" → `w05-no-link`.
  Tap Done.
- 3d `xcrun simctl openurl $SIM "notizbuch-walter://setup?url=$B&key=$WK"` (if iOS asks to open "Notizbuch": Open) →
  Walter's app shows "Sync with This Server?" → screenshot `w06-link` → Apply → the settings open → Done.
- 3e New Folder icon → alert "New Folder" ("The folder is created on the Mac …") → name `Test` → Create → note
  "The Mac is creating “Test” in iCloud Drive › …" (no helper runs here; the card stays as it is) → `w07-folder`.
- 3f New Notebook (top right, pencil in a square). In the notebook tap the share icon (square with arrow). Expected
  menu: "Share Live (Link)", "This Page as PDF", "This Page as Image", "Everything as PDF"; no "Send to Claude", no
  "Send to ChatGPT" → `w08-share-menu`. Tap "Share Live (Link)" → flash "Link copied" and the share sheet →
  `w09-shared`; `xcrun simctl pbpaste $SIM` must be `http://127.0.0.1:8795/s/<token>` (report host/port and that a
  token is there). Close the sheet, share icon again → "Stop Live Sharing" → flash "Sharing stopped, …" → `w10-stopped`.
- 3g Back to the library, gear: the Version row shows `1.294 ($NUM)` → `w11-version`. Done.

## 4. Lasso menu entries (Walter's edition through Mathias' Debug app)

Debug links (`notizbuch://debug/…`) only reach Mathias' Debug app, which can start as Walter's edition:

```sh
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app   # keeps its data
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND eventMessage CONTAINS "menu:"' > $W/menu.log 2>&1 &
xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter
sleep 3; xcrun simctl openurl $SIM "notizbuch://debug/new"; sleep 3; xcrun simctl openurl $SIM "notizbuch://debug/menu"; sleep 2
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
cat $W/menu.log
```

Expected: `menu: kein LaTeX-Dokument: Annotate, Annotate+, Ask, Ask+`.

## 5. Archive for TestFlight (must; uploads nothing)

```sh
cd $N && BN_NUMBER=$NUM ./build-walter.sh archive > $W/archive.log 2>&1; echo "exit $?"
X=$N/build-walter/Notizbuch-Walter.xcarchive
plutil -extract ApplicationProperties.CFBundleShortVersionString raw $X/Info.plist   # 1.294
plutil -extract ApplicationProperties.CFBundleVersion raw $X/Info.plist              # $NUM
plutil -extract CFBundleURLTypes.0.CFBundleURLSchemes.0 raw $X/Products/Applications/Notizbuch.app/Info.plist  # notizbuch-walter
cp -R $X $OUT/ && cp $W/*.log $OUT/
```

Keep `$W`: step 8 uploads from `$N`.

## 6. Report

FETCH_HEAD, `$NUM`, both build results, the Info.plist values, each of 3a–3g and 4 (✓ or what differs, with the
screenshot name), the archive result and the path of `$W`.

## 7. Cleanup

Stop wrangler, the log stream and caffeinate. `xcrun simctl terminate $SIM de.beiglboeck.notizbuch.walter`, then
`xcrun simctl uninstall $SIM de.beiglboeck.notizbuch.walter` (installed by this round only). Leave
`de.beiglboeck.notizbuch` installed. Keep `$W` until step 8 is done.

## 8. Upload (only after Mathias writes "ja" in the thread)

```sh
cd $N && ./build-walter.sh upload > $W/upload.log 2>&1; echo "exit $?"; tail -5 $W/upload.log
```

The internal group "Intern" (Mathias) gets the build by itself after Apple's processing. For Walter the build has to be
added to the external group "Walter" in App Store Connect (TestFlight › the build › Groups › + › Walter, What to Test:
"Second build: Annotate, live sharing by link, paste the setup link in the settings."). That needs Mathias signed in to
App Store Connect in the Claude browser on the Pro.

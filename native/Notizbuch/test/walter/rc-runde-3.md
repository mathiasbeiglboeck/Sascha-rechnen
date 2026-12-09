# RC round on the MacBook Pro: Walter's app, third TestFlight build (9.12.)

Branch `claude/project-thread-o5pd5k`. Change since build 296 (Mathias' wish 9.12.: in Walter's app the menu should
always stay visible): in Walter's edition squeezing the Apple Pencil Pro and tapping the date in the app's own status
line hide nothing, the toolbar has no "Collapse Toolbar" button, and Walter's app always starts with the full toolbar,
even if an earlier build saved it collapsed. Mathias' app is unchanged. No server is needed: Walter's app stays
unconnected in this round, and nothing touches the real server, the live helper, real folders or iCloud.

## Rules

- Same rules as `test/walter/rc-runde.md` (section "Rules", which points to `test/luecken/rc-runde.md`): only on the
  Pro, no code changes, no installing software, never touch the live helper, real folders, iCloud Drive, `*.workers.dev`
  or `Sascha/notizbuch-zugang.txt`; load check (helfer.log, Lernwort lines) before xcodebuild or booting the simulator;
  only simulator `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59`, by UDID; wait while another session's xcodebuild or simctl
  runs; never uninstall `de.beiglboeck.notizbuch` and leave its data alone; `caffeinate -dimsu &` for the round.
- No upload and no change in App Store Connect in this round. Uploading is step 6 and only after Mathias writes "ja"
  in the thread.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-o5pd5k
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM   # build number, must be > 296
W=$(mktemp -d /tmp/bn-walter3-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/walter-testflight-$NUM && mkdir -p $OUT
```

## 1. Builds (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
cd $N && BN_NUMBER=$NUM ./build-walter.sh simulator $SIM > $W/build-walter-sim.log 2>&1; echo "exit $?"
grep -hE "error:|warning:" $W/build-main.log $W/build-walter-sim.log | grep -E "EditorView|Edition" | sort -u
A=$N/build-walter/sim/Build/Products/Debug-iphonesimulator/Notizbuch.app
for K in CFBundleURLTypes.0.CFBundleURLSchemes.0 CFBundleShortVersionString CFBundleVersion BNEdition; do
  printf '%s = ' $K; plutil -extract $K raw "$A/Info.plist" 2>&1; done
```

Expected: both exit 0 (the main build only proves that Mathias' app still compiles; it is not installed). Walter's
app: scheme `notizbuch-walter`, version `1.294`, build `$NUM`, BNEdition `walter`. Report every `error:` line
verbatim. If a build fails: stop, do step 5, report.

## 2. Walter's app in the simulator

Installed by step 1 (`de.beiglboeck.notizbuch.walter`, fresh, not connected). Screenshots:
`xcrun simctl io $SIM screenshot $OUT/<name>.png`.

```sh
xcrun simctl launch $SIM de.beiglboeck.notizbuch.walter
```

- 2a New Notebook (top right of the library, pencil in a square). The notebook opens. Expected: at the top the app's
  own line (time and date on the left, Wi-Fi and battery on the right), below it the toolbar. The toolbar ends with the
  share icon (square with arrow); there is no collapse icon (two diagonal arrows pointing inwards) after it.
  Screenshot `w3-01-toolbar`.
- 2b Tap the date next to the time (top left). Expected: nothing changes, the toolbar stays. Screenshot
  `w3-02-date`. Tap the date twice more: still nothing.
- 2c Saved "collapsed" from an older build must not stick:
  ```sh
  xcrun simctl terminate $SIM de.beiglboeck.notizbuch.walter
  xcrun simctl spawn $SIM defaults write de.beiglboeck.notizbuch.walter menuCollapsed -bool true
  xcrun simctl launch $SIM de.beiglboeck.notizbuch.walter
  ```
  Open the notebook from 2a. Expected: the full toolbar as in 2a (not just an eraser and an expand icon). Screenshot
  `w3-03-relaunch`.

Squeezing the Pencil Pro can't be done in the simulator; the code path is `CanvasController.didReceiveSqueeze` →
`ToolState.toggleMenus()`, which returns early in Walter's edition.

## 3. Archive for TestFlight (must; uploads nothing)

```sh
cd $N && BN_NUMBER=$NUM ./build-walter.sh archive > $W/archive.log 2>&1; echo "exit $?"
X=$N/build-walter/Notizbuch-Walter.xcarchive
plutil -extract ApplicationProperties.CFBundleShortVersionString raw $X/Info.plist   # 1.294
plutil -extract ApplicationProperties.CFBundleVersion raw $X/Info.plist              # $NUM
plutil -extract CFBundleURLTypes.0.CFBundleURLSchemes.0 raw $X/Products/Applications/Notizbuch.app/Info.plist  # notizbuch-walter
cp -R $X $OUT/ && cp $W/*.log $OUT/
```

Keep `$W`: step 6 uploads from `$N`.

## 4. Report

FETCH_HEAD, `$NUM`, both build results, the Info.plist values, each of 2a–2c (✓ or what differs, with the screenshot
name), the archive result and the path of `$W`.

## 5. Cleanup

Stop caffeinate. `xcrun simctl terminate $SIM de.beiglboeck.notizbuch.walter`, then
`xcrun simctl uninstall $SIM de.beiglboeck.notizbuch.walter` (installed by this round only). Leave
`de.beiglboeck.notizbuch` and its data as they are. Keep `$W` until step 6 is done.

## 6. Upload (only after Mathias writes "ja" in the thread)

```sh
cd $N && ./build-walter.sh upload > $W/upload.log 2>&1; echo "exit $?"; tail -5 $W/upload.log
```

The internal group "Intern" (Mathias) gets the build by itself after Apple's processing. For Walter the build has to be
added to the external group "Walter" in App Store Connect (TestFlight › the build › Groups › + › Walter). What to Test
(Walter still has build 294): "New: Annotate, live sharing by link, paste the setup link in the settings, and the
toolbar always stays visible." That needs Mathias signed in to App Store Connect in the Claude browser.

# RC round on the MacBook Pro: a broken library entry no longer stops the sync

Branch `claude/project-thread-mhcz4s` (commit given in the job, or newer). Wish of 18.12. ("robuster machen"): up to
app 372, one library entry the app can't read (e.g. a tombstone without `pageCount`, as `server/test/asks.mjs` writes
one) made the whole library sync fail, on every device, every 20 s. Two fixes:

- Server (`server/src/eintrag.js`): every entry the apps get from `GET /api/library` is complete and typed; entries
  whose ID is no UUID are left out. Stored data and the helper's view (`?alle=1`) stay unchanged. Cloud: 55 tests green.
- App (`Notizbuch/RemoteLibrary.swift`): reads the library as before; if that fails, every entry on its own, and
  repairs it like the server (missing title/times/pageCount, kind by the PDF, fractional or too large whole numbers
  rounded down or dropped, other wrong types dropped); only entries without a UUID (or that can't be repaired) are
  skipped, and a skipped document is left alone on the device. Logged once: "Bibliothek nachsichtig gelesen, N Stellen: …".

Round 1 (report `Sascha/notizbuch-patches/bibliothek-375/bericht.md`): all green except that a fractional number in a
whole-number field (`pdfVersion: 12.5`) made the app skip the entry: Foundation's error for it names no field. Since
c624581+1 the app rounds such numbers first, and an entry with a missing or unknown kind is read like the server does
(notebook, or pdf with a PDF) instead of being skipped. `kaputt.mjs` has an 11th broken entry (`pdfVersion: 1e300`,
`pagesVersion: 7.5`).

This round: the builds, a decode test with real server answers (`test/bibliothek/main.swift`), and the Debug app in the
simulator against the OLD server (376ab6b, live now) with broken entries, then against the NEW one.

## Rules

All rules of `test/undo/rc-runde.md` apply unchanged (read its "Rules" section from the same commit): only the MacBook
Pro; only simulator `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` by UDID; load check in the live helper's `helfer.log` first
(read only); wait while another session's xcodebuild/simctl runs; never touch the live helper, real project folders,
iCloud Drive, the real server or `Sascha/notizbuch-zugang.txt`; never uninstall `de.beiglboeck.notizbuch`; no installs
on real devices, no archive or upload, no code changes of your own; never answer keychain or "SimulatorTrampoline"
dialogs; `caffeinate` during the round. No test helper runs in this round.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-mhcz4s
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM
W=$(mktemp -d /tmp/bn-bib-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
mkdir -p $W/alt && git -C $REPO archive 376ab6b native/Notizbuch/server | tar -x -C $W/alt   # the server live now
OUT=$S/notizbuch-patches/bibliothek-$NUM && mkdir -p $OUT
caffeinate -dimsu & echo $! > $W/caffeinate.pid
xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch.walter >/dev/null 2>&1 && echo walter-da > $W/walter-vorher
```

## 1. Builds (must)

Exactly step 1 of `test/undo/rc-runde.md` (Debug for the simulator into `$W/dd`, Walter's simulator build, Release
compiled for the simulator without signing), but the last grep with
`grep -E "RemoteLibrary|SyncEngine|DocumentStore|LibraryView"`. Expected: all three exit 0. Report every `error:` line
verbatim. If a build fails: stop, do step 5, report.

## 2. Decode test (must)

```sh
cd $N && swiftc -O Notizbuch/RemoteLibrary.swift test/bibliothek/main.swift -o $W/bibliothek-test > $W/bib-build.log 2>&1; echo "exit $?"
cd $N && $W/bibliothek-test test/bibliothek > $W/bib-test.log 2>&1; echo "exit $?"; cat $W/bib-test.log
```

Expected: both exit 0, last line `alle richtig`. Among the lines: "alter Server mit kaputten Einträgen: App 372 scheitert
(so hing ihr Abgleich)", "neuer Server: App 372 liest alle 11", and the two timings ("2000 gute Einträge auf einmal (…
ms)", "… einer kaputt: einzeln gelesen (… ms)"). Report the whole output verbatim (every FEHLER line matters).

## 3. Old server (376ab6b) with broken entries: the old app hangs, the new app syncs

```sh
cd $W/alt/native/Notizbuch/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take another port and adapt B)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --inspector-port 9235 --var SECRET:testkey --persist-to $W/persist-alt > $W/wrangler-alt.log 2>&1 &
echo $! > $W/wrangler-alt.pid
B=http://127.0.0.1:8795; H="Authorization: Bearer testkey"
# wait (max 2 min) until this answers with JSON:
curl -s -H "$H" $B/api/library | head -c 200
cd $N && BASE=$B KEY=testkey $NODEBIN/node test/bibliothek/kaputt.mjs $W/alt-library.json | tee $W/kaputt-alt.json
G1=$($NODEBIN/node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).gueltig)' $W/kaputt-alt.json); echo $G1
```

Logs and the app's settings (as step 3 of `test/undo/rc-runde.md`, but the log stream on the sync category):

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check)
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'subsystem == "de.beiglboeck.notizbuch" AND category == "sync"' > $W/sync.log 2>&1 &
echo $! > $W/logstream.pid
HAS() { [ -f "$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)/Documents/Notizbuch/$1/meta.json" ] && echo "da" || echo "fehlt"; }
```

3a Control with the app installed now (only if it is older than this branch): report its build number
(`plutil -extract CFBundleVersion raw "$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch app)/Info.plist"`).
If it is lower than `$NUM`: `xcrun simctl terminate $SIM de.beiglboeck.notizbuch; xcrun simctl launch $SIM
de.beiglboeck.notizbuch; xcrun simctl openurl $SIM "notizbuch://setup?url=$B&key=testkey"`, tap Open (if iOS asks)
and Apply, close the settings (`xcrun simctl openurl $SIM "notizbuch://debug/settings?close"`). Wait 45 s. Screenshot
`a01-alte-app` (library; expected: the line at the bottom says "Sync: …" with an error, not "Synced …"). `HAS $G1` →
expected `fehlt` (the old app never gets past the broken entries). If the installed app is not older, skip 3a and say so.

3b The new app: `xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app`, terminate,
launch, setup link to `$B` as in 3a (Apply, close the settings). Wait 45 s. Screenshot `a02-neue-app`. Expected:

- the bottom line says "Synced HH:MM" (no "Sync: …" error), and "Nach den kaputten" is in the library (scroll or open
  the "All" view if needed; screenshot `a03-nach-den-kaputten` showing it);
- `HAS $G1` → `da`;
- `$W/sync.log` has exactly one line "Bibliothek nachsichtig gelesen, 11 Stellen: …" (report it verbatim; expected:
  …0001 pageCount, …0002 pageCount, …0003 title, …0004 created, modified, …0005 kind, …0006 "pdfVersion, pageCount,
  deleted, folder, titleSet, source, copiedFrom", "Eintrag 7: ID keine UUID → übergangen", …0008 kind, …0009 kind,
  …0010 title, …0011 "pdfVersion, pagesVersion"; nothing else "übergangen") and no line "Abgleich der Bibliothek
  gescheitert";
- the repaired ones are on the device: `HAS` for `0B1B0000-0000-4000-8000-0000000000NN` with NN = 02 03 04 05 06 08 10 11
  → `da` each (05 and 08 as notebooks), 01 and 09 (tombstones) → `fehlt`; on the server everything is unchanged (the
  app uploads nothing it only repaired):

```sh
curl -s -H "$H" "$B/api/library?alle=1" | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const e of JSON.parse(s).docs.filter(e=>/^0B1B|kaputt/.test(e.id)))console.log(e.id,JSON.stringify({title:e.title,kind:e.kind,pageCount:e.pageCount,deleted:e.deleted,modified:e.modified}))})'
```

  (expected: …0005 still without kind, …0008 still "video", …0002 still without pageCount, …0011 still with pdfVersion
  1e+300: the app keeps its repaired copies locally and uploads nothing, because nothing changed on the device). Report
  the output.

Wait another 45 s and check `$W/sync.log` again: still only the one "nachsichtig" line (it logs only when something
changes), no "gescheitert".

## 4. New server (this branch) with the same broken entries

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8796 -sTCP:LISTEN       # must be empty
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8796 --inspector-port 9236 --var SECRET:testkey --persist-to $W/persist-neu > $W/wrangler-neu.log 2>&1 &
echo $! > $W/wrangler-neu.pid
B2=http://127.0.0.1:8796
curl -s -H "$H" $B2/api/library | head -c 200     # wait (max 2 min) until JSON
cd $N && BASE=$B2 KEY=testkey $NODEBIN/node test/bibliothek/kaputt.mjs $W/neu-library.json | tee $W/kaputt-neu.json
G2=$($NODEBIN/node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).gueltig)' $W/kaputt-neu.json); echo $G2
cd $N/server && BASE=$B2 KEY=testkey $NODEBIN/node test/eintrag.mjs > $W/server-eintrag.log 2>&1; echo "exit $?"; tail -1 $W/server-eintrag.log
```

Then the old app's strict reading of this server's real answer (the decode test reads `neuer-server.json` from a
folder): `mkdir -p $W/neu && cp $W/neu-library.json $W/neu/neuer-server.json && cp $N/test/bibliothek/alter-server.json
$W/neu/ && $W/bibliothek-test $W/neu | grep -E "neuer Server|alter Server: App 372|alle richtig|Fehler"` → expected
"neuer Server: App 372 liest alle 11 …" ✓, "neuer Server: neue App liest alles auf Anhieb" ✓, `alle richtig`. Report
the lines.

Point the app to `$B2` (setup link, Apply, close the settings), wait 45 s, screenshot `a04-neuer-server`. Expected:
"Synced HH:MM", `HAS $G2` → `da`, no new "nachsichtig" or "gescheitert" line in `$W/sync.log` since the switch. Report.

The server test above: expected `59 passed, 0 failed`; report FAIL lines verbatim.

## 5. Report and cleanup

Report: FETCH_HEAD, `$NUM`, the build results with every `error:` line, the decode test output, each of 3a, 3b, 4 (✓
or what differs, with screenshot names and the log lines asked for), and the path of `$OUT`. Write the same report to
`$OUT/bericht.md`. If something fails: don't fix code; report what you saw.

```sh
kill $(cat $W/wrangler-alt.pid) $(cat $W/wrangler-neu.pid) $(cat $W/logstream.pid) $(cat $W/caffeinate.pid) 2>/dev/null
lsof -iTCP:8795 -sTCP:LISTEN; lsof -iTCP:8796 -sTCP:LISTEN     # both empty now
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
cp $W/prefs-backup.plist "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"   # its settings as before
cp $W/*.log $W/*.json $OUT/ 2>/dev/null
[ -f $W/walter-vorher ] || xcrun simctl uninstall $SIM de.beiglboeck.notizbuch.walter   # only Walter's, if step 1 added it
```

Leave `de.beiglboeck.notizbuch` installed (the new Debug build) and the simulator booted as it was. `$W` can go after
the report. The documents the app took over from the two test servers ("Nach den kaputten" and the repaired broken
ones) stay in its test library; that is fine (it is the simulator's throwaway library).

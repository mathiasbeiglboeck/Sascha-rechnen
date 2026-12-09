# RC round 2 on the MacBook Pro: eraser rings, package for the iPad (9.12.)

Branch `claude/project-thread-g5a79k`, after round 1 (`rc-runde.md`, all passed with 313). Change since then: in
eraser mode the width dots are rings of 6, 8.5, 11, 13.5, 17 pt (before, the smallest was a 3 pt ring that looked like
a filled dot). This round only checks that on a screenshot and builds the signed package for the iPad (NOT
installed). All rules of `rc-runde.md` apply (read its “Rules” section first): no code changes, nothing installed, no
device, load check before booting the simulator and before each xcodebuild, only simulator
91F50B23-AB29-42E8-AB32-9C7ADC4FFF59, never uninstall de.beiglboeck.notizbuch, never touch the live helper, real
folders, iCloud Drive, the real server or Sascha/notizbuch-zugang.txt.

1. Section 0 of `rc-runde.md`, but `OUT=$S/notizbuch-patches/radierer-1209-2`. Also check
   `git -C $REPO merge-base --is-ancestor eef088b FETCH_HEAD && echo "has eef088b"` (must print it).
2. Section 1 of `rc-runde.md` (Debug build), report as there.
3. The app without a server (no wrangler, no setup link):
   ```sh
   xcrun simctl list devices | grep $SIM     # boot only if Shutdown (after the load check)
   xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND eventMessage CONTAINS "-Debug:"' > $W/app.log 2>&1 &
   xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
   xcrun simctl launch $SIM de.beiglboeck.notizbuch
   ```
   Then `notizbuch://debug/folder`, `notizbuch://debug/new` (a new notebook opens).
4. `notizbuch://debug/tool?mode=eraser&edit&width=0` → screenshot `40-rings-width1`;
   `notizbuch://debug/tool?mode=eraser&width=4` → screenshot `41-rings-width5`;
   `notizbuch://debug/tool?mode=pen&width=0` → screenshot `42-pen-dots`. Report for each: are all five eraser sizes
   rings (also the smallest), which one is dark, and do the pen dots look as before (filled, smallest tiny).
   Then `notizbuch://debug/tool?mode=eraser&width=2`, `notizbuch://debug/erasertest` → report the
   „Radierer-Debug: …“ line (expected `Radius 8 pt … 7 von 40`). `notizbuch://debug/close`.
5. Section 7 of `rc-runde.md` (Release package `radierer-$NUM`, signed, NOT installed), report as there.
6. Cleanup: stop the `log stream` and caffeinate, `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`, shut the
   simulator down only if this round booted it. Copy the screenshots, `app.log` and the error/warning lines of both
   build logs to `$OUT`, then `rm -rf $W`. Keep `$PK`.

Report per step: done or failed, the values and lines asked for, what you see on the screenshots, the package listing.

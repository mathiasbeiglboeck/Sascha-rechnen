# Mac test: search in the printed text of PDFs (app)

Branch `claude/project-thread-l6f0tg`. New: `Notizbuch/PDFFind.swift`; changed: `CanvasController.swift`,
`EditorView.swift`. Test files here: `pdfs.mjs` (builds the test PDFs), `pixel.mjs` (checks a screenshot).
Nothing on the server or the helper changes. Round 1 (3557b07, 6.12.): both builds clean, every step passed except S13
(the last word of a long page stayed behind the keyboard). Since then: the canvas gets a larger bottom margin while the
search keyboard is up (S13 to S13d), highlights in the palette orange instead of yellow, tz6o1q merged in.

## 0. Rules

- Load check first: read the last 300 lines of `~/Library/Application Support/BetterNotes-Helfer/helfer.log` (read
  only). Lernwort lines in the last 10 minutes: Sascha is practising. Do not boot simulators or run xcodebuild; check
  again every 5 minutes, at most 30 minutes.
- Another session may be testing on simulator A at the same time. Before booting or installing: `ps aux | grep -E
  "xcodebuild|simctl" | grep -v grep`. If another session's simctl or xcodebuild is running on A, wait (check every
  5 minutes, at most 30 minutes) and say so in the report.
- Work only in a fresh temp folder from `git archive`. Install nothing. Put
  `~/Documents/ClaudeCode/Sascha/.notizbuch-tools/node-v22.23.4-darwin-arm64/bin` first in PATH.
- Never open notizbuch-zugang.txt or any config.json of his helper. Never contact `*.workers.dev`. Do not run
  notizbuch-server-aktualisieren.sh or any einrichten.sh. Do not touch Mathias' documents or his helper.
- Simulators only, no real devices. No pushes, no commits. If something needs a code change, report the exact error
  text and propose a minimal diff.

## 1. Build

```sh
export PATH=~/Documents/ClaudeCode/Sascha/.notizbuch-tools/node-v22.23.4-darwin-arm64/bin:$PATH
REPO=~/Documents/ClaudeCode/notizbuch-v3; cd $REPO
git fetch origin claude/project-thread-l6f0tg
C=<commit from the job instructions>
T=$(mktemp -d); export T; mkdir -p $T/src $T/shots
git archive $C native/Notizbuch | tar -x -C $T/src
cd $T/src
xcodebuild -project native/Notizbuch/Notizbuch.xcodeproj -target Notizbuch -configuration Debug \
  -sdk iphonesimulator SYMROOT=$T/build CODE_SIGNING_ALLOWED=NO build 2>&1 | tail -40
xcodebuild -project native/Notizbuch/Notizbuch.xcodeproj -target Notizbuch -configuration Release \
  -sdk iphonesimulator SYMROOT=$T/build-release CODE_SIGNING_ALLOWED=NO build 2>&1 | tail -20
node native/Notizbuch/test/suche/pdfs.mjs $T/pdfs
```

Report every error and every warning in PDFFind.swift, CanvasController.swift and EditorView.swift verbatim (both
configurations). A compile error stops here: report it with the smallest fix as a diff.

## 2. Simulator A

```sh
A=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59     # iPad Pro 11-inch (M4), iOS 27.0; always by UDID, never "booted"
xcrun simctl boot $A 2>/dev/null; xcrun simctl bootstatus $A
xcrun simctl install $A $T/build/Debug-iphonesimulator/Notizbuch.app
DATA=$(xcrun simctl get_app_container $A de.beiglboeck.notizbuch data); mkdir -p "$DATA/Documents"
cp $T/pdfs/*.pdf "$DATA/Documents/"
xcrun simctl spawn $A log stream --style compact \
  --predicate 'process == "Notizbuch" AND eventMessage CONTAINS "Find-Debug"' > $T/find.log 2>&1 &
xcrun simctl launch $A de.beiglboeck.notizbuch; sleep 3
u() { xcrun simctl openurl $A "notizbuch://debug/$1"; sleep ${2:-1.5}; }
shot() { xcrun simctl io $A screenshot $T/shots/$1.png >/dev/null 2>&1; }
```

The app is in portrait (834 × 1210 points, 2 pixels per point). `u 'find?q=banach&hits=0'` opens the search with
that text (like the magnifier and typing). 0.8 s later find.log gets one line „Find-Debug: …“ with: open or closed,
the text, the status shown in the field („1 of 7“), the number of hits, pages read, how many highlight layers are
placed („Flächen“), how long the last search took („zuletzt fertig nach … ms“), the current hit (page, number on the
page, x…y in page points of that page; a page is 768 points wide), „im Fenster x a…b y c…d“ (the current hit on
screen, points), for a hit over two lines also „Zeilen im Fenster [x a…b y c…d] [x …]“, the bottom margin of the
canvas („unterer Rand B (Tastatur +E)“: E > 0 only while the search keyboard is up) and the free band below the search
field („frei top…bottom“, bottom = above the keyboard). `&hits=N` adds every hit of page N: „[x0,y0,x1,y1]“, one box
per line of the hit. Check the screen with `node $T/src/native/Notizbuch/test/suche/pixel.mjs $T/shots/X.png a b c d`
(a…d from „im Fenster“; for a hit over two lines once per line, from „Zeilen im Fenster“): it must print „ok“. Also
look at every screenshot yourself. Colors: the current hit is a stronger orange with an orange ring, all other hits a
pale orange; nothing yellow anymore.

Timing: the first search after a launch is slow in the simulator (round 1: 2.1 s, keyboard start-up; later searches
30–300 ms), and a jump ends with a 0.45 s pulse around the hit. So take each screenshot only once the log line shows
the expected count, at least 1 s after it (for S2 wait 3 s).

Steps (after each: one find.log line, a screenshot, and pixel.mjs where a current hit exists):

| # | Command | Expected (boxes measured in round 1, ±3) |
|---|---|---|
| S1 | `u 'import?file=suche.pdf' 3` | The PDF opens. The bar shows a magnifier right of the page overview button; the bar is complete (new lasso menu and palette from tz6o1q do not matter here). Screenshot s1 |
| S2 | `u 'find?q=banach&hits=0' 3` | Field under the bar with „banach“ and „1 of 7“. Current: page 0 nr 0, box [120,98,186,115]. Orange box with ring on BANACH. Keyboard up; „Tastatur +E“ with E > 0. s2 |
| S3 | `u 'find?step=next&hits=1'` | „2 of 7“, page 1 nr 0. Page 1 boxes [92,169,139,186] and [169,169,215,186]. The view jumped to page 2, the other Banach there is pale orange (no ring). s3 |
| S4 | `u 'find?step=next&hits=2'` | „4 of 7“ after a second next (run step twice; log both). Page 2 is the rotated text: box [370,713,390,767] (tall and narrow). s4 |
| S5 | `u 'find?step=next&hits=4'` (twice more) | „6 of 7“: page 4 (/Rotate 90, shown landscape), box [699,158,713,197] (tall and narrow, at the right edge near the top). s5 |
| S6 | `u 'find?step=next&hits=5'` | „7 of 7“: page 5 (CropBox), box [255,251,337,281]. s6 |
| S7 | `u 'find?step=next'` then `u 'find?step=prev'` | Next wraps to „1 of 7“ (page 0), prev back to „7 of 7“ |
| S8 | `u 'find?q=wahrscheinlichkeitstheorie&hits=0'` | „1 of 1“, 2 boxes: [276,117,407,134] and [92,137,135,154] (hyphenated at the line end); pixel.mjs per line. s8 |
| S9 | `u 'find?q=well-known'`, `u 'find?q=strasse'`, `u 'find?q=MULLER'`, `u 'find?q=finden'`, `u 'find?q=sans%20serif'` | Each „1 of 1“ (ß = ss, no accents or case, ligature fi) |
| S10 | `u 'find?q=zzzz'` | „No results“, 0 boxes, no orange on screen. s10 |
| S11 | `u 'find?submit&q=banach'` | 7 hits again; current is the first hit at or below the top of the view (if the view is still at the top of page 0: „1 of 7“, BANACH) |
| S12 | `u 'find?close'` | „zu“, 0 Flächen, „Tastatur +0“; no field, no keyboard, no orange (pale or strong) on screen. s12 |
| S13 | `u 'status?tap=clock' 2`, `u 'import?file=lang.pdf' 3`, `u 'find?q=zielwort&hits=0' 3` | „1 of 1“, box [92,17822,141,17837]. **Round 1 failed here.** Now: „Tastatur +E“ with E > 0, and „im Fenster“ y lies inside „frei top…bottom“ (above the keyboard top). pixel.mjs ok, the word is visible above the keyboard and orange. „zuletzt fertig nach“ well under 1000 ms. s13 |
| S13b | By hand: put one finger in the middle of the page, drag it upward (toward the top of the screen) by about 300 points, let go; wait 2 s; `u 'find?hits=0'` | The view springs back to where it was in S13, not further: „oben y“ as in S13 (±5), the hit still above the keyboard and orange (round 1's idea would have sprung back behind the keyboard). s13b |
| S13c | With the field still open, hide only the keyboard with the simulator tool (the keyboard's hide key, bottom right); wait 2 s; `u 'find?hits=0'`. Then tap into the search field; wait 2 s; `u 'find?hits=0'` | After hiding: field still there with „1 of 1“, „Tastatur +0“, „unterer Rand“ as in S12, „frei“ reaches down to the bottom again; the view has settled at the normal end of the page (below the last line only the usual margin, no white gap the size of the keyboard), the hit visible. s13c. After tapping the field: keyboard back, „Tastatur +E“ again, and the hit was moved up above the keyboard („im Fenster“ y inside „frei“). s13c2 |
| S13d | `u 'find?close' 2` | „zu“, „Tastatur +0“, „unterer Rand“ as in S12. The view is back at the normal end of the page, no white gap the size of the keyboard. s13d |
| S14 | `u 'find?q=line'` | About „1000“ hits: the count shows „n of 1000“ (Top line + 999 filler lines). Scroll a little by hand (drag): pale orange boxes on every line, no gaps, nothing frozen. s14 |
| S15 | `u 'find?q=mitte%20des'` | „1 of 1“, box [92,8952,146,8968] (spans both words) |
| S16 | `u 'find?close'`, `u 'status?tap=clock' 2`, `u 'import?file=ohnetext.pdf' 3`, `u 'find?q='` | Status „No text in this PDF“ |
| S17 | `u 'find?close'`, `u 'status?tap=clock' 2`, `u 'new' 3`, `u 'find?q=x'` | A notebook: no magnifier in the bar; the link changes nothing (closed, no field) and the search text stays the old one (round 1 stored „x“). s17 |

Then by hand with the simulator tool (taps), on suche.pdf again (`status?tap=clock`, `import?file=suche.pdf`):
- H1: tap the magnifier. The field appears under the bar with the cursor in it (keyboard up). It holds the last search
  text: empty after S16 (round 1 showed „x“ from S17 here, which is fixed). Type „banach“. Screenshot h1.
- H2: tap the down arrow in the field twice, then the up arrow once: the count changes like in S3/S7. Screenshot h2.
- H3: tap the ✕: field and highlights gone. Tap the magnifier again: the field comes back with „banach“ and the hits.
- H4: with the field open, pinch-zoom or double-tap if the tool can; the boxes stay on the words. Screenshot h4.

## 3. iPhone (optional, only if the load is low)

Install the same Debug build on the existing iPhone Air simulator (iOS 27.0; `xcrun simctl list devices available`,
create none), import suche.pdf, then `find?q=banach` and one screenshot: the bar (view mode with „Edit“) shows the
magnifier; the field spans the width under the bar; the count fits.

## 4. Report

For every step: the find.log line, pixel.mjs output, and what the screenshot shows. Keep the screenshots in
`~/Documents/ClaudeCode/Sascha/notizbuch-patches/suche-app/`. Mention anything odd: slow steps, a highlight off its
word, layout clipping in the bar or the field, crashes (then the last 50 lines of the device log for the app).
Clean up: `xcrun simctl uninstall $A de.beiglboeck.notizbuch`, kill the log stream, delete $T.

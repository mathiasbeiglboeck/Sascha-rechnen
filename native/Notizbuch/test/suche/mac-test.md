# Mac test: search in the printed text of PDFs (app)

Branch `claude/project-thread-l6f0tg`. New: `Notizbuch/PDFFind.swift`; changed: `CanvasController.swift`,
`EditorView.swift`. Test files here: `pdfs.mjs` (builds the test PDFs), `pixel.mjs` (checks a screenshot).
Nothing on the server or the helper changes. Not verified anywhere yet: the Swift compiles (no toolchain on Linux).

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

The app is in portrait (834 × 1194 points, 2 pixels per point). `u 'find?q=banach&hits=0'` opens the search with
that text (like the magnifier and typing). 0.8 s later find.log gets one line „Find-Debug: …“ with: open or closed,
the text, the status shown in the field („1 of 7“), the number of hits, pages read, how many highlight layers are
placed („Flächen“), how long the last search took („zuletzt fertig nach … ms“), the current hit (page, number on the
page, x…y in page points of that page; a page is 768 points wide), „im Fenster x a…b y c…d“ (the current hit on
screen, points) and the free band below the search field. `&hits=N` adds every hit of page N: „[x0,y0,x1,y1]“, one
box per line of the hit. Check the screen with `node $T/src/native/Notizbuch/test/suche/pixel.mjs $T/shots/X.png a b
c d` (a…d from „im Fenster“): it must print „ok“. Also look at every screenshot yourself.

Steps (after each: one find.log line, a screenshot, and pixel.mjs where a current hit exists):

| # | Command | Expected |
|---|---|---|
| S1 | `u 'import?file=suche.pdf' 3` | The PDF opens. The bar shows a magnifier right of the page overview button. Screenshot s1 |
| S2 | `u 'find?q=banach&hits=0'` | Field under the bar with „banach“ and „1 of 7“. Current: page 0 nr 0, box about [121,102,186,115] (±3 x, ±6 y). Orange box with ring on BANACH. Keyboard may be up. s2 |
| S3 | `u 'find?step=next&hits=1'` | „2 of 7“, page 1 nr 0. Page 1 boxes about [93,172,139,186] and [169,172,216,186]. The view jumped to page 2, the other Banach there is light orange (paler, no ring). s3 |
| S4 | `u 'find?step=next&hits=2'` | „4 of 7“ after a second next (run step twice; log both). Page 2 is the rotated text: box about [375,713,391,767] (tall and narrow). s4 |
| S5 | `u 'find?step=next&hits=4'` (twice more) | „6 of 7“: page 4 (/Rotate 90, shown landscape, 543 points high), box about [700,159,711,197] (tall and narrow, at the right edge near the top). s5 |
| S6 | `u 'find?step=next&hits=5'` | „7 of 7“: page 5 (CropBox), box about [256,258,338,282]. s6 |
| S7 | `u 'find?step=next'` then `u 'find?step=prev'` | Next wraps to „1 of 7“ (page 0), prev back to „7 of 7“ |
| S8 | `u 'find?q=wahrscheinlichkeitstheorie&hits=0'` | „1 of 1“, 2 boxes: about [276,121,408,135] and [93,140,136,154] (the word is hyphenated at the line end). s8 |
| S9 | `u 'find?q=well-known'`, `u 'find?q=strasse'`, `u 'find?q=MULLER'`, `u 'find?q=finden'`, `u 'find?q=sans%20serif'` | Each „1 of 1“ (ß = ss, no accents or case, ligature fi) |
| S10 | `u 'find?q=zzzz'` | „No results“, 0 boxes, no orange on screen. s10 |
| S11 | `u 'find?submit&q=banach'` | 7 hits again; current is the first hit at or below the top of the view (if the view is still at the top of page 0: „1 of 7“, BANACH) |
| S12 | `u 'find?close'` | „zu“, 0 Flächen; no field, no orange (light or strong) on screen. s12 |
| S13 | `u 'status?tap=clock' 2`, `u 'import?file=lang.pdf' 3`, `u 'find?q=zielwort&hits=0'` | „1 of 1“, box about [93,17825,142,17838]; the view jumped to the bottom of the long page, the word is visible and orange. „zuletzt fertig nach“ well under 1000 ms. s13 |
| S14 | `u 'find?q=line'` | About „1000“ hits: the count shows „n of 1000“ (Top line + 999 filler lines). Scroll a little by hand (drag): light orange boxes on every line, no gaps, nothing frozen. s14 |
| S15 | `u 'find?q=mitte%20des'` | „1 of 1“, box about [93,8955,…,8968] (spans both words) |
| S16 | `u 'find?close'`, `u 'status?tap=clock' 2`, `u 'import?file=ohnetext.pdf' 3`, `u 'find?q='` | Status „No text in this PDF“ |
| S17 | `u 'find?close'`, `u 'status?tap=clock' 2`, `u 'new' 3` | A notebook: no magnifier in the bar; `u 'find?q=x'` changes nothing (closed, no field). s17 |

Then by hand with the simulator tool (taps), on suche.pdf again (`status?tap=clock`, `import?file=suche.pdf`):
- H1: tap the magnifier. The field appears under the bar with the cursor in it (keyboard up). Type „banach“ if the
  tool can type; otherwise skip typing. Screenshot h1.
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

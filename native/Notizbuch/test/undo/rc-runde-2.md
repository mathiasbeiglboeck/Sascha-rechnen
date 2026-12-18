# RC round 2 on the MacBook Pro: struck-through text far down the page

Branch `claude/project-thread-mhcz4s` (commit given in the job, or newer). Round 1 (`rc-runde.md`, report in
`Sascha/notizbuch-patches/undo-366/bericht.md`) found: the source line was always right, but the struck-through text the
Mac wrote for Claude slipped, the more the lower on the page ("Paragraph 3" instead of "Paragraph 3 recalls", nothing
at paragraph 9). Cause: PDFKit's `characterBoundsAtIndex` skips the line ends of `page.string` on macOS 27.2. Now
`stelle.js` takes each character's box from a PDFKit selection of exactly that character. Also new: the pink frame in
`stelle.png` sits 4 bp outside the mark (before it lay on a single stroke), and the undo answer starts with "Undone."
without the thin arrow. The app is unchanged.

This round checks only that: the real PDFKit probe (now down the whole page) and strikes at several depths in the
simulator, plus one undo. Throwaway server and folders as in round 1; nothing real is touched.

## Rules

All rules of `rc-runde.md` apply unchanged (read its "Rules" section from the same commit): only the MacBook Pro; only
simulator `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` by UDID; load check in the live helper's `helfer.log` first (read only);
wait while another session's xcodebuild/simctl runs; never touch the live helper, real project folders, iCloud Drive, the
real server or `Sascha/notizbuch-zugang.txt`; never uninstall `de.beiglboeck.notizbuch`; no installs on real devices, no
archive or upload, no code changes of your own; never answer keychain or "SimulatorTrampoline" dialogs; `caffeinate`
during the round.

## 0. Setup

As step 0 of `rc-runde.md` (fetch, `$NUM`, archive to `$W`, `caffeinate`), but with `W=$(mktemp -d /tmp/bn-undo2-XXXX)`
and `OUT=$S/notizbuch-patches/undo2-$NUM`. Skip the Walter line (no Walter build in this round).

## 1. The real PDFKit probe

```sh
cd $N && PATH=$NODEBIN:$PATH $NODEBIN/node claude-fragen/test/stelle-probe-mac.mjs $OUT > $W/stelle-probe.log 2>&1; echo "exit $?"; cat $W/stelle-probe.log
```

Expected: `17 ok, 0 fehlgeschlagen`. Among them "jede Absatzzeile beginnt mit ihrem „Paragraph K recalls“, auch unten
auf der Seite" (paragraphs 3 to 16, the whole page) and the two lines

- `- durchgestrichen (main.tex, Zeile 6): „the limit exists“; die gedruckte Zeile: „We study optimal transport problems with martingale constraints. Hence the limit exists and“`
- `- durchgestrichen (main.tex, Zeile 34): „Paragraph 14 recalls“; die gedruckte Zeile: „Paragraph 14 recalls that a martingale is a process whose …“`

Look at `$OUT/stelle-probe.png` and `$OUT/stelle-probe-unten.png`: a blue line through "the limit exists" resp.
"Paragraph 14 recalls", and a pink frame a little outside it, clearly visible. Report the log and what the pictures
show. If a check fails, report its FAIL line verbatim and still do 2–4.

## 2. Debug build, local server, test helper, app

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take 8796 and adapt B)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
echo $! > $W/wrangler.pid
B=http://127.0.0.1:8795; H="Authorization: Bearer testkey"
# wait (max 2 min) until this answers with JSON:
curl -s -H "$H" $B/api/library | head -c 200
cd $N && BASE=$B KEY=testkey DELAY=8 $NODEBIN/node test/undo/undo-sim-helfer.mjs > $W/sim-helfer.json 2> $W/sim-helfer.err &
echo $! > $W/sim-helfer.pid
# wait (max 4 min) until $W/sim-helfer.json has a line
```

No server tests in this round (they would leave an entry that stops the app's sync). Then define `J`, `DOC`, `TMP`,
`PROJ`, `FAKE`, `STELLE`, `ASKS`, `WAIT`, `SRC` and `SENT` exactly as in step 2c of `rc-runde.md`, but with this `SRC`:

```sh
SRC() { grep -nE "^(Paragraph|Revised) (3|9|16|22|27) " $PROJ/main.tex | cut -c1-40; }
```

The fake Claude now revises any paragraph K ("Paragraph K recalls" → "Revised K recalls"), but only if the helper wrote
`durchgestrichen (main.tex, Zeile 3+2K): „…“`, i.e. with the struck text.

Then the Debug app exactly as step 3 of `rc-runde.md` (back up its settings, `log stream`, install
`$W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app`, launch, `setup?url=$B&key=testkey`, Open/Apply,
`O "settings?close"`, define `O`).

## 3. Strikes at five depths

`O "folder?name=Seminar"`, `O "open?id=$DOC"`. Then for K = 3, 9, 16, 22 (page 1, the last two near its bottom) and
27 (page 2), one after the other:

`O "strike?text=Paragraph%20K%20recalls&ask=write"` (K as a number) → `WAIT` → next K.

After K = 22: screenshot `v01-strikes` of the lower part of page 1 if you can scroll there, otherwise of what is visible.

Then:

- `ASKS` → five `write | answered` asks, each answer "Done (test): the struck words are in paragraph K (main.tex,
  line 3+2K); I revised them." (K = 3, 9, 16, 22, 27 → lines 9, 21, 35, 47, 57).
- `SRC` → lines 9, 21, 35, 47, 57 start with "Revised K recalls".
- `SENT` → five lines, each exactly `- durchgestrichen (main.tex, Zeile L): „Paragraph K recalls“; die gedruckte Zeile:
  „Paragraph K recalls that a martingale is a process whose …“ [with stelle.png]` (the printed line may end with a word
  split by a hyphen). Report all five verbatim.
- `cat $STELLE` → five lines with status 0, characters and a picture.
- Copy the pictures: `for f in $TMP/home/chats/*/fragen/*/stelle.png; do cp "$f" $OUT/stelle-$(basename $(dirname "$f") | cut -c1-8).png; done`
  and look at two of them (paragraph 3 and 27): the stroke through "Paragraph K recalls" and a visible pink frame a little
  outside it.

## 4. One undo

`O "card?ask=<id of the paragraph 22 ask>"` → tap ↶ → "Undo This Edit" → within about 20 s the card shows "Undone. The
source is back to how it was before this edit (main.tex); later changes elsewhere stay. Your stroke is back." (starting
with the bold word "Undone.", no arrow in front) → screenshot `v02-undone`. Close the card. `SRC` → line 47 "Paragraph
22 recalls" again.

## 5. Report and cleanup

Report: FETCH_HEAD, `$NUM`, the build result, step 1 (log and pictures), the outputs of step 3 (`ASKS`, `SRC`, `SENT`
verbatim, `STELLE`, what the two pictures show), step 4, and the path of `$OUT`. Write the same report to
`$OUT/bericht.md`. If something fails: don't fix code; report what you saw (`tail -40 $TMP/helfer.out`, app.log lines,
screenshot).

Cleanup as step 11 of `rc-runde.md` (kill what you started by PID, port free, restore the app's settings, copy logs and
`helfer.out`, `calls.jsonl`, `stelle-echt.jsonl` to `$OUT`), without the Walter line. Leave `de.beiglboeck.notizbuch`
installed and the simulator booted.

# RC round on the MacBook Pro: voice Ask when the speech model doesn't come (21.12.)

Branch `claude/project-thread-xjyzgf` (commit given in the job, or newer). It is `claude/project-thread-99xvsb` cf56955
(Walter's build 403 = Mathias' app 398 in Walter's edition) plus this fix.

The finding (21.12.): in Walter's app on his new iPad Air 13″, Speak stayed at "Loading the German speech model …"
forever, in English too; on Mathias' iPad Pro the German model came after a while. The app waited for the whole
download before it listened, without progress and without a time limit.

The fix:
- The download now runs in the background (once per language, it goes on when the field closes) and the field shows
  how far it is: "Loading the German speech model … 37%".
- If Apple's older recognizer (SFSpeechRecognizer) can listen instead, the field waits at most 3 s from the start of
  the download; then the older one listens and the field says "German model still loading 37% – the standard
  recognizer listens for now". On the next opening, while it is still loading, it doesn't wait at all. Once the model
  is there, it is used from the next opening on.
- Without the older recognizer: it waits (at most 20 min, at most 90 s without progress), then fails with "German
  model still loading 25% – try again later or tap EN". Tapping EN (DE) starts over in that language, with everything
  said so far; tapping the microphone tries again.
- Walter's app starts in the iPad's language (German if the iPad is German, else English); Mathias' app stays German.
  A language chosen once (DE|EN) is remembered in both.

Since 405 (after the first round, 21.12., report `notizbuch-patches/sprache-404/bericht-modell.md`): what the recognizer
says (the model is loading, the standard recognizer listens) shows only while the microphone is on, and goes away with
a language switch or a new recognizer (before: "… listens for now" while paused, and the other language's loading text
after switching back); switching the language after the give-up starts over (before: nothing happened); the give-up
message is shorter (it was cut off in Walter's narrower field); "37%" without a space (the line broke between the
number and "%"); the compiler warning at `VoiceInput.swift:378` (captured `self`) is gone.

Since 406 (from the re-check of 405, report `notizbuch-patches/sprache-405/bericht-modell-recheck.md`): choosing an
entry while no recognizer listens yet (on first use the field waits up to 3 s for the model) no longer loses the words:
the older recognizer steps in at once and recognizes the whole recording (`Sprache: beim Senden springt … ein`).
With a played model (`model=…`) the scripted field now also takes this real way when sending.

The simulator has neither SpeechAnalyzer nor a usable recognizer, so this round plays the download:
`debug/voice?model=fast|slow|stall|fail` (fast: the model is there after 2 s; slow: it takes 2 min; stall: stuck at
25 %; fail: no model), `&fallback=0|1` (whether the older recognizer can step in), `&stall=<s>`. Every `model=` starts
the played download anew; without `model=` it continues (like the real background download). The `Sprache-Debug:
state:` line now also names the listening recognizer (`Erkenner DebugEngine(analyzer)` = the model was there,
`DebugEngine(legacy)` = the older one stepped in, `keiner` = none yet) and `Modell …` (the played mode, or `echt`).

## Rules

All rules of `test/sprache/rc-runde.md` apply unchanged (read its "Rules" section from the same commit).

## Steps

The job says which round: the full one (M1–M7) or the re-check (R1–R7, from 405 on; R6–R7 from 406). Read
`native/Notizbuch/test/sprache/rc-runde.md` from the same commit (`git -C … show FETCH_HEAD:…`) and run, from it:

1. Step 0 (setup; `/tmp/bn-sprache-env.sh`).
2. Step 1 (the three builds and the warning list). Stop and report if a build fails. In the re-check also say whether
   the warning `VoiceInput.swift:378 … reference to captured var 'self'` is gone, and list every warning in
   `VoiceInput.swift`, `SpeechEngines.swift` and `VoicePanel.swift`.
3. Not step 2 (no server change).
4. Of step 3 only the first block (fresh server on 8798, install, setup link, Apply), then
   `. /tmp/bn-sprache-env.sh; O "settings?close"; O new; O "tool?mode=lasso&edit"`.
5. The checks M1–M7 (full round) or R1–R7 (re-check) below.
6. Step 5 (cleanup), and report as in step 6 (with M1–M7 or R1–R7 instead of 3a–3h), into `$OUT/bericht-modell.md`
   (full round) or `$OUT/bericht-modell-recheck.md` (re-check).

Each check opens the field on an empty spot. A helper for that (define it once, in the same shell block as the check):

```sh
FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }
```

Report the `LOG` lines verbatim. Times matter here: run each block as written, in one go.

- M1 The model comes quickly (2 s):
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?script=1&model=fast&fallback=1"; FIELD; sleep 0.5; shot m01-laedt; O voice; sleep 2.5; O voice; shot m01-fertig; LOG 8`
  → the first `state:` line has `Status „Loading the German speech model … NN%“` (some NN below 100) and
  `Erkenner keiner`; the second `Status „Listening – just talk“`, `Erkenner DebugEngine(analyzer)`; a line
  `Sprache: Erkenner DebugEngine(analyzer) (de)`. Screenshots: first the loading text with the percent in the field's
  status line, then "Listening – just talk".
- M2 The model takes long, the older recognizer steps in after 3 s, and sending works:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?cancel"; O "voice?model=slow&fallback=1"; FIELD; sleep 0.8; O voice; sleep 3; O voice; shot m02-einspringen; LOG 6`
  → first `Status „Loading the German speech model … N%“`, `Erkenner keiner`; then `Status „German model still
  loading N% – the standard recognizer listens for now“` (N about 1–5), `Erkenner DebugEngine(legacy)`,
  `Phase listening`. The screenshot shows that text in the field (two lines are fine; say if it is cut off).
  Then `. /tmp/bn-sprache-env.sh; O "voice?say=Was%20steht%20hier"; O "voice?choose=Ask"; sleep 3; LOG 3; Z stand`
  → `Sprache: fertig erkannt, 14 Zeichen, ask quick`; `Z stand` lists an ask `… gesprochen „Was steht hier“`.
- M3 Opening again while it still loads: no waiting:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; FIELD; sleep 0.8; O voice; LOG 3`
  → already the first `state:` line has `Erkenner DebugEngine(legacy)` and `German model still loading N% …` with a
  larger N than in M2 (the played download went on); no `Loading the German speech model` line after `FIELD`.
  Then `O "voice?cancel"`.
- M4 No older recognizer; switching the language while it loads:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?model=slow&fallback=0"; FIELD; sleep 4; O voice; O "voice?lang=en"; sleep 2; O voice; shot m04-englisch; sleep 2; O voice; LOG 10`
  → after 4 s still `Loading the German speech model … N%`, `Erkenner keiner`, `Phase listening` (it keeps
  waiting); after `lang=en`: `Sprache en`, `Status „Loading the English speech model … M%“` with a small M (English
  starts from 0), `Erkenner keiner`; the last `state:` line still English (no German status comes back). Then
  `. /tmp/bn-sprache-env.sh; O "voice?lang=de"; O "voice?cancel"; LOG 2`.
- M5 Stuck download without the older recognizer → a clear message:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?model=stall&fallback=0&stall=6"; FIELD; sleep 1; O voice; sleep 7; O voice; shot m05-aufgegeben; LOG 6`
  → first `Loading the German speech model … 25%`; after about 6 s `Phase failed`, `Status „German model still
  loading 25% – try again later or tap EN“`, `Erkenner keiner`; the screenshot shows the whole message. Then
  `. /tmp/bn-sprache-env.sh; O "voice?cancel&stall=90"; LOG 1`.
- M6 No model at all, the older recognizer listens without a note:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?model=fail&fallback=1"; FIELD; sleep 1.5; O voice; LOG 3; O "voice?cancel&model=off"`
  → `Status „Listening – just talk“`, `Erkenner DebugEngine(legacy)`; then `Modell echt`.
- M7 Which language a fresh field starts with:
  ```sh
  . /tmp/bn-sprache-env.sh
  xcrun simctl spawn $SIM defaults read -g AppleLanguages      # report it
  xcrun simctl terminate $SIM de.beiglboeck.notizbuch; sleep 1
  C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
  plutil -remove sprache.sprache "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"; echo "removed $?"
  xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter; sleep 4
  O "settings?close"; O "tool?mode=lasso&edit"
  ```
  (Walter's edition with the same data; if no notebook is open, `O new` first; "removed 1" is fine if the key was
  not set. `simctl spawn … defaults delete` doesn't reach the app's own settings, round 21.12.) Then
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?script=1"; FIELD; sleep 1; O voice; shot m07-walter; LOG 3; O "voice?cancel"`
  → `Sprache en` if AppleLanguages starts with an English entry (`de` if German). Then Mathias' edition again:
  ```sh
  . /tmp/bn-sprache-env.sh
  xcrun simctl terminate $SIM de.beiglboeck.notizbuch; sleep 1
  C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
  plutil -remove sprache.sprache "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"; echo "removed $?"
  xcrun simctl launch $SIM de.beiglboeck.notizbuch; sleep 4
  O "settings?close"; O "tool?mode=lasso&edit"
  ```
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?script=1"; FIELD; sleep 1; O voice; LOG 2; O "voice?cancel"`
  → `Sprache de`.

Not testable in the simulator: the real download, its real percentages, and the older recognizer itself (it needs a
device). Say so in the report.

## Re-check (from 405): R1–R7

R1–R5: the four faults of the first round; R6–R7 (from 406): sending while no recognizer listens yet. Run R6 and R7
right after R4, before R5 (they need Mathias' edition). `Q` is a quick `O` (it waits only `$2` seconds, default 0.4), for switches that
must come fast. Run each block as written, in one go, and report the `LOG` lines verbatim.

- R1 Back to a language whose model is there: no old loading text:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; Q() { xcrun simctl openurl $SIM "notizbuch://debug/$1"; sleep ${2:-0.4}; }; O "voice?script=1&model=fast&fallback=0"; FIELD; sleep 3.5; O voice; Q "voice?lang=en" 0.6; Q voice; Q "voice?lang=de" 1; O voice; sleep 3; O voice; shot r01-zurueck; LOG 10`
  → after 3.5 s `Sprache de`, `Status „Listening – just talk“`, `Erkenner DebugEngine(analyzer)`; after `lang=en`
  (the `Q voice` line) `Sprache en`, `Status „Loading the English speech model … N%“`, `Erkenner keiner`; every
  `state:` line from `lang=de` on, also the one 3 s later: `Sprache de`, `Status „Listening – just talk“`, never
  `Loading the English …` (the `lang=de` line itself may say `Erkenner keiner`, the later ones
  `Erkenner DebugEngine(analyzer)`). The screenshot shows "Listening – just talk".
  Then `. /tmp/bn-sprache-env.sh; O "voice?cancel"`.
- R2 The give-up message is short, and switching the language then starts over:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?model=stall&fallback=0&stall=5"; FIELD; sleep 7; O voice; shot r02-aufgegeben; LOG 3`
  → `Sprache de`, `Phase failed`, `Status „German model still loading 25% – try again later or tap EN“`; the
  screenshot shows the whole message in the field's status line (say if it is cut off or ends in "…"). Then
  `. /tmp/bn-sprache-env.sh; O "voice?lang=en"; O voice; sleep 6; O voice; shot r02-englisch; LOG 6`
  → the line of `lang=en` itself: `Sprache en`, `Phase listening` (not `failed`); the `O voice` line after it:
  `Status „Loading the English speech model … 25%“`, `Erkenner keiner`; about 5 s later again `Phase failed`,
  `Status „English model still loading 25% – try again later or tap DE“`. Then the microphone tries again:
  `. /tmp/bn-sprache-env.sh; O "voice?resume"; O voice; LOG 2; O "voice?lang=de"; O "voice?cancel&stall=90"; LOG 2`
  → the `O voice` line after `resume`: `Phase listening`, `Loading the English speech model … 25%`; after `lang=de`
  `Sprache de` (so the field starts German again in R3).
- R3 Pausing while the standard recognizer listens:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?model=slow&fallback=1"; FIELD; sleep 4; O voice; O "voice?pause"; shot r03-pause; O "voice?resume"; LOG 6`
  → first `Status „German model still loading N% – the standard recognizer listens for now“` (N about 1–5),
  `Erkenner DebugEngine(legacy)`, `Phase listening`; after `pause`: `Phase paused`, `Status „Paused – tap the
  microphone to go on“`; after `resume`: `Phase listening` and the "… listens for now" text again. The screenshot
  shows "Paused – tap the microphone to go on". Then `. /tmp/bn-sprache-env.sh; O "voice?cancel"`.
- R4 Paused before the standard recognizer steps in:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; Q() { xcrun simctl openurl $SIM "notizbuch://debug/$1"; sleep ${2:-0.4}; }; O "voice?model=slow&fallback=1"; FIELD; sleep 0.5; Q "voice?pause" 4; O voice; O "voice?resume"; LOG 6`
  → the `state:` line of `O voice` (4 s after the pause): `Phase paused`, `Status „Paused – tap the microphone to go
  on“`, `Erkenner DebugEngine(legacy)` (it stepped in while paused); after `resume`: `Phase listening`, `Status
  „German model still loading N% – the standard recognizer listens for now“`. Then
  `. /tmp/bn-sprache-env.sh; O "voice?cancel&model=off"`.
- R6 Sending in the first seconds, before the older recognizer would step in: it steps in at once:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; Q() { xcrun simctl openurl $SIM "notizbuch://debug/$1"; sleep ${2:-0.4}; }; O "voice?script=1&model=slow&fallback=1"; FIELD; sleep 0.3; Q "voice?say=Was%20ist%20das" 0.2; Q "voice?choose=Ask" 4; LOG 6; Z stand`
  → `Sprache: beim Senden springt DebugEngine(legacy) ein (de)`, then `Sprache: fertig erkannt, 11 Zeichen, ask quick`;
  no `Sprache: Erkenner DebugEngine(legacy) (de)` line after it (the wait for the model ended); `Z stand` lists a new
  ask `… gesprochen „Was ist das“`. (In the simulator the text comes from `say=` anyway; the line `beim Senden springt
  … ein` is what this check is about.)
- R7 Sending while the older recognizer already listens (as M2, now the real way in the scripted field):
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?model=slow&fallback=1"; FIELD; sleep 4; O voice; O "voice?say=Was%20steht%20hier"; O "voice?choose=Ask"; sleep 3; LOG 5; Z stand`
  → first `Erkenner DebugEngine(legacy)` with the "… listens for now" text; no `beim Senden springt` line;
  `Sprache: fertig erkannt, 14 Zeichen, ask quick`; `Z stand` lists an ask `… gesprochen „Was steht hier“`. Then
  `. /tmp/bn-sprache-env.sh; O "voice?model=off"; O voice; LOG 1` (`kein Feld`, `Modell echt`).
- R5 The give-up message in Walter's narrower field:
  ```sh
  . /tmp/bn-sprache-env.sh
  xcrun simctl terminate $SIM de.beiglboeck.notizbuch; sleep 1
  xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter; sleep 4
  O "settings?close"; O "tool?mode=lasso&edit"
  ```
  (if no notebook is open, `O new` first), then
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?script=1&model=stall&fallback=0&stall=5"; FIELD; sleep 7; O voice; shot r05-walter; LOG 3`
  → `Phase failed`, `Status „German model still loading 25% – try again later or tap EN“` (the language R4, R6 and
  R7 left: German); report the `Feld bei (…)` part (its width); the screenshot shows the whole message. Then Mathias' edition
  again:
  ```sh
  . /tmp/bn-sprache-env.sh
  O "voice?cancel&model=off&stall=90"
  xcrun simctl terminate $SIM de.beiglboeck.notizbuch; sleep 1
  xcrun simctl launch $SIM de.beiglboeck.notizbuch; sleep 4
  ```

Not testable in the simulator here either: the real download and the older recognizer itself.

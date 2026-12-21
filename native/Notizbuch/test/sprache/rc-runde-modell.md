# RC round on the MacBook Pro: voice Ask when the speech model doesn't come (21.12.)

Branch `claude/project-thread-xjyzgf` (commit given in the job, or newer). It is `claude/project-thread-99xvsb` cf56955
(Walter's build 403 = Mathias' app 398 in Walter's edition) plus this fix.

The finding (21.12.): in Walter's app on his new iPad Air 13″, Speak stayed at "Loading the German speech model …"
forever, in English too; on Mathias' iPad Pro the German model came after a while. The app waited for the whole
download before it listened, without progress and without a time limit.

The fix:
- The download now runs in the background (once per language, it goes on when the field closes) and the field shows
  how far it is: "Loading the German speech model … 37 %".
- If Apple's older recognizer (SFSpeechRecognizer) can listen instead, the field waits at most 3 s from the start of
  the download; then the older one listens and the field says "German model still loading (37 %) – the standard
  recognizer listens for now". On the next opening, while it is still loading, it doesn't wait at all. Once the model
  is there, it is used from the next opening on.
- Without the older recognizer: it waits (at most 20 min, at most 90 s without progress), then fails with "The German
  speech model is still loading (25 %). Try again later or switch the language."
- Walter's app starts in the iPad's language (German if the iPad is German, else English); Mathias' app stays German.
  A language chosen once (DE|EN) is remembered in both.

The simulator has neither SpeechAnalyzer nor a usable recognizer, so this round plays the download:
`debug/voice?model=fast|slow|stall|fail` (fast: the model is there after 2 s; slow: it takes 2 min; stall: stuck at
25 %; fail: no model), `&fallback=0|1` (whether the older recognizer can step in), `&stall=<s>`. Every `model=` starts
the played download anew; without `model=` it continues (like the real background download). The `Sprache-Debug:
state:` line now also names the listening recognizer (`Erkenner DebugEngine(analyzer)` = the model was there,
`DebugEngine(legacy)` = the older one stepped in, `keiner` = none yet) and `Modell …` (the played mode, or `echt`).

## Rules

All rules of `test/sprache/rc-runde.md` apply unchanged (read its "Rules" section from the same commit).

## Steps

Read `native/Notizbuch/test/sprache/rc-runde.md` from the same commit (`git -C … show FETCH_HEAD:…`) and run, from it:

1. Step 0 (setup; `/tmp/bn-sprache-env.sh`).
2. Step 1 (the three builds and the warning list). Stop and report if a build fails.
3. Not step 2 (no server change).
4. Of step 3 only the first block (fresh server on 8798, install, setup link, Apply), then
   `. /tmp/bn-sprache-env.sh; O "settings?close"; O new; O "tool?mode=lasso&edit"`.
5. The checks M1–M7 below.
6. Step 5 (cleanup), and report as in step 6 (with M1–M7 instead of 3a–3h), into `$OUT/bericht-modell.md`.

Each check opens the field on an empty spot. A helper for that (define it once, in the same shell block as the check):

```sh
FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }
```

Report the `LOG` lines verbatim. Times matter here: run each block as written, in one go.

- M1 The model comes quickly (2 s):
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?script=1&model=fast&fallback=1"; FIELD; sleep 0.8; O voice; shot m01-laedt; sleep 3; O voice; shot m01-fertig; LOG 8`
  → the first `state:` line has `Status „Loading the German speech model … NN %“` (some NN below 100) and
  `Erkenner keiner`; the second `Status „Listening – just talk“`, `Erkenner DebugEngine(analyzer)`; a line
  `Sprache: Erkenner DebugEngine(analyzer) (de)`. Screenshots: first the loading text with the percent in the field's
  status line, then "Listening – just talk".
- M2 The model takes long, the older recognizer steps in after 3 s, and sending works:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?cancel"; O "voice?model=slow&fallback=1"; FIELD; sleep 0.8; O voice; sleep 3; O voice; shot m02-einspringen; LOG 6`
  → first `Status „Loading the German speech model … N %“`, `Erkenner keiner`; then `Status „German model still
  loading (N %) – the standard recognizer listens for now“` (N about 1–5), `Erkenner DebugEngine(legacy)`,
  `Phase listening`. The screenshot shows that text in the field (two lines are fine; say if it is cut off).
  Then `. /tmp/bn-sprache-env.sh; O "voice?say=Was%20steht%20hier"; O "voice?choose=Ask"; sleep 3; LOG 3; Z stand`
  → `Sprache: fertig erkannt, 14 Zeichen, ask quick`; `Z stand` lists an ask `… gesprochen „Was steht hier“`.
- M3 Opening again while it still loads: no waiting:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; FIELD; sleep 0.8; O voice; LOG 3`
  → already the first `state:` line has `Erkenner DebugEngine(legacy)` and `German model still loading (N %) …` with a
  larger N than in M2 (the played download went on); no `Loading the German speech model` line after `FIELD`.
  Then `O "voice?cancel"`.
- M4 No older recognizer; switching the language while it loads:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?model=slow&fallback=0"; FIELD; sleep 4; O voice; O "voice?lang=en"; sleep 2; O voice; shot m04-englisch; sleep 2; O voice; LOG 10`
  → after 4 s still `Loading the German speech model … N %`, `Erkenner keiner`, `Phase listening` (it keeps
  waiting); after `lang=en`: `Sprache en`, `Status „Loading the English speech model … M %“` with a small M (English
  starts from 0), `Erkenner keiner`; the last `state:` line still English (no German status comes back). Then
  `. /tmp/bn-sprache-env.sh; O "voice?lang=de"; O "voice?cancel"; LOG 2`.
- M5 Stuck download without the older recognizer → a clear message:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?model=stall&fallback=0&stall=6"; FIELD; sleep 1; O voice; sleep 7; O voice; shot m05-aufgegeben; LOG 6`
  → first `Loading the German speech model … 25 %`; after about 6 s `Phase failed`, `Status „The German speech model is
  still loading (25 %). Try again later or switch the language.“`, `Erkenner keiner`. Then
  `. /tmp/bn-sprache-env.sh; O "voice?cancel&stall=90"; LOG 1`.
- M6 No model at all, the older recognizer listens without a note:
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?model=fail&fallback=1"; FIELD; sleep 1.5; O voice; LOG 3; O "voice?cancel&model=off"`
  → `Status „Listening – just talk“`, `Erkenner DebugEngine(legacy)`; then `Modell echt`.
- M7 Which language a fresh field starts with:
  ```sh
  . /tmp/bn-sprache-env.sh
  xcrun simctl spawn $SIM defaults read -g AppleLanguages      # report it
  xcrun simctl terminate $SIM de.beiglboeck.notizbuch; sleep 1
  xcrun simctl spawn $SIM defaults delete de.beiglboeck.notizbuch sprache.sprache; echo "deleted $?"
  xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter; sleep 4
  O "settings?close"; O "tool?mode=lasso&edit"
  ```
  (Walter's edition with the same data; if no notebook is open, `O new` first; "deleted 1" is fine if the key was
  not set.) Then
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?script=1"; FIELD; sleep 1; O voice; shot m07-walter; LOG 3; O "voice?cancel"`
  → `Sprache en` if AppleLanguages starts with an English entry (`de` if German). Then Mathias' edition again:
  ```sh
  . /tmp/bn-sprache-env.sh
  xcrun simctl terminate $SIM de.beiglboeck.notizbuch; sleep 1
  xcrun simctl spawn $SIM defaults delete de.beiglboeck.notizbuch sprache.sprache; echo "deleted $?"
  xcrun simctl launch $SIM de.beiglboeck.notizbuch; sleep 4
  O "settings?close"; O "tool?mode=lasso&edit"
  ```
  `. /tmp/bn-sprache-env.sh; FIELD() { O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Speak"; }; O "voice?script=1"; FIELD; sleep 1; O voice; LOG 2; O "voice?cancel"`
  → `Sprache de`.

Not testable in the simulator: the real download, its real percentages, and the older recognizer itself (it needs a
device). Say so in the report.

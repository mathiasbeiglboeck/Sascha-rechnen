# JUX LaTeX

This folder belongs to the notebook folder "JUX LaTeX" in Mathias's notebook app (BetterNotes, iPad and iPhone). It is
the LaTeX output of the halftime paper (Delayed Halftime Principle): main_for_notes.tex, the notes version of the paper.
The notebook's Claude (requests from the iPad: Edit, Suggestion, Annotate, Ask) and threads in the Claude app read and
extend this file.

## How it works

- Document: main_for_notes.tex. It is typeset on the MacBook Pro and shown in the notebook as the normal A4 PDF, top and
  bottom margins cut away, pages stacked; dashed lines "p. n" show where A4 page n begins. The A4 PDF lies next to the
  .tex. Mathias writes notes in the side margins; they stay attached to their lines when the document is typeset again.
- Source: iCloud Drive/halftime (`halftime/main_for_notes.tex` and the figure PDFs). Mathias works there on the Pro and
  the Air. The helper syncs main_for_notes.tex and the figures listed in notizbuch.json (key "icloud") with this folder
  every few seconds, in both directions: changes made here go back to iCloud Drive/halftime, changes there come here
  and are typeset. If both sides changed, iCloud Drive/halftime wins and the other version is kept next to it as
  "... (notebook <time>)". Figures that are not in that list were copied here once on 2026-12-07; a new figure has to be
  copied into this folder too.
- This folder itself lives in iCloud Drive ("Claude icloud/Notizbuch/JUX LaTeX") and is mirrored to
  ~/Documents/ClaudeCode/Notizbuch/JUX LaTeX on the MacBook Pro, where the notebook's Claude works and git keeps the
  history.
- main.tex in iCloud Drive/halftime is the co-authors' version and is NOT touched; keep the two separate. Only
  main_for_notes.tex is shown in the notebook.
- The rest of the JUX project stays where it was: its shared memory in German (CLAUDE.md, AUFTRAEGE.md in
  ~/Documents/ClaudeCode/JUX, notebook folder "JUX" with the other JUX documents) and the English CLAUDE.md in
  iCloud Drive/halftime. Computations go through the skill `faculty-gpu` to computetwo.

## Rules

- Read this file and AUFTRAEGE.md (here, if present) before working. Record new decisions below under "Notes".
- Edit the .tex directly. The helper on the Mac typesets it afterwards and sends it to the notebook. Do not compile
  yourself; do not touch .notizbuch/ or notizbuch.json.
- If LaTeX reports an error, it is in .notizbuch/main_for_notes/fehler.txt; fix it.
- Record every request from the iPad in AUFTRAEGE.md: date, document, the request verbatim, what was changed.
- At the end of a round, commit with git (short message).
- Write everything in the document in English; mark suggestions as "Suggestion:". The preamble has a macro
  \suggestion{...} (each suggestion replaces the text directly above it; deleting all \suggestion lines restores the
  original text); the notebook's Suggestion command uses \nbSuggestion{...}.
- Do not add \marginpar.

## Notes (decisions so far, from the JUX project's memory)

- 2026-12-04: the two sections "The information clock" are merged. The blue Section 3 stays (label sec:proofs, with four
  green correction suggestions). Of the old Section 4 only the duplicate proofs and formulas were removed; the rest
  follows Section 3.
- 2026-12-04: subsection "Deterministic coefficients and identification" (sec:deterministic) is deleted; do not add
  references to it again.
- 2026-12-04 (notation): the initial value of the probit coordinate ($Z_0$, $Z_0^0$, $Z_0^\rho$) is $z$ throughout
  (per game $z_i$, $z_j$), no longer $a$; the initial value of $M$ stays $p$. Exception: in the proof of
  Prop. equilibrium (game section) $a$ is a control value and stays $a$. Write new passages with $z$.
- 2026-12-04 (notation): the game index $i$ is a superscript throughout: $P^i_t$, $p^i$ (pre-game price, formerly
  $p_{0i}$), $z^i$, $U^i_t$, $R^i_t$, $V^i$, $X^i_t$, $\mu^i$, $\widetilde\mu^i$, $\rho^i$, $\tau^i$, $t^i_*$, $F^i_t$,
  $m^i$, $P^i$, $Y^i$; with model index $M^{i,\rho}_t$, $M^{i,\rho^i}_t$; favourite version $p^{i,F}$. Not affected:
  the team index $i\in\{\mathrm I,\mathrm{II}\}$ in the game section ($\theta_i$, $r_i$, ...), $p_1,p_2,z_j$ in the Bass
  section, and the general $p_0$ (without game index) in the empirical part.
- 2026-12-04: calibration of the Kalshi prices added (paragraph in "Evidence across competitions", a sentence in the NBA
  data section, subsection "Market prices as probability forecasts" before the Conclusion with two tables, eight new
  references; code and numbers in iCloud Drive/halftime/calibration_check/). Section 1.7 combined with the version of
  25 Nov (NBA paragraph and figure bass_delayed_halftime_observations.pdf, fig:bass-delayed-observed, at the end of 1.7).
  At Mathias's request all red parts were made black. Green suggestions unchanged.
- 2026-12-04: Appendices A and B were removed only from iCloud Drive/halftime/Main_up_to_date_12_04.tex;
  main_for_notes.tex keeps them.
- 2026-12-05: reference Teschl2012 added (G. Teschl, Ordinary Differential Equations and Dynamical Systems, AMS GSM 140,
  2012; Theorem 2.2 = Picard-Lindelöf). main_for_notes.tex keeps the Conclusion sentence that model extensions narrow
  the gap for trailing favourites (deleted only in Main_up_to_date_12_04.tex).
- 2026-12-07 (Mathias): the LaTeX output of JUX moved from the notebook folder "JUX" into this iCloud LaTeX folder (A4).
  Only the output of the LaTeX documents moved, not the whole project. The document in the notebook is the same one as
  before (same notes), now in the folder "JUX LaTeX".

# SKR LaTeX

This folder belongs to the notebook folder "SKR LaTeX" in Mathias's notebook app (BetterNotes, iPad and iPhone). It is
the LaTeX output of the SKR paper (Beiglböck, Hasenbichler, Pammer: "Stochastic Knothe–Rosenblatt: Light-speed
Calibration of Stochastic Local Volatility Models", revision for submission). The notebook's Claude (requests from the
iPad: Edit, Suggestion, Annotate, Ask) and threads in the Claude app read and extend this file.

## How it works

- Document: SKR_submission_rev.tex. It is typeset on the MacBook Pro and shown in the notebook as the normal A4 PDF, top
  and bottom margins cut away, pages stacked; dashed lines "p. n" show where A4 page n begins. The A4 PDF lies next to
  the .tex. Mathias writes notes in the side margins; they stay attached to their lines when the document is typeset
  again.
- Source of the paper: iCloud Drive/SKR (`SKR/SKR_submission_rev.tex`, bibliography
  `SKR/SKR/main_more_numerics/references_new.bib`). Mathias and the claude.ai project SKR keep working there, on the Pro
  and the Air. The helper syncs these two files with this folder every few seconds, in both directions (notizbuch.json,
  key "icloud"): changes made here go back to iCloud Drive/SKR, and changes there come here and are typeset. If both
  sides changed, iCloud Drive/SKR wins and the other version is kept next to it as "... (notebook <time>)".
- This folder itself lives in iCloud Drive ("Claude icloud/Notizbuch/SKR LaTeX") and is mirrored to
  ~/Documents/ClaudeCode/Notizbuch/SKR LaTeX on the MacBook Pro, where the notebook's Claude works and git keeps the
  history. Editing the .tex in either place works.
- Figures (figures/, main_more_numerics/, submission/figures/) and the other files the paper reads were copied here
  once on 2026-12-07 from ~/Documents/ClaudeCode/SKR. They are NOT synced with iCloud Drive/SKR: a new or changed
  figure has to be copied into this folder too.
- Everything else of the SKR project stays where it was: its shared memory in German (CLAUDE.md, and AUFTRAEGE.md with
  all requests up to 2026-12-07, in ~/Documents/ClaudeCode/SKR, notebook folder "SKR" with the other SKR notebook
  documents), code and older versions (~/Documents/Codex/SKR, iCloud Drive/SKR). Computations go through the skill
  `faculty-gpu` to computetwo.

## Rules

- Read this file and AUFTRAEGE.md (here) before working. Record new decisions below under "Notes".
- Edit the .tex directly. The helper on the Mac typesets it afterwards and sends it to the notebook. Do not compile
  yourself; do not touch .notizbuch/ or notizbuch.json.
- If LaTeX reports an error, it is in .notizbuch/SKR_submission_rev/fehler.txt; fix it.
- Record every request from the iPad in AUFTRAEGE.md: date, document, the request verbatim, what was changed.
- At the end of a round, commit with git (short message).
- Write in English (co-authors). Suggestions are \nbSuggestion{...} ("Suggestion:"), never German.
- Do not add \marginpar. Keep the .tex submittable.

## Notes

- 2026-12-07 (Mathias): the LaTeX output of SKR moved from the notebook folder "SKR" into this iCloud LaTeX folder
  (A4). Only the output of the LaTeX documents moved, not the whole project. The document in the notebook is the same
  one as before (same notes and speech bubbles), now in the folder "SKR LaTeX".
- New versions from the claude.ai project SKR arrive through iCloud Drive/SKR by themselves (since 2026-12-03). Mathias,
  2026-12-03: every new version updates the notebook document through this .tex; never send it to "temp".

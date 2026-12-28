# RC round 411 on the MacBook Pro: photos, short title check after round 410

Branch `claude/project-thread-02kf67` (commit given in the job, or newer). Round 410 (`rc-runde-410.md`) was green except
the library card: "Photos 28. Dec at 22:25" was still cut in the middle ("Photos 2…ec at 22:25", room for about 19
characters). New, app only: the date title is now short and fixed, Vienna style: "Photos 28.12. 22:25" (one photo:
"Photo …"; another year: "28.12.2025 22:25").

## Rules, setup, server and app

Exactly sections "Rules", 0, 1 (Debug build only, grep `PhotoPDF`) and 2 of `rc-runde-410.md` in this folder, with
`W=$(mktemp -d /tmp/bn-fotos411-XXXX)` and `OUT=$S/notizbuch-patches/fotos-$NUM`.

## 3. Checks

- 3a `open close`, `open folder?name=Fotos-Test`, `open photodoc?n=2` → app.log "Fotos: Dokument „Photos 28.12. HH:MM“"
  (report it exactly). `open close` → screenshot `h01-library`: the new card shows the whole title, not cut.
- 3b `mkdir -p "$C/Documents/Inbox"`, `cp $W/gedreht.jpg "$C/Documents/Inbox/IMG_1805.jpg"`, `open close`,
  `open import?file=Inbox/IMG_1805.jpg` → title "Photo 28.12. 18:05", upright → screenshot `h02-camera-name`;
  "Inbox: Kopie gelöscht: IMG_1805.jpg". `open close` → screenshot `h03-library-top` (that card, title whole?).

## 4. Package for Mathias' iPad Pro (Release, signed, NOT installed)

As section 4 of `rc-runde-410.md`, `PK=$S/notizbuch-patches/fotos-$NUM`, `__PAKET__` → `fotos-$NUM`.

## 5. Cleanup and report

Section 6 of `rc-runde-410.md` (remove the Inbox folder again if it was not there before), then the report as in its
section 7 (FETCH_HEAD, `$NUM`, build, 3a–3b, package), also as `$OUT/bericht.md`.

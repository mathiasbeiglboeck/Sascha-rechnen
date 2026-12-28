# RC round 410 on the MacBook Pro: photos, short check after round 409

Branch `claude/project-thread-02kf67` (commit given in the job, or newer). Round 409 (`rc-runde.md`) was green. New
since then, app only:

- Files that iOS copies into the app's `Documents/Inbox` for "Open in" and Share (photos, PDFs, Markdown) are deleted
  after the import (409: `Inbox/foto-b.JPG` stayed forever). app.log: "Inbox: Kopie gelöscht: <name>". Files elsewhere
  (Import button, test links into Documents) are never deleted.
- Titles without a file name that says something: date WITHOUT the year if it is this year ("Photos 28. Dec, 21:58"
  or the simulator's format of it), so the library card no longer cuts the title in the middle.
- More camera names give the date title: Screenshot …, Bildschirmfoto …, WhatsApp Image …, IMG-2026…-WA….

## Rules

Exactly the rules of `rc-runde.md` in this folder (and through it `test/vortrag/rc-runde.md`, section "Rules"). Above
all: no code changes, no software installs, no install on real devices, no archive/upload/deploy; never touch the live
helper, the real server, iCloud Drive or real project folders; never read, print or copy `Sascha/notizbuch-zugang.txt`;
never uninstall `de.beiglboeck.notizbuch`; never hand simctl a file under ~/Documents; never answer a keychain window
or macOS dialog; simulator A only, by UDID, wait for other sessions' xcodebuild/simctl; load check of helfer.log first.
It is late evening: do not boot any other simulator.

## 0. Setup

As section 0 of `rc-runde.md` (branch `claude/project-thread-02kf67`), with `W=$(mktemp -d /tmp/bn-fotos410-XXXX)` and
`OUT=$S/notizbuch-patches/fotos-$NUM`; `cp "$N/test/fotos/"*.jpg "$N/test/fotos/"*.png "$N/test/links.pdf" $W/`.

## 1. Build (must)

Only the Debug build for the simulator of section 1 (no Walter build this time), grep for `PhotoPDF|LibraryView`.
Must exit 0; report every `error:` line verbatim. If it fails: stop, clean up (section 6), report.

## 2. Local server and app

As sections 2 and 3 of `rc-runde.md` (port 8797, settings backup, log stream, install, setup link, Open/Apply), with
the log predicate
`'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "Fotos" OR eventMessage CONTAINS "Inbox")'`.
`open X` = `xcrun simctl openurl $SIM "notizbuch://debug/X"`, 1–2 s after each.
`C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)`.

## 3. Checks

- 3a Title: `open close`, `open folder?name=Fotos-Test`, `open photodoc?n=2` → app.log "Fotos: Dokument „Photos …“" →
  report the exact title: it must have NO year. `open close` → screenshot `g01-library`: is the new card's title shown
  whole (not cut in the middle)?
- 3b Inbox, photo: `mkdir -p "$C/Documents/Inbox"`, `cp $W/foto-a.jpg "$C/Documents/Inbox/foto-a.jpg"`, `open close`,
  `open import?file=Inbox/foto-a.jpg` → new tab "foto-a" (A upright) → screenshot `g02-inbox-photo`; app.log
  "Inbox: Kopie gelöscht: foto-a.jpg"; `ls -la "$C/Documents/Inbox"` → foto-a.jpg gone.
- 3c Inbox, camera name: `cp $W/gedreht.jpg "$C/Documents/Inbox/IMG_1805.jpg"`, `open close`,
  `open import?file=Inbox/IMG_1805.jpg` → title "Photo 28. Dec, 18:05" or the simulator's format of it, NO year,
  upright (TOP at the top) → screenshot `g03-camera-name`; the Inbox copy is gone.
- 3d Inbox, PDF: `cp $W/links.pdf "$C/Documents/Inbox/links-test.pdf"`, `open close`,
  `open import?file=Inbox/links-test.pdf` → new tab "links-test" (an ordinary PDF) → screenshot `g04-inbox-pdf`;
  app.log "Inbox: Kopie gelöscht: links-test.pdf"; the copy is gone.
- 3e Inbox, Markdown: `printf '# Inbox-Test\n\nEine Zeile mit $x^2$.\n' > "$C/Documents/Inbox/inbox-test.md"`,
  `open close`, `open import?file=Inbox/inbox-test.md` → new tab "inbox-test" (typeset page) → screenshot
  `g05-inbox-md`; app.log "Inbox: Kopie gelöscht: inbox-test.md"; the copy is gone.
- 3f NOT deleted outside the Inbox: `cp $W/gedreht.jpg "$C/Documents/gedreht.jpg"`, `open close`,
  `open import?file=gedreht.jpg` → new tab "gedreht"; NO "Inbox:" line for it; `ls -la "$C/Documents/gedreht.jpg"` → the
  file is STILL there.
- 3g Photos app share (the real path): `xcrun simctl launch $SIM com.apple.mobileslideshow` → the photo "B" (from round
  409; if Photos has no B: `xcrun simctl addmedia $SIM $W/foto-b.jpg`) full screen → Share → BetterNotes → BetterNotes
  opens with a new tab (B upright) → screenshot `g06-from-photos`. app.log: the "Fotos: Dokument" line and "Inbox: Kopie
  gelöscht: …"; `ls -la "$C/Documents/Inbox"` → empty. `xcrun simctl terminate $SIM com.apple.mobileslideshow`.
- 3h `open docs` → report the app.log lines of the new documents (all kind pdf).

## 4. Package for Mathias' iPad Pro (Release, signed, NOT installed)

As section 6 of `rc-runde.md` (= section 5 of `test/pencil-pro-menue/rc-runde.md`), `PK=$S/notizbuch-patches/fotos-$NUM`,
`__PAKET__` → `fotos-$NUM`. Load check first. Report the same items as in 409 (sizes, codesign/verify, Info.plist
values, profile contains iPad Pro, mini and iPhone).

## 5. (none)

## 6. Cleanup (always, also after a failure)

Section 7 of `rc-runde.md`: server (8797) stopped, log stream, caffeinate and the app stopped, app settings restored from
the backup, `"$C/Documents/gedreht.jpg"` removed and anything left in `"$C/Documents/Inbox"` removed (report what was
left). Test documents may stay in the library, photos in the Photos app. Copy screenshots, app.log and the build lines
to `$OUT`, delete `$W` and this round's DerivedData, shut simulator A down again if it was off before. Keep `$PK`.

## 7. Report

FETCH_HEAD, `$NUM`, the build result, each of 3a–3h (✓ or what differs, with the app.log lines and screenshot names),
the package report of 4, `$OUT`; also save it as `$OUT/bericht.md`.

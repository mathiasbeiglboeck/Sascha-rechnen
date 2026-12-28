# RC round on the MacBook Pro: photos as PDF documents to draw on (wish of 28.12.)

Branch `claude/project-thread-02kf67` (commit given in the job, or newer) = `claude/project-thread-ls7871` + photos.
App only; server and helper unchanged. New in Mathias' app:

- Library toolbar: a new button with a photo and a plus (`photo.badge.plus`), between "New Folder" and "Import". Tap:
  the system's photo picker (several photos, numbered in the order tapped). Long press: a menu "Choose Photos",
  "Take Photo", "Scan Pages".
- The chosen photos become ONE new PDF document in the open folder: one white A4 page per photo, the photo at the top
  with a narrow white margin, white space below it. Title "Photo <date, time>" (several: "Photos …"), from the photo's
  EXIF date if it has one. It opens in a new tab and behaves like any PDF (pen, blank pages, Ask).
- Images from other apps (Open in / Share, Info.plist now offers the app for images) and images picked with "Import"
  become such a document too. A file name that says something ("Tafel Vortrag.png") becomes the title; camera names
  (IMG_1234 …) don't.
- app.log lines: "Fotos: Dokument „<title>“, <n> Seiten, PDF <k> KB, <s> s" and "Fotos: <n> aus der Mediathek …".
- Walter's edition: no new button (Open in / Import of images works there too).

## Rules

Exactly the rules of `test/vortrag/rc-runde.md` (section "Rules"; read them in the checkout). In short: only this
MacBook Pro; no code changes, no installs of software; never touch the live helper, the real server (*.workers.dev),
iCloud Drive or real project folders; never read, print or copy `Sascha/notizbuch-zugang.txt`; never uninstall
`de.beiglboeck.notizbuch`; never hand simctl a file under ~/Documents (copy test files to `$W` first); never answer a
keychain window or a macOS dialog; no install on real devices, no archive, no upload, no deploy. Simulator A only (by
UDID), wait for other sessions' xcodebuild/simctl, load check of the live helper's helfer.log before the first build.
It is evening: do not boot any other simulator.

## 0. Setup

As section 0 of `test/vortrag/rc-runde.md`, with the branch `claude/project-thread-02kf67`,
`W=$(mktemp -d /tmp/bn-fotos-XXXX)` and `OUT=$S/notizbuch-patches/fotos-$NUM`. Then
`cp "$N/test/fotos/"* $W/` (the four test images: gedreht.jpg, "Tafel Vortrag.png", foto-a.jpg, foto-b.jpg).

## 1. Builds (must)

As section 1 of `test/vortrag/rc-runde.md` (Debug for the simulator + Walter's simulator build), with the grep for
`PhotoPDF|LibraryView|DocumentStore|PaperPhotos` instead. Both must exit 0; report every `error:` line verbatim and the
warnings in those four files. If a build fails: stop, clean up (section 7), report.

## 2. Local server

Only the server part of section 2 of `test/vortrag/rc-runde.md` (no 2a tests, no test helper), on port 8797 instead of
8795 (`B=http://127.0.0.1:8797`, `H="Authorization: Bearer testkey"`).

## 3. Mathias' Debug app

As section 3 of `test/vortrag/rc-runde.md` (back up its settings, log stream, install, launch, setup link with `$B`,
tap Open/Apply, `open settings?close`), but with this log predicate so the new lines are in app.log:
`'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "Fotos")'`.
`open X` below means `xcrun simctl openurl $SIM "notizbuch://debug/X"`; give the app 1–2 s after each.
`C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)`.

## 4. Mathias' app

- 4a `open close`, `open folder?name=Fotos-Test` → screenshot `f01-toolbar`. Expected: a photo-with-plus button between
  the folder-with-plus and the document-with-plus button; nothing cut off. Long-press it (~1 s) → menu "Choose Photos",
  "Take Photo", "Scan Pages" → screenshot `f02-menu` → tap outside.
- 4b `open photodoc?n=2` → within a few seconds a new tab opens: page 1 and 2 are white A4 pages, each with a green
  board photo (landscape) at the top, about half the page white below → screenshot `f03-board` (scroll so that the end
  of page 1 and the start of page 2 are visible: `f04-board-pages`). app.log: `grep Fotos $W/app.log | tail -3` →
  "Fotos: Dokument „Photos …“, 2 Seiten, PDF <k> KB …" (report k and the seconds).
- 4c `open close`, `open photodoc?n=1&kind=paper` → one page, the paper photo (portrait) fills the width, a white strip
  below → screenshot `f05-paper`. app.log: "… „Photo …“, 1 Seiten …".
- 4d Open in (same code path as Share/Open in from another app):
  `cp $W/gedreht.jpg "$W/Tafel Vortrag.png" "$C/Documents/"`, `open close`, `open import?file=gedreht.jpg` → a new tab
  titled "Photo 28 Dec 2026 at 18:05" (or the same date and time in the simulator's format; report the exact title).
  The image must stand upright: red triangle and "TOP" at the top, "BOTTOM" at the bottom → screenshot `f06-gedreht`.
  Then `open close`, `open import?file=Tafel%20Vortrag.png` → title "Tafel Vortrag"; the area around the green board
  is WHITE (not black/grey) → screenshot `f07-png`.
- 4e `open docs` → report the app.log lines of the four new documents (kind pdf, page counts, folder: 4b/4c in
  Fotos-Test, 4d at the top level, i.e. folder "-").
- 4f Photo picker: `xcrun simctl addmedia $SIM $W/foto-a.jpg $W/foto-b.jpg` (files in `$W`, never ~/Documents),
  `open close`, `open folder?name=Fotos-Test`, then TAP the photo-with-plus button (if your tool can't: `open
  photopick`) → the system picker → screenshot `f08-picker` → tap the photo with the big "B" first, then "A" (numbers
  1 and 2 appear) → tap "Add" (or the confirm button) → a new tab "Photos 28 Dec 2026 at 19:01" (the date of the first
  chosen photo) with page 1 = B, page 2 = A → screenshot `f09-picked`. app.log: "Fotos: 2 aus der Mediathek …" and the
  "Dokument" line. Also cancel the picker once (open it again, Cancel): nothing happens, no error.
- 4g Photos app share sheet (the main question: does iOS offer BetterNotes there?): `xcrun simctl launch $SIM
  com.apple.mobileslideshow` → open the photo "B" (full screen) → tap the Share button → screenshot `f10-share` (the
  whole sheet; if there is an app row, scroll it to the end and screenshot `f11-share-more`; if there is "More", open
  it: `f12-share-more-list`). Report exactly whether "BetterNotes" appears anywhere (app row, "More" list, actions such
  as "Open in BetterNotes"/"Copy to BetterNotes"). If it appears: tap it → BetterNotes opens with a new tab "Photo 28
  Dec 2026 at 19:01" (B, upright) → screenshot `f13-from-photos` + the app.log line. Then the same with TWO photos
  selected in Photos (Select, tap A and B, Share) → screenshot `f14-share-two`, report if BetterNotes is offered and
  what happens when tapped (one document per photo is fine). Close Photos (`xcrun simctl terminate $SIM
  com.apple.mobileslideshow`). Also report whether iOS asked anything (e.g. "Open in “BetterNotes”?").
- 4h Import button: `xcrun simctl launch $SIM de.beiglboeck.notizbuch`, `open close`, `open folder?name=Fotos-Test`, tap
  the document-with-plus button (Import) → the Files browser → go to "On My iPad" › "BetterNotes" (or "Notizbuch") →
  is "gedreht.jpg" selectable (not greyed out)? → screenshot `f15-import` → tap it → a new tab with the upright image →
  screenshot `f16-imported`. If you can't navigate there in a few taps: Cancel and report.
- 4i Ask with a photo: `open open?id=<id of the 4b document from 4e>`, `open ask?page=0` (writes sample writing on page 1
  and asks about it) → app.log "Asks-Debug: ask: Seite 0, …". Wait ~20 s (library sync and ask upload to the local
  server), then:
  ```sh
  curl -s -H "$H" $B/api/doc/<doc id>/asks | head -c 600      # the ask, status open
  curl -s -H "$H" -o $W/ask-page.jpg $B/api/asks/<ask id>/page
  curl -s -H "$H" -o $W/ask-question.png $B/api/asks/<ask id>/question
  curl -s -H "$H" -o $W/doc.pdf $B/api/pdf/<doc id>
  ls -la $W/ask-page.jpg $W/ask-question.png $W/doc.pdf
  osascript -l JavaScript -e "ObjC.import('PDFKit'); \$.PDFDocument.alloc.initWithURL(\$.NSURL.fileURLWithPath('$W/doc.pdf')).pageCount"
  ```
  Look at `ask-page.jpg` yourself (Read tool) and describe it: Expected the whole page with the board photo, the sample
  writing and the pink lasso frame. `doc.pdf`: 2 pages, its size close to the "PDF … KB" of 4b. This is what the Claude
  on the Mac gets (the page image + the PDF). Copy the three files to `$OUT`.
- 4j Lasso around a part of the photo without writing: `open tool?mode=lasso&edit`,
  `open spotlasso?page=1&x=120&y=120&w=300&h=180` → a short list (Speak, Ask …) → screenshot `f17-spot` →
  `open spot?choose=Ask` → wait ~10 s → the new ask in `curl -s -H "$H" $B/api/doc/<doc id>/asks`, then
  `curl -s -H "$H" -o $W/spot-question.jpg $B/api/asks/<new ask id>/question` → look at it: a crop of the board photo
  with a pink frame and a printed question above → describe it, copy to `$OUT`.
- 4k `open close` → the library (folder Fotos-Test): the document cards show the photos → screenshot `f18-library`.

## 5. Walter's edition

`xcrun simctl terminate $SIM de.beiglboeck.notizbuch`, `xcrun simctl launch $SIM de.beiglboeck.notizbuch
-BNEditionOverride walter`, `open close` → screenshot `w01-toolbar`: NO photo-with-plus button. `open import?file=
gedreht.jpg` → a new tab with the upright image (works there too) → screenshot `w02-import`. Then terminate and launch
again without the override.

## 6. Package for Mathias' iPad Pro (Release, signed, NOT installed)

Exactly section 5 of `test/pencil-pro-menue/rc-runde.md` (read it in the checkout), with
`COMMIT=$(git -C $REPO rev-parse --short=7 FETCH_HEAD)`,
`DATE=$(git -C $REPO log -1 --format=%cd --date=format-local:'%d.%m.%Y %H:%M' FETCH_HEAD)`,
`PK=$S/notizbuch-patches/fotos-$NUM` and `__PAKET__` → `fotos-$NUM` in the sed. Load check first. Never click a
keychain window: if codesign or xcodebuild hangs at one, stop your process and report. Also report whether the profile
contains the iPad mini (`00008020-001D70D62246002E`) and the iPhone (`00008150-001645A61E08401C`).

## 7. Cleanup (always, also after a failure)

Section 9 of `test/vortrag/rc-runde.md` (without the test helper; port 8797). Additionally remove
`"$C/Documents/gedreht.jpg"` and `"$C/Documents/Tafel Vortrag.png"`. The test documents may stay in the simulator's
library and the two photos in its Photos app. Copy screenshots, app.log and the build error/warning lines to `$OUT`,
then delete `$W`. Keep `$PK`.

## 8. Report

FETCH_HEAD, `$NUM`, both build results with every `error:` line, each of 4a–5 (✓ or what differs, with screenshot
names, app.log lines and what you see on them), above all 4g (BetterNotes in the Photos share sheet: yes/no, where), the
descriptions of ask-page.jpg and spot-question.jpg, the package report of 6, and `$OUT`.

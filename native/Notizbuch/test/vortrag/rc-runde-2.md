# RC round 2 on the MacBook Pro: talk mode camera without flash, then a package for the iPad Pro

Branch `claude/project-thread-xadyxj` (commit given in the job, or newer). Change since round 1 (build 356), wish of
15.12. evening ("the flash is too conspicuous in a talk"), app only:

- Mathias' app: a short tap on the camera in a LaTeX document now opens the ordinary camera with the flash OFF
  (UIImagePickerController, cameraFlashMode .off). Without a camera (simulator) it opens the system's document scanner
  as before. The long-press menu: "Take Photo (No Flash)", "Scan Board or Slides (May Flash)", "Choose Photos", a
  divider, "Talk Mode: Always at the End". app.log gets a line "Fotos: Kamera, Blitz aus" (or "…, das Gerät hat keinen
  Blitz") for the camera and "Fotos: Scanner …" for the scanner.
- Walter's edition unchanged (camera = scanner for paper notes, menu "Scan Paper Notes" and "Choose Photos").
- Server and helper unchanged: no tests 2a this time.

## Rules

Exactly the rules of `test/vortrag/rc-runde.md` (section "Rules"; read them in the checkout). In short: only this
MacBook Pro; no code changes, no installs of software; never touch the live helper, the real server (*.workers.dev),
iCloud Drive or real project folders; never read, print or copy `Sascha/notizbuch-zugang.txt`; never uninstall
`de.beiglboeck.notizbuch`; never hand simctl a file under ~/Documents; never answer a keychain window or a macOS dialog;
no install on real devices, no archive, no upload, no deploy. Simulator A only (by UDID), wait for other sessions'
xcodebuild/simctl, load check of the live helper's helfer.log before the first build.

## 0.–3. Setup, builds, local server, test helper, Debug app

As sections 0, 1, 2 (without 2a) and 3 of `test/vortrag/rc-runde.md`, with `W=$(mktemp -d /tmp/bn-vortrag2-XXXX)` and
`OUT=$S/notizbuch-patches/vortrag2-$NUM`. Both builds must exit 0 (report every `error:` line). The test helper (2b) is
only needed so that a LaTeX document ($DOC, folder "Seminar") exists and the app has a server.

## 4. Mathias' app

- 4a `open folder?name=Seminar`, `open open?id=$DOC`, `open tool?mode=pen&edit` → the camera after the share icon →
  screenshot `n01-toolbar`.
- 4b Long-press the camera (~1 s) → the menu in this order: "Take Photo (No Flash)", "Scan Board or Slides (May Flash)",
  "Choose Photos", divider, "Talk Mode: Always at the End" → screenshot `n02-menu` → tap outside.
- 4c Short tap on the camera → app.log (`grep Fotos $W/app.log | tail -3`): either "Fotos: Kamera, Blitz aus" or "…
  keinen Blitz" (the simulator has a camera: screenshot `n03-camera`, report the flash icon you see, then Cancel) or
  "Fotos: Scanner (keine Kamera für ein gewöhnliches Foto)" (no camera: the scanner or iOS's camera question appears;
  screenshot `n03-tap`; Cancel, or "Don't Allow" in the simulator's question). Nothing is sent (no new ask in
  `open state`).
- 4d Long-press → "Take Photo (No Flash)" → the same as 4c → Cancel.
- 4e Long-press → "Scan Board or Slides (May Flash)" → app.log "Fotos: Scanner" (without the bracket) → Cancel.

## 5. Walter's edition unchanged

`xcrun simctl terminate $SIM de.beiglboeck.notizbuch`, `xcrun simctl launch $SIM de.beiglboeck.notizbuch
-BNEditionOverride walter`, `open open?id=$DOC`, `open tool?mode=pen&edit` → long-press the camera → only "Scan Paper
Notes" and "Choose Photos" → screenshot `w01-menu` → tap outside. Short tap → app.log "Fotos: Scanner" (without the
bracket) → Cancel. Then terminate and launch again without the override.

## 6. Package for Mathias' iPad Pro (Release, signed, NOT installed)

Exactly section 5 of `test/pencil-pro-menue/rc-runde.md` (read it in the checkout), with
`COMMIT=$(git -C $REPO rev-parse --short=7 FETCH_HEAD)`,
`DATE=$(git -C $REPO log -1 --format=%cd --date=format-local:'%d.%m.%Y %H:%M' FETCH_HEAD)`,
`PK=$S/notizbuch-patches/vortrag-ohne-blitz-$NUM` and `__PAKET__` → `vortrag-ohne-blitz-$NUM` in the sed. Load check
first. Never click a keychain window: if codesign or xcodebuild hangs at one, stop your process and report.

## 7. Cleanup

Section 9 of `test/vortrag/rc-runde.md` (stop the test helper, wrangler, log stream, caffeinate; settings of the app as
before). If build-walter.sh installed Walter's app on the simulator, remove it again (`xcrun simctl uninstall $SIM
de.beiglboeck.notizbuch.walter`; never `de.beiglboeck.notizbuch`). Delete `$W` after the report.

## 8. Report

FETCH_HEAD, `$NUM`, both build results with every `error:` line, each of 4a–5 (✓ or what differs, with the screenshot
name and the app.log lines), the package report of 6 (exit codes, verify, entitlement keys, bundle id, version,
BNCommit, profile name and whether the iPad Pro UDID `00008132-001439343C45001C` is in it, listing), and `$OUT`.

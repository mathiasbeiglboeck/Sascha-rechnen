#!/bin/zsh
# Builds Fotoschau.app (with the "Return in Finder" helper inside), signs it and
# installs it into /Applications (or the folder given as first argument).
#
#   zsh build.sh                 → /Applications/Fotoschau.app
#   zsh build.sh ~/Applications  → ~/Applications/Fotoschau.app
#   FOTOSCHAU_SIGN_IDENTITY=<SHA-1> zsh build.sh   → sign with that certificate
#
# Signing uses the certificate's SHA-1 (names with "Ö" fail). The same certificate
# every time keeps the Accessibility and Automation permissions across updates.
set -e -u -o pipefail

HERE="${0:A:h}"
cd "$HERE"
DEST_DIR="${1:-/Applications}"

NUMBER="$(git rev-list --count HEAD 2>/dev/null || echo 1)"
COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
if [[ -n "$(git status --porcelain -- . 2>/dev/null)" ]]; then COMMIT="$COMMIT+changes"; fi

echo "▸ Building Fotoschau $NUMBER ($COMMIT) …"
swift build -c release --product Fotoschau
swift build -c release --product FotoschauHelper
BIN="$(swift build -c release --show-bin-path)"

WORK="$(mktemp -d /tmp/fotoschau-build.XXXXXX)"
trap 'rm -rf "$WORK"' EXIT
APP="$WORK/Fotoschau.app"
HELPER="$APP/Contents/Library/LoginItems/FotoschauHelper.app"

mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" \
         "$HELPER/Contents/MacOS" "$HELPER/Contents/Resources"
cp "$BIN/Fotoschau" "$APP/Contents/MacOS/Fotoschau"
cp "$BIN/FotoschauHelper" "$HELPER/Contents/MacOS/FotoschauHelper"
sed -e "s/__NUMBER__/$NUMBER/" -e "s/__COMMIT__/$COMMIT/" Resources/Info.plist > "$APP/Contents/Info.plist"
sed -e "s/__NUMBER__/$NUMBER/" -e "s/__COMMIT__/$COMMIT/" Resources/Helper-Info.plist > "$HELPER/Contents/Info.plist"
printf 'APPL????' > "$APP/Contents/PkgInfo"
printf 'APPL????' > "$HELPER/Contents/PkgInfo"
iconutil -c icns Resources/AppIcon.iconset -o "$APP/Contents/Resources/AppIcon.icns"
cp "$APP/Contents/Resources/AppIcon.icns" "$HELPER/Contents/Resources/AppIcon.icns"
plutil -lint "$APP/Contents/Info.plist" "$HELPER/Contents/Info.plist" > /dev/null

# Signing identity: given, else Apple Development, Developer ID, Apple Distribution; else ad hoc.
IDENTITY="${FOTOSCHAU_SIGN_IDENTITY:-}"
if [[ -z "$IDENTITY" ]]; then
  IDENTITIES="$(security find-identity -v -p codesigning 2>/dev/null || true)"
  for KIND in "Apple Development" "Developer ID Application" "Apple Distribution" "Mac Developer"; do
    IDENTITY="$(print -r -- "$IDENTITIES" | awk -v kind="$KIND" 'index($0, "\"" kind ":") { print $2; exit }')"
    if [[ -n "$IDENTITY" ]]; then
      echo "▸ Signing with $KIND certificate $IDENTITY"
      break
    fi
  done
fi
if [[ -z "$IDENTITY" ]]; then
  IDENTITY="-"
  echo "⚠︎ No signing certificate found: signing ad hoc. macOS will ask for the permissions again after every update."
fi
codesign --force --sign "$IDENTITY" --timestamp=none --identifier de.beiglboeck.fotoschau.helper "$HELPER"
codesign --force --sign "$IDENTITY" --timestamp=none --identifier de.beiglboeck.fotoschau "$APP"
codesign --verify --deep --strict "$APP"

# Install. Nothing that runs is stopped: an open Fotoschau has to be closed first, and the helper of the
# old version keeps working until Fotoschau replaces it the next time it opens.
if [[ ! -d "$DEST_DIR" || ! -w "$DEST_DIR" ]]; then
  echo "⚠︎ $DEST_DIR is not writable – installing into ~/Applications instead."
  DEST_DIR="$HOME/Applications"
  mkdir -p "$DEST_DIR"
fi
TARGET="${DEST_DIR:A}/Fotoschau.app"
trap 'rm -rf "$WORK" "$TARGET.new"' EXIT
stop_if_open() {
  if pgrep -f "^$TARGET/Contents/MacOS/Fotoschau" > /dev/null; then
    echo "⚠︎ Fotoschau is open. Quit it and run this again; nothing was installed."
    exit 1
  fi
}
stop_if_open
rm -rf "$TARGET.new"
ditto "$APP" "$TARGET.new"
codesign --verify --deep --strict "$TARGET.new"
stop_if_open      # copying and checking took a moment
if [[ -e "$TARGET" ]]; then mv "$TARGET" "$WORK/old.app"; fi
if ! mv "$TARGET.new" "$TARGET"; then
  if [[ -e "$WORK/old.app" ]]; then mv "$WORK/old.app" "$TARGET"; fi
  echo "⚠︎ Could not replace $TARGET; the old version is back."
  exit 1
fi
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister \
  -f "$TARGET" 2>/dev/null || true

echo "✓ Installed $TARGET (build $NUMBER, $COMMIT)"
codesign -dv "$TARGET" 2>&1 | grep -E '^(Identifier|Authority|TeamIdentifier)=' | head -3 || true
echo "▸ Open Fotoschau once: it starts the new helper (Return in Finder, camera card)."

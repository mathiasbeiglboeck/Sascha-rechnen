#!/usr/bin/env python3
"""Walters App-Icon (Wunsch 15.12.: auf Mathias' iPad nicht mit BetterNotes zu verwechseln).

Dasselbe Motiv wie BetterNotes (Karopapier mit einem Strich), umgefärbt zu Tafelgrün mit Kreidestrich. Liest das Icon
von BetterNotes und schreibt Walters Fassung; build-walter.sh nimmt sie über ASSETCATALOG_COMPILER_APPICON_NAME.

    python3 walter-icon.py   (aus native/Notizbuch, braucht Pillow und numpy)
"""
import os

import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "Notizbuch/Assets.xcassets/AppIcon.appiconset/icon-1024.png")
OUT = os.path.join(HERE, "Notizbuch/Assets.xcassets/AppIconWalter.appiconset/icon-1024.png")

# Farben der Vorlage und der neuen Fassung
PAPER, GRID, INK = (247, 244, 236), (214, 210, 200), (29, 43, 79)
BOARD, BOARD_GRID, CHALK = (38, 78, 62), (62, 102, 86), (242, 239, 228)
# Gitterlinien der Vorlage: 3 px breit, alle 1024/14 px
GRID_STARTS = [72, 145, 218, 291, 364, 437, 511, 584, 657, 730, 803, 876, 949]


def main():
    im = np.asarray(Image.open(SRC).convert("RGB")).astype(float)
    size = im.shape[0]
    on = np.zeros(size, bool)
    for s in GRID_STARTS:
        on[s:s + 3] = True
    gridmask = (on[None, :] | on[:, None])[..., None]
    base = np.where(gridmask, np.array(GRID, float), np.array(PAPER, float))

    # Deckung des Strichs je Pixel: Lage der Farbe zwischen Grund und Tinte
    d = np.array(INK, float) - base
    cover = np.clip(((im - base) * d).sum(-1) / (d * d).sum(-1), 0, 1)
    # Die Vorlage hat feine Nähte zwischen den Strichstücken: graues Schließen (Maximum, dann Minimum) füllt sie, ohne
    # den Rand des dicken Strichs zu verändern
    mask = Image.fromarray((cover * 255 + 0.5).astype(np.uint8), "L")
    mask = mask.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5))
    cover = (np.asarray(mask).astype(float) / 255)[..., None]

    base_new = np.where(gridmask, np.array(BOARD_GRID, float), np.array(BOARD, float))
    out = base_new * (1 - cover) + np.array(CHALK, float) * cover
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8), "RGB").save(OUT)
    print("geschrieben:", OUT)


if __name__ == "__main__":
    main()

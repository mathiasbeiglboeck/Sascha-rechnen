"""Builds the test photos for the self-test (python3 make_test_photos.py; needs Pillow and piexif).

Each photo carries known EXIF data; SelfTest.swift expects exactly the short lines listed in EXPECTED.
"""
import os
import sys

import piexif
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))

PHOTOS = [
    # name, size, date, f-number, exposure, iso, focal, focal35, wb mode, light source, sky top, sky bottom
    ("fotoschau-test-1.jpg", (1800, 1200), "2026:08:10 09:15:00", (28, 10), (1, 250), 100, (35, 1), 35, 0, None,
     (70, 110, 210), (235, 190, 160)),
    ("fotoschau-test-2.jpg", (1800, 1200), "2026:08:11 18:40:00", (8, 1), (1, 1000), 200, (24, 1), 24, 1, 1,
     (40, 60, 120), (250, 150, 90)),
    ("fotoschau-test-3.jpg", (1800, 1200), "2026:08:12 21:05:00", (11, 1), (2, 1), 6400, (70, 1), 70, 0, 0,
     (10, 15, 40), (60, 50, 110)),
    ("fotoschau-test-4.jpg", (1200, 1800), "2026:08:13 12:00:00", (18, 10), (1, 60), 800, (50, 1), 50, 0, None,
     (90, 160, 230), (200, 230, 250)),
    ("fotoschau-test-5.jpg", (1800, 1200), "2026:08:14 07:30:00", (4, 1), (1, 125), 400, (200, 1), 200, 0, 10,
     (120, 130, 150), (200, 200, 205)),
]

EXPECTED = {
    "fotoschau-test-1.jpg": "f/2.8 · 1/250 s · ISO 100 · 35 mm · WB Auto",
    "fotoschau-test-2.jpg": "f/8.0 · 1/1000 s · ISO 200 · 24 mm · WB Manual (Daylight)",
    "fotoschau-test-3.jpg": "f/11 · 2 s · ISO 6400 · 70 mm · WB Auto",
    "fotoschau-test-4.jpg": "f/1.8 · 1/60 s · ISO 800 · 50 mm · WB Auto",
    "fotoschau-test-5.jpg": "f/4.0 · 1/125 s · ISO 400 · 200 mm · WB Auto (Cloudy)",
    "fotoschau-test-6.png": "No exposure data",
}


def font(size):
    for path in ("/System/Library/Fonts/Helvetica.ttc", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"):
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def scene(size, top, bottom, number):
    w, h = size
    img = Image.new("RGB", size)
    px = img.load()
    for y in range(h):
        t = y / (h - 1)
        c = tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
        for x in range(w):
            px[x, y] = c
    d = ImageDraw.Draw(img)
    d.ellipse((w * 0.62, h * 0.18, w * 0.62 + h * 0.18, h * 0.36), fill=(255, 226, 120))
    d.polygon([(0, h * 0.78), (w * 0.28, h * 0.42), (w * 0.55, h * 0.8), (0, h)], fill=(44, 56, 88))
    d.polygon([(w * 0.3, h), (w * 0.6, h * 0.5), (w * 0.8, h * 0.66), (w, h * 0.5), (w, h)], fill=(30, 36, 60))
    d.text((w * 0.05, h * 0.05), str(number), fill=(255, 255, 255), font=font(int(h * 0.22)))
    return img


def rational(value):
    return value


def main():
    for i, (name, size, date, fnum, exp, iso, focal, focal35, wb, light, top, bottom) in enumerate(PHOTOS, start=1):
        img = scene(size, top, bottom, i)
        zeroth = {
            piexif.ImageIFD.Make: b"SONY",
            piexif.ImageIFD.Model: b"ILCE-7CM2",
            piexif.ImageIFD.ImageDescription: name.split(".")[0].encode(),
            piexif.ImageIFD.Software: b"Fotoschau test photos",
            piexif.ImageIFD.DateTime: date.encode(),
        }
        exif = {
            piexif.ExifIFD.DateTimeOriginal: date.encode(),
            piexif.ExifIFD.DateTimeDigitized: date.encode(),
            piexif.ExifIFD.FNumber: fnum,
            piexif.ExifIFD.ExposureTime: exp,
            piexif.ExifIFD.ISOSpeedRatings: iso,
            piexif.ExifIFD.FocalLength: focal,
            piexif.ExifIFD.FocalLengthIn35mmFilm: focal35,
            piexif.ExifIFD.WhiteBalance: wb,
            piexif.ExifIFD.ExposureProgram: 3,
            piexif.ExifIFD.MeteringMode: 5,
            piexif.ExifIFD.Flash: 16,
            piexif.ExifIFD.ExposureBiasValue: (-7, 10) if i == 2 else (0, 10),
            piexif.ExifIFD.LensModel: b"FE 24-70mm F2.8 GM II" if focal35 <= 70 else b"FE 70-200mm F4 Macro G OSS II",
            piexif.ExifIFD.PixelXDimension: size[0],
            piexif.ExifIFD.PixelYDimension: size[1],
        }
        if light is not None:
            exif[piexif.ExifIFD.LightSource] = light
        gps = {}
        if i == 1:
            gps = {
                piexif.GPSIFD.GPSLatitudeRef: b"N",
                piexif.GPSIFD.GPSLatitude: ((48, 1), (12, 1), (3060, 100)),
                piexif.GPSIFD.GPSLongitudeRef: b"E",
                piexif.GPSIFD.GPSLongitude: ((16, 1), (22, 1), (2316, 100)),
                piexif.GPSIFD.GPSAltitudeRef: 0,
                piexif.GPSIFD.GPSAltitude: (171, 1),
            }
        data = piexif.dump({"0th": zeroth, "Exif": exif, "GPS": gps, "1st": {}, "thumbnail": None})
        img.save(os.path.join(HERE, name), "JPEG", quality=88, exif=data)
    png = scene((1170, 2532), (20, 20, 24), (60, 60, 70), 6)
    ImageDraw.Draw(png).text((80, 1200), "Screenshot (no EXIF)", fill=(255, 255, 255), font=font(80))
    png.save(os.path.join(HERE, "fotoschau-test-6.png"), "PNG")
    with open(os.path.join(HERE, "expected.txt"), "w", encoding="utf-8") as out:
        for name, line in EXPECTED.items():
            out.write(f"{name}\t{line}\n")


if __name__ == "__main__":
    sys.exit(main())

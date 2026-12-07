#!/usr/bin/env python3
"""Dioramai: build the vehicle texture atlases and favicons that replace the upstream Jakarta assets.

All artwork is drawn here from plain shapes and text. There are no third-party logos.
Words on vehicles are generic Malay service words (BOMBA, POLIS, AMBULANS, TEKSI ...).
Emergency numbers: 999 (police / ambulance), 994 (fire and rescue) -- Malaysian MERS 999 system.
Plates: Malaysian style, white characters on black; KL private plates start with W, taxis with H.

Outputs (same file names and layouts as the upstream atlases, so the engine code stays the same):
  public/logos/fleet-livery-atlas.png   2048 x 2688, 21 rows x 128 px  (side | front | rear)
  public/logos/tj-bus-albedo.png        2048 x 1536,  6 rows x 256 px  (side | front | rear | roof strip)
  public/logos/tj-bus-emissive.png      same layout, destination signs only
  public/logos/aviation-brand-atlas.png 2048 x 1024, 4 x 4 cells of 512 x 256
  public/logos/rail-brand-atlas.png     2048 x 1024, empty (KL trains carry no decals)
  public/favicon.svg / favicon.png / favicon.ico
Run: python3 scripts/make-kl-assets.py
"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOGOS = os.path.join(ROOT, "public", "logos")
FB = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FC = "/usr/share/fonts/truetype/dejavu/DejaVuSansCondensed-Bold.ttf"
FR = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"


def save_both(im, path_png):
    """Write the PNG (source) and a lossless WebP copy (what the app loads, about 2-3x smaller)."""
    im.save(path_png, optimize=True)
    im.save(path_png[:-4] + ".webp", "WEBP", lossless=True, method=6)


def font(path, px):
    return ImageFont.truetype(path, px)


def text_fit(d, xy, w, txt, path, px, fill, anchor="lm", min_px=12):
    """Draw text, shrinking the size until it fits width w."""
    while px > min_px:
        f = font(path, px)
        if d.textlength(txt, font=f) <= w:
            break
        px -= 2
    d.text(xy, txt, font=font(path, px), fill=fill, anchor=anchor)


def plate(d, cx, cy, txt, h=40):
    f = font(FB, int(h * 0.62))
    tw = d.textlength(txt, font=f)
    w = tw + h * 0.7
    d.rounded_rectangle([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], radius=5, fill=(12, 12, 14), outline=(225, 225, 225), width=2)
    d.text((cx, cy), txt, font=f, fill=(245, 245, 245), anchor="mm")


def stripes(d, x0, y0, x1, y1, c1, c2, step=26):
    d.rectangle([x0, y0, x1, y1], fill=c1)
    for x in range(int(x0) - (y1 - y0), int(x1), step * 2):
        d.polygon([(x, y1), (x + step, y1), (x + step + (y1 - y0), y0), (x + (y1 - y0), y0)], fill=c2)
    d.rectangle([x1 + 1, y0, x1 + 60, y1], fill=None)


# ---------------------------------------------------------------- fleet atlas
FLEET = [
    # bg, band, ink, side title, side subtitle, front text, rear text, plate, rear style
    ((245, 246, 247), (16, 122, 72), (22, 30, 38), "BAHAN API", "MUDAH TERBAKAR  ·  DILARANG MEROKOK", "BAHAN API", "3", "WMD 5172", "hazard"),
    ((232, 238, 232), (40, 140, 70), (24, 60, 34), "KUTIPAN SISA PEPEJAL", "KUALA LUMPUR  ·  JAGALAH KEBERSIHAN", "SISA PEPEJAL", "", "WQK 3308", "chevron"),
    ((200, 22, 28), (250, 210, 40), (255, 255, 255), "BOMBA DAN PENYELAMAT", "KECEMASAN 994", "BOMBA", "994", "", "chevron"),
    ((214, 216, 218), (232, 170, 30), (40, 44, 50), "KONKRIT SIAP CAMPUR", "BEKALAN TAPAK BINAAN", "KONKRIT", "", "WVF 8821", "chevron"),
    ((246, 246, 246), (205, 32, 40), (205, 32, 40), "KURIER EKSPRES", "PENGHANTARAN HARI YANG SAMA", "KURIER", "", "WTB 9284", "plain"),
    ((196, 30, 36), (250, 250, 250), (255, 255, 255), "KARGO DARAT", "PENGHANTARAN SELURUH SEMENANJUNG", "KARGO", "", "WSA 9104", "plain"),
    ((236, 242, 250), (24, 86, 170), (24, 70, 150), "BEKALAN RUNCIT", "PENGEDARAN KEDAI SERBANEKA", "RUNCIT", "", "WPR 9312", "plain"),
    ((250, 246, 230), (230, 160, 20), (40, 110, 60), "PENGEDARAN BORONG", "BARANG RUNCIT DAN MINUMAN", "BORONG", "", "WNG 9540", "plain"),
    ((250, 250, 250), (210, 30, 40), (30, 50, 120), "MEL DAN BUNGKUSAN", "PENGHANTARAN SURAT DAN PARSEL", "MEL", "", "WKK 9016", "plain"),
    ((60, 160, 220), (255, 255, 255), (255, 255, 255), "AIR MINUMAN", "PENGEDARAN AIR BOTOL", "AIR MINUMAN", "", "WHA 9721", "plain"),
    ((250, 250, 250), (18, 40, 100), (18, 40, 100), "POLIS", "KECEMASAN 999", "POLIS", "POLIS", "", "checks"),
    ((250, 250, 250), (205, 30, 35), (205, 30, 35), "AMBULANS", "KECEMASAN 999", "SNALUBMA", "999", "WMB 1199", "chevron"),
    ((250, 250, 250), (200, 26, 32), (200, 26, 32), "TEKSI", "KUALA LUMPUR", "TEKSI", "", "HWB 2741", "plain"),
    ((86, 40, 120), (240, 180, 30), (255, 255, 255), "BAS PELANCONG KL", "DATARAN MERDEKA  ·  KLCC  ·  BUKIT BINTANG", "DATARAN MERDEKA", "", "WYC 3410", "plain"),
    ((22, 62, 140), (250, 200, 40), (255, 255, 255), "BAS EKSPRES", "KUALA LUMPUR  ·  IPOH  ·  PULAU PINANG", "EKSPRES", "", "WRT 7248", "plain"),
    ((70, 74, 82), (240, 120, 30), (255, 255, 255), "BAS EKSPRES", "KUALA LUMPUR  ·  MELAKA  ·  JOHOR BAHRU", "EKSPRES", "", "WUD 7190", "plain"),
    ((250, 250, 250), (20, 120, 170), (20, 70, 120), "BAS LAPANGAN TERBANG", "KL SENTRAL  ·  KLIA  ·  KLIA2", "KLIA", "", "WTA 7812", "plain"),
    ((240, 244, 246), (0, 150, 120), (0, 110, 90), "BAS MINI", "PERKHIDMATAN PERANTARA", "BAS MINI", "", "WLC 1942", "plain"),
    ((30, 160, 80), (255, 255, 255), (255, 255, 255), "PENGHANTARAN", "MAKANAN DAN BARANG", "", "", "", "plain"),
    ((220, 40, 120), (255, 255, 255), (255, 255, 255), "PENGHANTARAN", "MAKANAN DAN BARANG", "", "", "", "plain"),
    ((240, 100, 30), (255, 255, 255), (255, 255, 255), "PENGHANTARAN", "MAKANAN DAN BARANG", "", "", "", "plain"),
]


def make_fleet():
    W, RH = 2048, 128
    im = Image.new("RGBA", (W, RH * len(FLEET)), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    S0, S1, F0, F1, R0, R1 = 6, 1274, 1286, 1657, 1671, 2040
    for i, (bg, band, ink, title, sub, ftxt, rtxt, pl, rstyle) in enumerate(FLEET):
        y0, y1 = i * RH, (i + 1) * RH - 1
        for x0, x1 in ((0, 1280), (1280, 1664), (1664, 2048)):
            d.rectangle([x0, y0, x1, y1], fill=bg)
        # side: band along the bottom, title + subtitle
        d.rectangle([S0, y1 - 22, S1, y1 - 8], fill=band)
        if rstyle == "checks":
            for k, x in enumerate(range(S0, S1, 32)):
                d.rectangle([x, y1 - 30, x + 31, y1 - 8], fill=band if k % 2 == 0 else (250, 250, 250))
        text_fit(d, (S0 + 40, y0 + 46), 760, title, FB, 58, ink)
        text_fit(d, (S0 + 42, y0 + 88), 900, sub, FC, 26, ink if bg[0] > 180 or bg[1] > 180 else (255, 255, 255))
        # front panel
        d.rectangle([F0, y1 - 14, F1, y1 - 6], fill=band)
        if ftxt == "SNALUBMA":  # ambulance bonnet: mirrored word, readable in a car mirror
            tmp = Image.new("RGBA", (F1 - F0, 100), bg)
            text_fit(ImageDraw.Draw(tmp), ((F1 - F0) / 2, 50), F1 - F0 - 40, "AMBULANS", FB, 52, ink, anchor="mm")
            im.paste(tmp.transpose(Image.FLIP_LEFT_RIGHT), (F0, y0 + 6))
        elif ftxt:
            text_fit(d, ((F0 + F1) / 2, y0 + 56), F1 - F0 - 50, ftxt, FB, 52, ink, anchor="mm")
        # rear panel
        if rstyle == "hazard":
            cx, cy = (R0 + R1) / 2 - 90, y0 + 58
            d.polygon([(cx, cy - 42), (cx + 42, cy), (cx, cy + 42), (cx - 42, cy)], fill=(210, 30, 30))
            d.text((cx, cy), rtxt, font=font(FB, 34), fill=(255, 255, 255), anchor="mm")
        elif rstyle == "chevron":
            stripes(d, R0, y0 + 4, R1, y0 + 60, band if band != (255, 255, 255) else (250, 200, 40), (24, 24, 24) if rtxt == "" else bg, 22)
            if rtxt:
                d.rounded_rectangle([R0 + 100, y0 + 10, R1 - 100, y0 + 56], radius=6, fill=(250, 250, 250))
                d.text(((R0 + R1) / 2, y0 + 33), rtxt, font=font(FB, 38), fill=band if band[0] > 150 else ink, anchor="mm")
        elif rtxt:
            text_fit(d, ((R0 + R1) / 2, y0 + 40), R1 - R0 - 30, rtxt, FB, 46, ink, anchor="mm")
        if pl:
            plate(d, (R0 + R1) / 2 + (60 if rstyle == "hazard" else 0), y0 + 96, pl, 36)
    save_both(im, os.path.join(LOGOS, "fleet-livery-atlas.png"))


# ---------------------------------------------------------------- city bus atlas
BUSES = [
    # body, band, accent, title, sub, destination, plate
    ((246, 247, 248), (200, 30, 40), (24, 70, 150), "BAS BANDAR", "KUALA LUMPUR", "KL SENTRAL", "WVA 2104"),
    ((236, 246, 240), (30, 150, 90), (20, 100, 70), "BAS ELEKTRIK", "SIFAR PELEPASAN", "KLCC", "WVB 3118"),
    ((246, 247, 248), (120, 30, 50), (24, 70, 150), "BAS BANDAR", "KUALA LUMPUR", "TITIWANGSA", "WVC 4421"),
    ((246, 247, 248), (230, 110, 30), (40, 44, 50), "BAS BANDAR", "KUALA LUMPUR", "PASAR SENI", "WVD 5207"),
    ((246, 247, 248), (24, 86, 170), (200, 30, 40), "BAS BANDAR", "KUALA LUMPUR", "BUKIT BINTANG", "WVE 6634"),
    ((236, 246, 246), (0, 150, 140), (0, 90, 90), "BAS ELEKTRIK", "SIFAR PELEPASAN", "CHOW KIT", "WVF 7712"),
]
BUS_BODY_HEX = ["#C81E28", "#1E9A5A", "#7A1E32", "#E66E1E", "#1856AA", "#00968C"]


def make_bus():
    W, RH = 2048, 256
    alb = Image.new("RGBA", (W, RH * len(BUSES)), (0, 0, 0, 0))
    emi = Image.new("RGBA", (W, RH * len(BUSES)), (0, 0, 0, 255))
    d, e = ImageDraw.Draw(alb), ImageDraw.Draw(emi)
    led = (255, 170, 30)
    for i, (body, band, acc, title, sub, dest, pl) in enumerate(BUSES):
        y0 = i * RH
        y1 = y0 + RH - 1
        # side waist 0..1024
        d.rectangle([0, y0, 1023, y1], fill=body)
        d.polygon([(0, y1 - 70), (1023, y1 - 110), (1023, y1), (0, y1)], fill=band)
        d.polygon([(0, y1 - 84), (1023, y1 - 124), (1023, y1 - 112), (0, y1 - 72)], fill=acc)
        text_fit(d, (60, y0 + 80), 700, title, FB, 74, acc)
        text_fit(d, (64, y0 + 140), 700, sub, FC, 32, (60, 64, 70))
        # front 1024..1408: LED destination (top), name band (middle), plate (bottom)
        F0, F1 = 1024, 1408
        d.rectangle([F0, y0, F1, y1], fill=body)
        d.rectangle([F0 + 12, y0 + 10, F1 - 12, y0 + 84], fill=(14, 14, 16))
        text_fit(d, ((F0 + F1) / 2, y0 + 47), F1 - F0 - 50, dest, FB, 44, led, anchor="mm")
        e.rectangle([F0 + 12, y0 + 10, F1 - 12, y0 + 84], fill=(0, 0, 0))
        text_fit(e, ((F0 + F1) / 2, y0 + 47), F1 - F0 - 50, dest, FB, 44, led, anchor="mm")
        d.rectangle([F0, y0 + 100, F1, y0 + 160], fill=band)
        text_fit(d, ((F0 + F1) / 2, y0 + 130), F1 - F0 - 40, title, FB, 40, (255, 255, 255), anchor="mm")
        plate(d, (F0 + F1) / 2, y0 + 214, pl, 44)
        # rear 1408..1792
        R0, R1 = 1408, 1792
        d.rectangle([R0, y0, R1, y1], fill=body)
        d.rectangle([R0 + 20, y0 + 10, R1 - 20, y0 + 78], fill=(14, 14, 16))
        text_fit(d, ((R0 + R1) / 2, y0 + 44), R1 - R0 - 60, dest, FB, 40, led, anchor="mm")
        e.rectangle([R0 + 20, y0 + 10, R1 - 20, y0 + 78], fill=(0, 0, 0))
        text_fit(e, ((R0 + R1) / 2, y0 + 44), R1 - R0 - 60, dest, FB, 40, led, anchor="mm")
        d.rectangle([R0, y0 + 96, R1, y0 + 176], fill=band)
        text_fit(d, ((R0 + R1) / 2, y0 + 136), R1 - R0 - 40, title, FB, 42, (255, 255, 255), anchor="mm")
        plate(d, (R0 + R1) / 2, y0 + 222, pl, 40)
        # roof strip 1792..1968 (text along the bus length, rotated)
        strip = Image.new("RGBA", (RH, 176), body)
        sd = ImageDraw.Draw(strip)
        sd.rectangle([0, 150, RH, 176], fill=band)
        text_fit(sd, (RH / 2, 74), RH - 20, title, FB, 40, acc, anchor="mm")
        alb.paste(strip.rotate(90, expand=True), (1792, y0))
        d.rectangle([1968, y0, 2047, y1], fill=band)
    save_both(alb, os.path.join(LOGOS, "tj-bus-albedo.png"))
    save_both(emi, os.path.join(LOGOS, "tj-bus-emissive.png"))


# ---------------------------------------------------------------- aviation atlas (4 x 4 cells, 512 x 256)
def malaysia_flag(w, h):
    """Jalur Gemilang: 14 red/white stripes, blue canton with a yellow crescent and 14-point star."""
    import math
    im = Image.new("RGBA", (w, h), (255, 255, 255, 255))
    d = ImageDraw.Draw(im)
    sh = h / 14
    for k in range(14):
        d.rectangle([0, k * sh, w, (k + 1) * sh], fill=(204, 0, 1) if k % 2 == 0 else (255, 255, 255))
    cw, ch = w / 2, sh * 8
    d.rectangle([0, 0, cw, ch], fill=(1, 0, 102))
    cx, cy, r = cw * 0.40, ch / 2, ch * 0.40
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(255, 204, 0))
    r2 = r * 0.84
    d.ellipse([cx - r2 + r * 0.26, cy - r2, cx + r2 + r * 0.26, cy + r2], fill=(1, 0, 102))
    sx, sy, ro, ri = cw * 0.75, cy, ch * 0.34, ch * 0.17
    pts = []
    for k in range(28):
        a = -math.pi / 2 + k * math.pi / 14
        rr = ro if k % 2 == 0 else ri
        pts.append((sx + rr * math.cos(a), sy + rr * math.sin(a)))
    d.polygon(pts, fill=(255, 204, 0))
    return im


def make_aviation():
    im = Image.new("RGBA", (2048, 1024), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)

    def cell_text(c, r, txt, col, px=70, sub=None):
        cx, cy = c * 512 + 256, r * 256 + (112 if sub else 128)
        text_fit(d, (cx, cy), 470, txt, FB, px, col, anchor="mm")
        if sub:
            text_fit(d, (cx, cy + 70), 470, sub, FC, 30, col, anchor="mm")

    # helicopter tail markings (cells used by aviation.js for the 3 helicopter liveries)
    cell_text(2, 2, "POLIS", (18, 40, 100), 96)
    cell_text(3, 2, "BOMBA", (255, 255, 255), 96)
    cell_text(1, 2, "PENYELAMAT", (20, 42, 72), 64)
    # Malaysian flag in the flag cell
    im.paste(malaysia_flag(360, 180), (3 * 512 + 76, 3 * 256 + 38))
    save_both(im, os.path.join(LOGOS, "aviation-brand-atlas.png"))


def make_rail():
    Image.new("RGBA", (2048, 1024), (0, 0, 0, 0)).save(os.path.join(LOGOS, "rail-brand-atlas.png"), optimize=True)


# ---------------------------------------------------------------- favicon (twin towers)
FAV_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect x="1.5" y="1.5" width="61" height="61" rx="14" fill="#10120f" stroke="#c8f031" stroke-opacity="0.45" stroke-width="1.5"/>
  <g fill="none" stroke="#c8f031" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">
    <path d="M16 54V30h2v-6h2v-6h2v-4h1l1-8 1 8h1v4h2v6h2v6h2v24"/>
    <path d="M32 54V30h2v-6h2v-6h2v-4h1l1-8 1 8h1v4h2v6h2v6h2v24"/>
    <path d="M30 37h2M30 39.5h2"/>
    <path d="M9 54h46"/>
  </g>
</svg>
"""


def make_favicon():
    open(os.path.join(ROOT, "public", "favicon.svg"), "w").write(FAV_SVG)
    S = 256
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    k = S / 64
    d.rounded_rectangle([1.5 * k, 1.5 * k, 62.5 * k, 62.5 * k], radius=14 * k, fill=(16, 18, 15), outline=(200, 240, 49, 115), width=int(1.5 * k))
    def tower(x0):
        pts = [(16, 54), (16, 30), (18, 30), (18, 24), (20, 24), (20, 18), (22, 18), (22, 14), (23, 14), (24, 6), (25, 14), (26, 14), (26, 18),
               (28, 18), (28, 24), (30, 24), (30, 30), (32, 30), (32, 54)]
        d.line([((x + x0) * k, y * k) for x, y in pts], fill=(200, 240, 49), width=int(2.2 * k), joint="curve")
    tower(0)
    tower(16)
    d.line([(30 * k, 37 * k), (32 * k, 37 * k)], fill=(200, 240, 49), width=int(1.6 * k))
    d.line([(9 * k, 54 * k), (55 * k, 54 * k)], fill=(200, 240, 49), width=int(2.2 * k))
    im.resize((64, 64), Image.LANCZOS).save(os.path.join(ROOT, "public", "favicon.png"))
    im.save(os.path.join(ROOT, "public", "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])


if __name__ == "__main__":
    os.makedirs(LOGOS, exist_ok=True)
    make_fleet()
    make_bus()
    make_aviation()
    make_rail()
    make_favicon()
    print("KL assets written to public/logos and public/favicon.*")

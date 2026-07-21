"""Icon generator for the Throughline PWA, v3 (BRAND-MARK.md, DOC v3.1).

Draws the APPROVED "Weave" mark (three horizontal strands, community amber
on top, school teal-blue middle, employer plum bottom, with one continuous
terracotta throughline woven vertically through them) as flat vector shapes
with Pillow, faithfully reproducing weave-mark-APPROVED.svg's geometry and
LOAD-BEARING paint order (amber, plum, terracotta, teal LAST, so teal
crosses over the throughline and the throughline crosses over amber/plum).
No external assets, no network. Run with: python tools/generate_icons.py

Per BRAND-MARK.md section 3 (Simbo's recommendation, adopted here):
- Full-color Weave at 512, 192, 180 (apple touch), 128, 96, 64: the primary
  app icon. Placed on the warm paper ground (#FBF8F3), matching the
  manifest's own background_color, never floated on a bare/transparent
  ground (section 2.3: "never float the four bare strands on an
  uncontrolled color").
- Monochrome terracotta reduction (section 4) at 48, 32, 16: the favicon
  and any tiny mark, where the full weave's gaps collapse and alias.
- The maskable variant keeps the art inside the ~72% safe zone (Android's
  circle/squircle crop), same margin discipline as the v1/v2 generator.
"""
import os
from PIL import Image, ImageDraw

PAPER = (251, 248, 243, 255)   # #FBF8F3, matches manifest.webmanifest background_color
AMBER = (182, 122, 0, 255)     # #B67A00
TEAL = (29, 106, 140, 255)     # #1D6A8C
PLUM = (106, 76, 147, 255)     # #6A4C93
TERRACOTTA = (193, 95, 60, 255)  # #C15F3C

OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "icons")
os.makedirs(OUT_DIR, exist_ok=True)


def capsule_line(draw, p1, p2, width, color):
    """A round-capped line segment: the straight stroke plus a filled
    circle at each endpoint (Pillow has no native round-cap line primitive;
    this is the same technique the v1 generator used for its dot pattern,
    generalized to a line)."""
    draw.line([p1, p2], fill=color, width=max(1, round(width)))
    r = width / 2
    for (x, y) in (p1, p2):
        draw.ellipse([x - r, y - r, x + r, y + r], fill=color)


def draw_weave(draw, ox, oy, scale):
    """Draws the full-color Weave at the given origin/scale, in the
    LOAD-BEARING paint order from weave-mark-APPROVED.svg: amber, then
    plum, then the terracotta throughline, then teal LAST (so teal crosses
    OVER the throughline, and the throughline crosses over amber/plum).
    Geometry is the SVG's own 100x100 viewBox coordinates, scaled.
    Do not reorder these four draw calls.
    """
    def pt(x, y):
        return (ox + x * scale, oy + y * scale)

    stroke = 10 * scale
    capsule_line(draw, pt(25, 34), pt(75, 34), stroke, AMBER)       # top strand
    capsule_line(draw, pt(25, 66), pt(75, 66), stroke, PLUM)        # bottom strand
    capsule_line(draw, pt(50, 28), pt(50, 72), stroke, TERRACOTTA)  # the throughline
    capsule_line(draw, pt(25, 50), pt(75, 50), stroke, TEAL)        # middle strand, painted LAST


def draw_reduction(draw, ox, oy, scale, color):
    """The monochrome reduction (BRAND-MARK.md section 4): three BROKEN
    strands (each opens to let the throughline pass) plus one continuous
    throughline, drawn last so it runs cleanly through. For 48px and below."""
    def pt(x, y):
        return (ox + x * scale, oy + y * scale)
    stroke = 11 * scale
    for y in (34, 50, 66):
        capsule_line(draw, pt(25, y), pt(43, y), stroke, color)
        capsule_line(draw, pt(57, y), pt(75, y), stroke, color)
    capsule_line(draw, pt(50, 26), pt(50, 74), stroke, color)


def make_icon(size, filename, safe_ratio=1.0, background=PAPER):
    """Full-color Weave, centered, on the paper ground. safe_ratio < 1
    shrinks the art (never the canvas) to clear a maskable safe zone."""
    img = Image.new("RGBA", (size, size), background)
    draw = ImageDraw.Draw(img)
    scale = (size / 100) * safe_ratio
    # The art's own bounding box is roughly x/y 25..75 (a 50-unit square)
    # centered in the 100-unit frame; centering by canvas midpoint keeps
    # that true at any scale.
    ox = size / 2 - 50 * scale
    oy = size / 2 - 50 * scale
    draw_weave(draw, ox, oy, scale)
    img.save(os.path.join(OUT_DIR, filename))
    print("wrote", filename)


def make_apple_touch(size, filename):
    # No transparency; iOS adds its own corner rounding.
    img = Image.new("RGB", (size, size), PAPER[:3])
    draw = ImageDraw.Draw(img)
    scale = size / 100
    ox = size / 2 - 50 * scale
    oy = size / 2 - 50 * scale
    draw_weave(draw, ox, oy, scale)
    img.save(os.path.join(OUT_DIR, filename))
    print("wrote", filename)


def make_favicon(size, filename, color=TERRACOTTA[:3]):
    """Monochrome reduction, for 48px and below (section 4)."""
    img = Image.new("RGBA", (size, size), PAPER)
    draw = ImageDraw.Draw(img)
    scale = size / 100
    ox = size / 2 - 50 * scale
    oy = size / 2 - 50 * scale
    draw_reduction(draw, ox, oy, scale, color)
    img.save(os.path.join(OUT_DIR, filename))
    print("wrote", filename)


# Primary PWA icon glyphs, full-color Weave (BRAND-MARK.md section 3, item 1)
make_icon(192, "icon-192.png")
make_icon(512, "icon-512.png")
# Maskable: keep the mark inside the center ~72% safe zone (Android crops outside it).
make_icon(512, "maskable-512.png", safe_ratio=0.72)
make_apple_touch(180, "apple-touch-icon-180.png")

# Favicon sizes, monochrome reduction (BRAND-MARK.md section 3, item 2)
make_favicon(48, "favicon-48.png")
make_favicon(32, "favicon-32.png")
make_favicon(16, "favicon-16.png")

"""One-time icon generator for the Throughline PWA (frontend-spec.md section 2.1/2.2).
Draws the wordmark mark (three dots joined by one line, "the literal
throughline") as flat vector shapes with Pillow, no external assets, no
network. Run with: python tools/generate_icons.py
"""
import os
from PIL import Image, ImageDraw

PRIMARY = (15, 92, 86, 255)   # #0F5C56
WHITE = (255, 255, 255, 255)

OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "icons")
os.makedirs(OUT_DIR, exist_ok=True)


def draw_mark(draw, cx, cy, span, dot_r, line_w, color):
    """Three dots joined by one continuous line, centered at (cx, cy),
    spanning `span` px total width."""
    xs = [cx - span / 2, cx, cx + span / 2]
    # Connecting line
    draw.line([(xs[0], cy), (xs[2], cy)], fill=color, width=line_w)
    for x in xs:
        draw.ellipse([x - dot_r, cy - dot_r, x + dot_r, cy + dot_r], fill=color)


def make_icon(size, filename, safe_ratio=1.0, background=PRIMARY, mark_color=WHITE):
    img = Image.new("RGBA", (size, size), background)
    draw = ImageDraw.Draw(img)
    mark_span = size * 0.5 * safe_ratio
    dot_r = size * 0.075 * safe_ratio
    line_w = max(2, int(size * 0.028 * safe_ratio))
    draw_mark(draw, size / 2, size / 2, mark_span, dot_r, line_w, mark_color)
    img.save(os.path.join(OUT_DIR, filename))
    print("wrote", filename)


def make_apple_touch(size, filename):
    # No transparency; iOS adds its own corner rounding.
    img = Image.new("RGB", (size, size), PRIMARY[:3])
    draw = ImageDraw.Draw(img)
    mark_span = size * 0.5
    dot_r = size * 0.075
    line_w = max(2, int(size * 0.028))
    draw_mark(draw, size / 2, size / 2, mark_span, dot_r, line_w, WHITE[:3])
    img.save(os.path.join(OUT_DIR, filename))
    print("wrote", filename)


make_icon(192, "icon-192.png")
make_icon(512, "icon-512.png")
# Maskable: keep the mark inside the center 80% safe zone (Android crops outside it).
make_icon(512, "maskable-512.png", safe_ratio=0.72)
make_apple_touch(180, "apple-touch-icon-180.png")

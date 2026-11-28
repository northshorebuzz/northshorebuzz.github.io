"""Make Facebook / social profile pictures for the Brand Hub.

Square 1080x1080 PNG (Facebook needs at least 320x320, shows it as a circle).
The logo is sized so its whole box sits inside the circle with a safe margin
(box diagonal = 78% of the circle), so Facebook's round crop never clips it.

Usage (needs: pip install cairosvg pillow):
  python3 make-social.py <logo.svg or .png> <background hex> <out.png>
Example:
  python3 make-social.py ../assets/tansy/logo-dark.svg "#FFFFFF" ../assets/tansy/facebook-white.png
"""
import io, math, sys
from PIL import Image

SIZE = 1080
SAFE = 0.78

def load(path, width):
    if path.lower().endswith('.svg'):
        import cairosvg
        return Image.open(io.BytesIO(cairosvg.svg2png(url=path, output_width=width * 2))).convert('RGBA')
    return Image.open(path).convert('RGBA')

def main(src, bg, out):
    probe = load(src, 1000)
    ratio = probe.width / probe.height
    w = int(SAFE * SIZE / math.sqrt(1 + 1 / ratio ** 2))
    h = int(w / ratio)
    logo = load(src, w).resize((w, h), Image.LANCZOS)
    im = Image.new('RGBA', (SIZE, SIZE), bg)
    im.alpha_composite(logo, ((SIZE - w) // 2, (SIZE - h) // 2))
    im.convert('RGB').save(out)

if __name__ == '__main__':
    main(*sys.argv[1:4])

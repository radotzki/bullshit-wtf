# Makes the link previews (game/src/assets/og-*.png) small enough for chat apps: 256 colours, no dithering.
# Usage: python3 graphics/previews/shrink.py [folder]
import sys, os, glob
from PIL import Image
d = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'game', 'src', 'assets')
tot = 0
for f in sorted(glob.glob(os.path.join(d, 'og-*.png'))):
    im = Image.open(f).convert('RGB').quantize(256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    im.save(f, optimize=True); tot += os.path.getsize(f)
print('%d KB in all, largest %d KB' % (tot // 1024, max(os.path.getsize(f) for f in glob.glob(os.path.join(d, 'og-*.png'))) // 1024))

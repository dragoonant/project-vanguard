# Copy the newest Gemini download (or the image file given) into art/concepts/parts/<name>.jpg: RGB, at most 1600 px,
# no metadata.
#   python tools/models/take-part.py <name> [<image>]
import os, sys, glob
from PIL import Image
d = os.path.join(os.path.expanduser('~'), 'Downloads')
f = sys.argv[2] if len(sys.argv) > 2 else max(glob.glob(os.path.join(d, 'Gemini_Generated_Image_*')), key=os.path.getmtime)
im = Image.open(f).convert('RGB')
im.thumbnail((1600, 1600))
os.makedirs('art/concepts/parts', exist_ok=True)
im.save(f'art/concepts/parts/{sys.argv[1]}.jpg', quality=92)
print(sys.argv[1], os.path.basename(f), im.size)

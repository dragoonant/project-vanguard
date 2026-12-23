# Copy a downloaded concept into art/concepts/<name>.jpg: RGB, at most 1600 px, no metadata.
#   python tools/models/take-concept.py <download> <name>
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
im.thumbnail((1600, 1600))
im.save(f'art/concepts/{sys.argv[2]}.jpg', quality=90)
print(sys.argv[2], im.size)

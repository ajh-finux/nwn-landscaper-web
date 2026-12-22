# SPDX-License-Identifier: MIT
from PIL import Image
from zipfile import ZipFile
from io import BytesIO
from math import hypot,sin,cos,atan2
from hashlib import sha256
with ZipFile('Moss001_1K-JPG.zip') as z:
 raw=z.read('Moss001_1K-JPG_Color.jpg'); print('source color',sha256(raw).hexdigest())
 real=Image.open(BytesIO(raw)).crop((570,110,970,510)).resize((256,256),Image.Resampling.LANCZOS)
out=Image.new('RGBA',real.size)
for j in range(256):
 for i in range(256):
  r,g,b=real.getpixel((i,j)); lum=(.21*r+.72*g+.07*b)
  x=(i-128)/107.; y=(j-128)/91.
  a=atan2(y,x)
  shape= .92+.12*sin(a*5+.4)+.07*sin(a*9+2)+.034*cos(a*15)
  fine=(g-lum)/51.+.30*sin(i*.72)*cos(j*.62)
  d=shape-hypot(x,y)
  alpha=max(0,min(1,(d+.050*fine+.050)/.115))
  value=max(0,min(1,(lum-24)/145))
  # Dark neutral-green retone of original real shoots, depth and mottling.
  out.putpixel((i,j),(int(16+40*value),int(27+54*value),int(12+30*value),round(255*alpha)))
out.save('vendor/dry-stone-e04/moss001-velvet.png',optimize=True)
print('result',sha256(open('vendor/dry-stone-e04/moss001-velvet.png','rb').read()).hexdigest())

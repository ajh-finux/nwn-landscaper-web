#!/usr/bin/env python3
"""Prepare eight individual albedo samples plus one dark hearting cell, from CC0 ambientCG Rock 063 and 010."""
from PIL import Image, ImageFilter
import numpy as np
from io import BytesIO
from pathlib import Path
import hashlib
import zipfile
import sys
source_dir,output=(Path(x) for x in sys.argv[1:])
spec={
 'Rock063': ('e2974a91631ea872cf0ecfc3755650c970ef0e6bf4fed5777847e63884319656', ((58,51,258,221),(510,110,756,302),(194,315,447,486),(661,303,969,491))),
 'Rock010': ('15242aa745001d1e6af2df8603869ab519fc4720b3a4e744cde66a7b1b06529f', ((104,109,352,321),(584,45,897,247),(72,609,343,843),(647,640,938,858))),
}
levels=[150,147,158,139,141,154,149,158]
warm=[4,-2,6,-1,-4,1,3,-3]
atlas=np.zeros((384,384,3),dtype=np.uint8)
i=0
for source,(sha,rects) in spec.items():
 p=source_dir/f'{source}_1K-JPG.zip'
 assert hashlib.sha256(p.read_bytes()).hexdigest()==sha
 with zipfile.ZipFile(p) as archive:
  image=Image.open(BytesIO(archive.read(f'{source}_1K-JPG_Color.jpg'))).convert('L')
 for rect in rects:
  assert 0 <= rect[0] < rect[2] <= image.width and 0 <= rect[1] < rect[3] <= image.height
  stone=image.crop(rect).resize((96,96),Image.Resampling.LANCZOS)
  low=np.asarray(stone.filter(ImageFilter.GaussianBlur(7)),dtype=float)
  med=np.asarray(stone.filter(ImageFilter.GaussianBlur(1.7)),dtype=float)
  grain=np.clip(med-low,-19,19)
  v=np.clip(levels[i]+.30*(low-np.median(low))+.62*grain,110,180)
  rgb=np.stack([v+warm[i],v,v-warm[i]*.75],axis=2)
  tile=np.pad(np.round(rgb).astype(np.uint8),((16,16),(16,16),(0,0)),mode='edge')
  x,y=i%3*128,i//3*128
  atlas[y:y+128,x:x+128]=tile
  i+=1
atlas[256:384,256:384]=[102,98,88]
Image.fromarray(atlas).save(output,lossless=True,method=6)

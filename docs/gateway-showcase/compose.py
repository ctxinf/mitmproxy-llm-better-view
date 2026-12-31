#!/usr/bin/env python3
"""Compose the gateway README image from the six checked-in captures.

Install dependencies: python -m pip install -r requirements.txt
Run: python compose.py [--output PATH]
"""
import argparse
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw,ImageFont,ImageFilter
root=Path(__file__).parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path, default=root.parent / 'gateway-showcase.png')
args = parser.parse_args()
W,H=1800,2520
# Near-black blue gradient with restrained glow: the light screenshots remain the focal point.
yy,xx=np.mgrid[0:H,0:W]
bg=np.zeros((H,W,3),dtype=np.float32)
base1=np.array([10,16,30]); base2=np.array([14,20,36])
t=(yy/H)[...,None]
bg[:]=base1*(1-t)+base2*t
for colors,x,y,sx,sy in [((24,43,84),1500,300,770,430),((14,42,56),100,800,550,420),((26,16,65),1730,1930,520,450),((8,26,39),180,2140,650,440)]:
    g=np.exp(-((xx-x)**2/(2*sx*sx)+(yy-y)**2/(2*sy*sy)))
    bg+=g[...,None]*np.array(colors)
canvas=Image.fromarray(np.clip(bg,0,255).astype('uint8')).convert('RGBA')
def font(style, s):
    return ImageFont.truetype(str(root / 'fonts' / f'{style}.ttf'), s)
f_title=font('SpaceGrotesk_700Bold',73)
f_label=font('Inter_700Bold',24)
f_card=font('Inter_700Bold',31)
f_small=font('Inter_400Regular',21)
def txt(x,y,s,f,fill,anchor=None):
    ImageDraw.Draw(canvas).text((x,y),s,font=f,fill=fill,anchor=anchor)
def rounded(box,r,fill,outline=None,width=1):
    ImageDraw.Draw(canvas).rounded_rectangle(box,radius=r,fill=fill,outline=outline,width=width)
def shadow(box,r,dy=12,blur=21,opacity=120):
    layer=Image.new('RGBA',(W,H))
    ImageDraw.Draw(layer).rounded_rectangle((box[0],box[1]+dy,box[2],box[3]+dy),r,fill=(0,0,0,opacity))
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(blur)))
def capture(name):
    with Image.open(root / 'captures' / f'{name}.png') as image:
        return image.convert('RGB')
def paste(im,x,y,w,r=10):
    h=round(im.height*w/im.width)
    im=im.resize((w,h),Image.Resampling.LANCZOS)
    mask=Image.new('L',(w,h));ImageDraw.Draw(mask).rounded_rectangle((0,0,w-1,h-1),r,fill=255)
    canvas.paste(im,(x,y),mask)
    return h
# Abstract trace lines, outside screenshot panels only.
overlay=Image.new('RGBA',(W,H))
od=ImageDraw.Draw(overlay)
for i in range(6):
    pts=[(1240+i*42,0),(1430+i*42,92),(1775+i*42,92),(1800+i*42,117)]
    od.line(pts,fill=(108,163,239,28),width=2)
for i in range(8):
    y=H-18-i*8
    od.line((0,y,1800,y),fill=(80,130,180,9),width=1)
canvas.alpha_composite(overlay)
txt(52,33,'Multi-protocol API visualization',f_title,'#f5f7ff')
# Actual whole interface, in a clear browser frame.
hx,hy=54,132;hw=1692; inner=1664
hero=capture('claude-messages')
hh=round(hero.height*inner/hero.width)
hb=(hx,hy,hx+hw,hy+71+hh+14)
shadow(hb,30,18,26,175)
rounded(hb,30,'#17243b','#86a6e1',4)
rounded((hx+4,hy+4,hx+hw-4,hy+67),25,'#23344f')
ImageDraw.Draw(canvas).rectangle((hx+4,hy+40,hx+hw-4,hy+67),fill='#23344f')
for i,c in enumerate(['#fa797b','#f8c46a','#57d8a3']):
    ImageDraw.Draw(canvas).ellipse((hx+25+i*32,hy+25,hx+43+i*32,hy+43),fill=c)
rounded((hx+160,hy+15,hx+hw-160,hy+53),19,'#111d30','#435775',1)
txt(hx+hw//2,hy+22,'Claude Messages',f_small,'#c4d4ea','ma')
txt(hx+hw-76,hy+22,'↗',f_label,'#afc8ef')
paste(hero,hx+14,hy+71,inner,12)
# Feature cards. Distinct colored outer rails, dark labels, and inset actual UI screenshots.
def card(x,y,w,title,screenshot,accent):
    sw=w-28
    h=round(screenshot.height*sw/screenshot.width)
    box=(x,y,x+w,y+68+h+14)
    shadow(box,24,12,16,140)
    rounded(box,24,'#19263b',accent,3)
    rounded((x+20,y+20,x+27,y+48),4,accent)
    txt(x+44,y+16,title,f_card,'#f5f7ff')
    paste(screenshot,x+14,y+68,sw,10)
    return box[3]
r1=hb[3]+28
left=card(54,r1,850,'OpenAI Responses',capture('openai-responses'),'#b8d1de')
right=card(928,r1,818,'Gemini GenerateContent',capture('gemini-generate-content'),'#6faafd')
r2=max(left,right)+26
# Smaller specialized renderers in a dense 2-column masonry.
l1=card(54,r2,676,'OpenAI Embeddings',capture('openai-embeddings'),'#50d7c7')
l2=card(54,l1+22,676,'Decision · SystemOne',capture('systemone-decision'),'#5ed2ff')
r=card(754,r2,992,'Rerank',capture('rerank'),'#b08bff')
end=max(l2,r)+36
# align the bottom visual band cleanly (the right card is intentionally a taller panel).
assert end <= H, (end,H)
canvas=canvas.crop((0,0,W,end)).convert('RGB')
canvas.save(args.output, optimize=True)
print(f'{args.output}: {canvas.width} x {canvas.height}')

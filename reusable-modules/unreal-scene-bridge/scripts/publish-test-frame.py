"""Publish static RGBA bars, manually taking over the selected LED by default."""
import argparse
import urllib.request
import urllib.parse

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--server', default='http://127.0.0.1:10009')
parser.add_argument('--display', default='scoreboard-ad')
parser.add_argument('--width', type=int, default=1024)
parser.add_argument('--height', type=int, default=1024)
parser.add_argument('--automatic', action='store_true')
args = parser.parse_args()
if not (1 <= args.width <= 4096 and 1 <= args.height <= 4096):
    parser.error('width and height must be within 1..4096')
colors = [(255,255,255),(255,200,0),(0,200,220),(30,190,70),(220,20,160),(220,25,30),(20,60,220)]
frame = bytearray(args.width*args.height*4)
for y in range(args.height):
    for x in range(args.width):
        rgb = colors[min(len(colors)-1, x*len(colors)//args.width)]
        if y > args.height*3//4: rgb = tuple(c//3 for c in rgb)
        offset = (y*args.width+x)*4
        frame[offset:offset+4] = bytes((*rgb,255))
query = urllib.parse.urlencode({'manual':str(not args.automatic).lower()})
url = args.server.rstrip('/')+'/api/v1/led/'+urllib.parse.quote(args.display,safe='')+'/frame?'+query
request = urllib.request.Request(url,data=frame,method='POST',headers={
    'Content-Type':'application/octet-stream',
    'X-Canvas-Width':str(args.width), 'X-Canvas-Height':str(args.height)})
with urllib.request.urlopen(request,timeout=20) as response:
    print(response.status,response.read().decode('utf-8'))

"""지역별 점자블록 원본 읽기. 결과는 모두 EPSG:5186 도형이다. 원본은 읽기만 한다."""
import csv,glob,zipfile,struct,json,math
from pyproj import Transformer
from shapely import wkt
from shapely.geometry import Polygon,Point,box
from pathlib import Path
R=str(Path(__file__).resolve().parents[2])+'/';csv.field_size_limit(10**9)
W=Transformer.from_crs(4326,5186,always_xy=True);S=Transformer.from_crs(5181,5186,always_xy=True)
def daejeon():return [wkt.loads(r['지리정보(WKT)']) for r in csv.DictReader(open(glob.glob(R+'soundRoad_demo_A/data/raw/*장애인편의시설*')[0],encoding='cp949'))]
def asan():
    z=zipfile.ZipFile(R+'raw/충남아산_장애인편의시설.zip');s=z.read('RDL_HELP_AS.shp');d=z.read('RDL_HELP_AS.dbf');H,L=struct.unpack('<HH',d[8:12]);p=100;o=[];i=0
    q=32;off=1;F={}
    while d[q]!=13:F[d[q:q+11].split(b'\0')[0].decode('cp949')]=(off,d[q+16]);off+=d[q+16];q+=32
    while p<len(s):
        n=struct.unpack('>i',s[p+4:p+8])[0]*2;c=s[p+8:p+8+n];np,nn=struct.unpack('<ii',c[36:44]);pa=list(struct.unpack(f'<{np}i',c[44:44+4*np]));v=struct.unpack(f'<{2*nn}d',c[44+4*np:44+4*np+16*nn]);P=list(zip(v[::2],v[1::2]));e=(pa+[nn])[1]
        g=Polygon(P[:e],[P[a:b] for a,b in zip(pa[1:],(pa+[nn])[2:]) if b-a>3]).buffer(0)
        r=d[H+i*L:H+(i+1)*L];f=lambda k:float(r[F[k][0]:F[k][0]+F[k][1]]);b=struct.unpack('<4d',c[4:36]);m=W.transform(f('경도'),f('위도'))
        if math.dist(((b[0]+b[2])/2,(b[1]+b[3])/2),m)<=100:o.append(g)
        i+=1;p+=8+n
    return o
def tongyeong():
    o=[]
    for r in csv.DictReader(open(glob.glob(R+'raw/점자블록-전국/경남-통영/*')[0],encoding='cp949')):
        r={k.strip():(v or '').strip() for k,v in r.items()}
        if '블' in r['장애인편의시설구분']:o.append(Point(*W.transform(float(r['경도']),float(r['위도']))))
    return o
def seoul():
    D=R+'raw/점자블록-전국/서울/';o=lambda f:csv.DictReader(open(D+f,encoding='utf-8-sig'));key=lambda r:(r['보도면관리번호'],r['보도면관리번호부번'])
    K={key(r) for r in o('SWM_BRLL_DT.csv')};O=[]
    for r in o('SWM_WKAR_AS.csv'):
        if key(r) in K:
            try:b=[float(r[k])/100 for k in('G2_XMIN','G2_YMIN','G2_XMAX','G2_YMAX')]
            except ValueError:continue
            O.append(box(*S.transform(b[0],b[1]),*S.transform(b[2],b[3])))
    return O

import csv,json,struct,zipfile
from pathlib import Path
root=Path(__file__).resolve().parent
library=root/'Asset Library'
rows=[]
def record(path,f,kind,rights):
    if kind=='.glb':
        header=f.read(20)
        assert header[:4]==b'glTF'
        model=json.loads(f.read(struct.unpack_from('<I',header,12)[0]))
    else: model=json.load(f)
    parts=[p for m in model.get('meshes',[]) for p in m['primitives']]
    triangles=sum(model['accessors'][p['indices'] if 'indices' in p else p['attributes']['POSITION']]['count']//3 for p in parts if p.get('mode',4)==4)
    images=model.get('images',[])
    rows.append([path,rights,triangles,len(parts),len(images),sum('uri' in i and not i['uri'].startswith('data:') for i in images)])
for x in sorted(library.rglob('*')):
    k=x.suffix.lower()
    rel=x.relative_to(library).as_posix()
    if k=='.zip':
        if not zipfile.is_zipfile(x):
            print('Unreadable',rel,x.stat().st_size);continue
        with zipfile.ZipFile(x) as z:
            for n in z.namelist():
                if n.endswith('.glb'):
                    with z.open(n) as f: record(rel+'!/'+n,f,'.glb','Project use - no standalone redistribution')
    if k not in ('.glb','.gltf'):continue
    pack=next((d for d in x.parents if (d/'License_Standard.txt').exists()),None)
    rights='Review model and texture rights'
    if pack and 'CC0 1.0' in (pack/'License_Standard.txt').read_text(errors='replace'):rights='CC0 per pack'
    elif rel.startswith('Stylized 3D RPG,'):rights='Project use - no standalone redistribution'
    elif '/Elbolilloduro/Cars/' in rel:rights='CC0 models per https://elbolilloduro.itch.io/cars - check branding'
    elif '/Meh.Poly/' in rel:rights='Project use only - no asset pack redistribution'
    with x.open('rb') as f:record(rel,f,k,rights)
with (root/'asset-catalog.csv').open('w',newline='',encoding='utf-8-sig') as f:
    w=csv.writer(f);w.writerow(['Library path','Review status','Mesh triangles before instancing','Primitives','Images','External images']);w.writerows(rows)
print(len(rows))
for r in rows:
 if any(n in r[0] for n in ('Car_01.glb','Pizzeria_Scene','Restaurant_J.glb','Tree_Maple','Bench_Park.glb','Truck_Taco','Park_Lamp','Buildings.glb','BurgerPiz.glb','Tacos.glb')): print(r[0].split('/')[-1],r[2:])

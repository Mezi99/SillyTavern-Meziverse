from pathlib import Path
import shutil,json,re
here=Path(__file__).resolve().parent
import sys
if len(sys.argv)!=3: raise SystemExit('install.py ST_EXTENSION_CLONE ASSET_LIBRARY')
repo=Path(sys.argv[1]).resolve()
source=here.parents[1]
if repo==source or not (repo/'.git/info/exclude').exists(): raise SystemExit('Use a separate ST clone')
if (repo/'src/mapworld3d.js').read_bytes()!=(source/'src/mapworld3d.js').read_bytes() and b'data-mz-w3d="narrative"' not in (repo/'src/mapworld3d.js').read_bytes(): raise SystemExit('Use the matching lab revision')
lab=repo/'lab'
out=lab/'hybrid'
exclude=repo/'.git/info/exclude'
if '/lab/hybrid/' not in exclude.read_text().splitlines():
 with exclude.open('a') as f:f.write('\n/lab/hybrid/\n')
out.mkdir(exist_ok=True)
assets=Path(sys.argv[2])/'Modern'
kit=next(assets.rglob('Building_Small_1.gltf')).parent
for name in ['Building_Small_1','Building_Medium_2_001','Building_Large_2','Street_2Lane']:
 file=kit/(name+'.gltf')
 shutil.copy(file,out)
 data=json.loads(file.read_text())
 for t in data['buffers']+data['images']:
  shutil.copy(kit/t['uri'],out)
for name in ['Car_01','Car_03','Car_05','Park_Lamp','Bench_Park','Truck_Taco']:
 shutil.copy(next(assets.rglob(name+'.glb')),out)
three=here/'node_modules/three'
for name in ['loaders/GLTFLoader.js','utils/BufferGeometryUtils.js']:
 path=three/'examples/jsm'/name
 (out/path.name).write_text(path.read_text(encoding='utf8').replace("'three'","'../../vendor/three.module.js'").replace('../utils/','./'),encoding='utf8')
shutil.copy(three/'LICENSE',out/'three-license.txt')
for license in (assets/'Meh.Poly').rglob('LICENSE.txt'):shutil.copy(license,out/(license.parent.name+'-license.txt'))
shutil.copy(next(assets.rglob('License_Standard.txt')),out)
html=(lab/'index.html').read_text(encoding='utf8').replace('<head>','<head><base href="../">').replace('src="city.js"','src="hybrid/city.js"').replace('Williamsburg','Hybrid street').replace('Brooklyn　·　Waterfront study','Downtown · Local study').replace('Drag to orbit　·　Scroll to zoom','Drag to look　·　Shift to run').replace('>Walk<','>Reset view<')
html=re.sub('<select .*?</select>','<select id="benchmark" style="display:none"><option value="brooklyn">Hybrid</option></select>',html)
(out/'index.html').write_text(html,encoding='utf8')
city=(lab/'city.js').read_text(encoding='utf8').replace("from '../","from '../../").replace("from './","from '../")
city=city.replace("gl_FragColor=vec4(c,1.);","""// High wisps stay fixed to the sky as the walker turns.
        vec2 uv=d.xz/max(.08,d.y+.075);
        float w=sin(uv.x*3.+sin(uv.y*4.))+sin(uv.y*8.+uv.x*1.6)+.4*sin(uv.y*19.+uv.x*6.);
        c=mix(c,horizon,.25*smoothstep(.35,2.3,w)*smoothstep(.06,.32,d.y));
        gl_FragColor=vec4(c,1.);""",1)
city=city.replace('let lastFrame' ,"""
for(const obj of scene.children)obj.visible=[sky,sun,ambient,rain].includes(obj);
document.querySelectorAll('#places button:not(#walk)').forEach(e=>e.remove());
let venue;
try{
 const {build}=await import('./block.js');
 const front=await build({scene,wet,night,time,solid,cylinder,glow});
 const {cafe}=await import('./cafe.js');
 venue=cafe({scene,front,getWalker:()=>walker,held,renderer});
}catch(e){
 document.querySelector('#status').textContent='Street loading failed · '+e.message;
 throw e;
}
function resetStreet(){
 venue.reset();
 setWalk(true);
 Object.assign(walker,{x:-14,z:-2.45,yaw:-.89,pitch:.18});
 camera.fov=77;camera.near=.08;camera.updateProjectionMatrix();
}
resetStreet();
walkButton.onclick=resetStreet;
renderer.shadowMap.needsUpdate=true;
let lastFrame""").replace("walker?setWalk(false):buttons[0].click();","resetStreet();").replace("if(clearAt(x,w.z))","if(venue.clear(x,w.z))").replace("if(clearAt(w.x,z))","if(venue.clear(w.x,z))").replace("1.85+ground(w.x,w.z)","1.77").replace('reflection.capture(renderer,scene,sky);','')
(out/'city.js').write_text(city.replace('Esc Exit','Esc Reset · H Hide'),encoding='utf8')
shutil.copy(here/'block.js',out)


shutil.copy(here/'cafe.js',out)
city=(out/'city.js').read_text(encoding='utf8').replace('rain.visible=!!wet.value','rain.visible=!venue.tick() && !!wet.value')
(out/'city.js').write_text(city,encoding='utf8')

for script in ['story.js','narrative.js','launch.js']:shutil.copy(here/script,out/script)
module=repo/'src/mapworld3d.js'
original=(source/'src/mapworld3d.js').read_bytes()
if module.read_bytes()==original:
 shutil.copy(module,out/'mapworld3d.original.js')
 button=b'<button type="button" class="mz-w3d-btn" data-mz-w3d="chatlab"'
 action=b"if (act === 'chatlab') {"
 assert original.count(button)==original.count(action)==1
 patched=original.replace(button,b'<button type="button" class="mz-w3d-btn" data-mz-w3d="narrative" title="Explore and draft without sending">Story walk</button> '+button)
 patched=patched.replace(action,b'''if (act === 'narrative') {
                const study = model?.structure && streetStudy(model.structure, worldStore());
                import('../lab/hybrid/launch.js').then(m => m.launch(study || {})).catch(e => {
                    if (statusEl) statusEl.textContent = e.message;
                });
                return;
            }
            '''+action)
 module.write_bytes(patched)
elif b'data-mz-w3d="narrative"' not in module.read_bytes():
 raise RuntimeError('Local World3D changes found, preserving them.')

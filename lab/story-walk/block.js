import {name as cafeName} from './cafe.js';
import * as T from '../../vendor/three.module.js';
import {GLTFLoader} from './GLTFLoader.js';
import {streetscape} from '../streetscape.js';
export async function build({scene,wet,night,time,solid,cylinder,glow}){
 T.Cache.enabled=true;
 const loader=new GLTFLoader();
 let front;
 const models=await Promise.all(['Building_Small_1','Building_Medium_2_001','Building_Large_2','Street_2Lane'].map(async name=>(await loader.loadAsync('hybrid/'+name+'.gltf')).scene));
 // Facade coordinates are local to the three Downtown building exports.
 const unit=new T.BoxGeometry();
 const finishes=new Map();
 function entrance(parent,i){
 const trim=[0x213833,0x26302d,0x492c24][i];
 function piece(x,y,z,w,h,d,color){
 if(!finishes.has(color))finishes.set(color,new T.MeshStandardMaterial({color,roughness:.5,metalness:color===0xdba95b?.65:.12}));
 const mesh=new T.Mesh(unit,finishes.get(color));
 mesh.position.set(x,y,z);mesh.scale.set(w,h,d);mesh.receiveShadow=true;parent.add(mesh);
 }
 const z=[.035,.10,.045][i];
 piece(0,1.31,z,1.98,2.62,.12,trim);
 piece(0,2.61,z+.06,2.04,.105,.15,trim);
 for(const side of [-1,1]){
 const x=side*.47;
 piece(x,1.78,z+.065,.77,1.37,.025,0x111f26);
 piece(x,.56,z+.08,.76,.76,.055,trim);
 piece(x,1.77,z+.09,.77,.038,.04,trim);
 piece(side*.102,1.14,z+.135,.045,.41,.075,0xdba95b);
 piece(x,.09,z+.075,.86,.085,.025,0xdba95b);
 }
 piece(0,1.29,z+.069,.019,2.54,.02,0x121414);
 }
 function place(i,x,z,rotation=0){
 const obj=models[i].clone();
 obj.position.set(x,0,z);
 if(i===1 && z===-6 && Math.abs(x+10)<2) front=obj;obj.rotation.y=rotation;
 obj.traverse(m=>{if(m.isMesh){const mat=m.material;
 mat.vertexColors=false;
 if(/FakeInterior/.test(mat.name)){
 mat.emissiveMap=mat.map;mat.emissive.set(0xffbb78);
 m.onBeforeRender=()=>mat.emissiveIntensity=.25+night.value*1.7;
 }
 if(i===3)m.onBeforeRender=()=>mat.roughness=wet.value?.24:1;
 m.castShadow=i!==3;m.receiveShadow=true;}});
 if(i!==3)entrance(obj,i);
 scene.add(obj);
 }
 for(let x=-57;x<=57;x+=6)place(3,x,0);
 for(const side of [1,-1]){
 let edge=-51;
 for(const i of (side===1?[2,0,1,2,1,0]:[1,2,0,1,2,0])){
 const bounds=new T.Box3().setFromObject(models[i]);
 place(i,edge-(side===1?bounds.min.x:-bounds.max.x),-6*side,side===1?0:Math.PI);
 edge+=bounds.max.x-bounds.min.x;
 }
 }
 place(0,59,0,-Math.PI/2);place(1,72,8,-Math.PI/2);place(1,72,-7,-Math.PI/2);place(2,-61,0,Math.PI/2);place(1,54,18,-Math.PI/2);place(1,54,-18,-Math.PI/2); function box(x,y,z,w,h,d,color,mat=solid,geo=new T.BoxGeometry(),rotation=0,yaw=0){
 const m=new T.Mesh(geo,mat.clone());m.material.color.set(color);m.position.set(x,y,z);m.scale.set(w,h,d);m.rotation.set(0,yaw,rotation);m.castShadow=true;scene.add(m);
 }
 const {tree}=streetscape({box,time,solid,cylinder,glow});
 for(const x of [-26,9,29])tree(x,-3.6);


 const names=['Car_01','Car_03','Car_05','Park_Lamp','Bench_Park','Truck_Taco'];
 const library=new Map(await Promise.all(names.map(async n=>[n,(await loader.loadAsync('hybrid/'+n+'.glb')).scene])));
 function prop(name,x,z,length,angle=0,y=0,axis='length'){
 const original=library.get(name);
 if(!original)throw Error('Missing prop '+name);
 const model=original.clone();
 const frame=new T.Group();frame.add(model);
 let bounds=new T.Box3().setFromObject(frame),size=bounds.getSize(new T.Vector3());
 if(axis==='length' && size.z>size.x)angle+=Math.PI/2;
 frame.rotation.y=angle;
 frame.scale.setScalar(length/(axis==='height'?size.y:Math.max(size.x,size.z)));
 bounds=new T.Box3().setFromObject(frame);
 const center=bounds.getCenter(new T.Vector3());
 frame.position.set(x-center.x,y-bounds.min.y,z-center.z);
 frame.traverse(m=>{if(m.isMesh)m.castShadow=m.receiveShadow=true;});
 scene.add(frame);
 }
 for(const [x,z,id,l] of [[-25,1.9,'01',4],[-3,1.9,'03',4.45],[13,-1.85,'05',4.9],[26,1.8,'01',4],[37,-1.8,'03',4.45]]){
 prop('Car_'+id,x,z,l,z>0?Math.PI:0,-.15);
 }
 prop('Truck_Taco',19,1.8,5.4,Math.PI,-.15);
 for(const x of [-32,-15,-4,6,17,26,38]){
 for(const side of [-1,1]){
 const u=x+(side>0?4:0);
 prop('Park_Lamp',u,3.32*side,3.55,0,0,'height');
 if(Math.abs(u)<22){
 const lamp=new T.PointLight(0xffbf80,0,10);
 lamp.position.set(u,3.1,3.32*side);
 const marker=new T.Mesh(new T.SphereGeometry(.102),new T.MeshBasicMaterial({color:0xffe6bc}));
 marker.position.copy(lamp.position);scene.add(marker,lamp);
 const update=()=>lamp.intensity=night.value*24;
 update();
 document.querySelectorAll('nav button').forEach(button=>button.addEventListener('click',update));
 }
 }
 }
 for(const x of [-19,1,14,34])prop('Bench_Park',x,-3.55,1.85,Math.PI);
 for(const x of [-28,-7,7,23])prop('Bench_Park',x,3.6,1.85);
 // Canvas signs give each shop a separate identity.
 function sign(x,z,title,color,width){
 const c=document.createElement('canvas');c.width=1024;c.height=144;
 const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,1024,144);
 ctx.strokeStyle='#e7bb80';ctx.lineWidth=4;ctx.strokeRect(9,9,1006,126);
 ctx.fillStyle='#ffebbf';ctx.font='bold 76px Georgia';ctx.textAlign='center';ctx.fillText(title,512,98,960);
 const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;
 const panel=new T.Mesh(new T.BoxGeometry(width,.74,.18),new T.MeshBasicMaterial({map:tex}));
 panel.position.set(x,3.6,z);scene.add(panel);
 }
 sign(front.position.x,-5.52,cafeName,'#1a3935',5.5);
 sign(5,-5.54,'EAST   •   BOOKS','#4a2020',5);
 sign(21,-5.5,'RIVER    MARKET','#163346',6);
 sign(-2,5.52,'HARBOUR    DINER','#6f2720',5.4);
 return front;
}

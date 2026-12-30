import * as T from '../vendor/three.module.js';

import {study} from './benchmark.js';
import {buildStreet} from './midtown.js';
import {foundryKit,exhibition} from './foundry.js';
import {displays,sideBays,pane} from './frontages.js';
import {canopy,galleryGlass} from './finishes.js';
import {contact,pool,illuminate,weather,traffic,wet} from './atmosphere.js';
import {streetZ,localZ,bend,ground,shore,onLand,parcels,piers} from './district.js';
import {grade,rows,columns} from './grade.js';
import {masonryWall,sidewalk,asphalt,steel} from './materials.js';
import {displacement} from './movement.js';

// Fixed art-direction study. Local metres, river to the north (-Z).
let seed = 1983;
function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
}
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(42, innerWidth / innerHeight, .5, 2700);
const renderer = new T.WebGLRenderer({ antialias:true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
const sun = new T.DirectionalLight();
sun.position.set(-95,65,46);
sun.castShadow = true;
Object.assign(sun.shadow.camera,{left:-110,right:110,top:110,bottom:-110,near:1,far:300});
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.mapSize.set(2048,2048);
sun.shadow.normalBias = .045;
const ambient = new T.HemisphereLight(0xfffaff,0x927979,1);
scene.add(sun,ambient);
scene.fog = new T.FogExp2(0xf4ac91,.0015);
const time={value:0};
const night = {value:.6};
const horizon = {value:scene.fog.color};
const zenith = {value:new T.Color()};
const sky = new T.Mesh(new T.SphereGeometry(2100,48,32), new T.ShaderMaterial({
    side:T.BackSide, uniforms:{horizon,zenith,night},
    vertexShader:`varying vec3 dir; void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 dir; uniform vec3 zenith,horizon; uniform float night;
    void main(){
        vec3 d=normalize(dir);
        float s=distance(d,normalize(vec3(-.6,.105,-1.)));
        vec3 c=mix(horizon,zenith,smoothstep(-.05,.42,d.y));
        c+=vec3(1.,.52,.19)*(.65*exp(-s*5.)+(1.-night)*(1.-smoothstep(.021,.023,s)));
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
    }`
}));
scene.add(sky);

// Repeat windows in metres, with a stable light pattern per building.
const brickMap=masonryWall.map;
const facade = new T.MeshStandardMaterial({roughness:.82});
facade.onBeforeCompile = shader=>{
    shader.uniforms.night=night;
    shader.uniforms.brickMap={value:brickMap};
    const vary='varying vec3 wall; varying float roof; varying float key;\n';
    shader.vertexShader=vary+shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        vec3 size=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
        roof=abs(normal.y);
        wall=(position+.5)*size;
        key=mod(floor(instanceMatrix[3].x),79.);
    `);
    shader.fragmentShader='uniform sampler2D brickMap; uniform float night;\n'+vary+shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        vec2 st=vec2(wall.x+wall.z,wall.y)/vec2(2.5,3.4);
        vec2 cell=fract(st);
        diffuseColor.rgb*=mix(vec3(1.),texture2D(brickMap,vec2(wall.x+wall.z,wall.y)/3.2).rgb*1.9,1.-roof);
        float r=fract(sin(dot(floor(st),vec2(12.37,63.4))+floor(key+.5))*4375.5);
        float win=step(.16,cell.x)*step(cell.x,.84)*step(.18,cell.y)*step(cell.y,.84)*(1.-roof);
        float lit=step(.79,r)*night*win;
        diffuseColor.rgb*=mix(.48,1.,smoothstep(0.,3.,wall.y));
        diffuseColor.rgb*=1.-.24*step(.94,cell.y);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.055,.105,.15)*(.5+r),win);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.12,.13,.16),roof);
        totalEmissiveRadiance+=lit*mix(vec3(1.,.48,.14),vec3(1.,.86,.52),r*r);
    `);
};
const solid=new T.MeshStandardMaterial();
const glow=new T.MeshBasicMaterial();
const reflection=galleryGlass(night,wet,horizon);
const glass=reflection.material;
T.DefaultLoadingManager.onLoad=reflection.invalidate;
const cube=new T.BoxGeometry();
const cylinder=new T.CylinderGeometry(.5,.5,1,12);
const batches=new Map();
const obstacles=[];
const dummy=new T.Object3D();
function box(x,y,z,w,h,d,color,material=solid,geometry=cube,rotation=0,yaw=0){
    // Footprints intersecting a pedestrian, excluding pavement and road markings.
    if(y<2 && y+h>.35 && z>-90 && z<230){
        obstacles.push([x-w/2-.55,x+w/2+.55,z-d/2-.55,z+d/2+.55]);
    }
    if(y===0 && h>.35 && z>-90 && z<230) contact(x,z,w,d);
    const id=geometry.uuid+material.uuid;
    if(!batches.has(id)) batches.set(id,{geometry,material,items:[]});
    dummy.position.set(x,y+h/2+ground(x,z),z);
    dummy.rotation.set(0,yaw,rotation);
    if(y===.01 || (w===4.5 && d===2) || (w===2.7 && d===1.9)){
        const v=localZ(x,z);
        dummy.rotation.y=d===3?Math.atan((bend(v+.1)-bend(v-.1))*5)
            :-Math.atan((streetZ(x+.1,v)-streetZ(x-.1,v))*5);
        dummy.rotation.x=-Math.atan((ground(x,z+.1)-ground(x,z-.1))*5);
        dummy.rotation.z=Math.atan((ground(x+.1,z)-ground(x-.1,z))*5);
    }
    dummy.scale.set(w,h,d);
    dummy.updateMatrix();
    batches.get(id).items.push([dummy.matrix.clone(),new T.Color(color)]);
}
function finish(){
    for(const {geometry,material,items} of batches.values()){
        const mesh=new T.InstancedMesh(geometry,material,items.length);
        items.forEach(([m,c],i)=>{mesh.setMatrixAt(i,m);mesh.setColorAt(i,c);});
        mesh.castShadow=mesh.receiveShadow=material!==glow && material!==glass;
        scene.add(mesh);
    }
    batches.clear();
}
const pick=arr=>arr[Math.floor(random()*arr.length)];
const masonry=[0x9c5e49,0x80483b,0xcebca1,0x735249,0xc58263,0x686776];
const iron=0x303443;
const cap=new T.ConeGeometry(.5,1,12);
function tower(x,y,z){
    for(const dx of [-1,1]) for(const dz of [-1,1]) box(x+dx,y,z+dz,.17,3,.17,iron);
    box(x,y+3,z,3.6,4,3.6,0x754836,solid,cylinder);
    for(const dy of [3.3,4.7,6.6]) box(x,y+dy,z,3.7,.12,3.7,iron,solid,cylinder);
    box(x,y+7,z,4.4,1.35,4.4,iron,solid,cap);
}
function building({x,z,width:w,depth:d,floors,style}){
    const h=floors*3.4;
    const trim=[0xefe0bd,iron,0x956645,0x63878a][style];
    const paint=[0x254942,0x902f22,0x243248,0xce923e][style];
    box(x,0,z,w,h,d,pick(masonry),facade);
    box(x,h-.5,z,w+.45,.45,d+.45,trim);
    if(style===0){
        box(x,h,z,w*.76,3.4,d*.66,0xd7d3c4,facade);
        box(x,h+3.4,z,w*.8,.25,d*.7,iron);
    }else if(style===1){
        tower(x,h,z);
    }else if(style===2){
        // Stepped parapet with a recessed roof terrace.
        for(let n=0;n<3;n++) box(x,h+n*.52,z,w*(.88-.18*n),.55,d*.78,0x936354);
        for(const side of [-1,1])box(x+side*.43*w,h,z,.3,.85,d,trim);
    }else{
        box(x,h,z,w*.4,2,d*.4,0x777579);
        for(let n=-1;n<=1;n++) box(x-w*.32,h,z+n*2,1.3,1,1.5,0xa9aba8);
    }
    // Corner blocks have shop windows on the avenue as well.
    for(const side of [-1,1]){
        const end=x+side*w/2;
        const offset=end-bend(localZ(x,z));
        if(Math.abs(offset-Math.round(offset/68)*68)>19){
            pool(end+side*2,z,5,d*.72,.61);
            box(end,.22,z,.22,3,d-.1,paint);
            for(let n=-2;n<=2;n++){
                const v=z+n*d/5;
                box(end+side*.14,.55,v,d*.17,2.2,1,0xffffff,n%2?sideBays[style]:displays[style],pane,0,side*Math.PI/2);
            }
            box(end+side*.45,2.91,z,.98,.3,d,paint);
        }
        const face=z+side*d/2;
        pool(x,face+side*2,w*.76,5,.53);
        if(style===1 || style===3){
            for(let i=1;i<floors;i++){
                box(x,3.4*i,face,4,.12,2,iron);
                box(x,3.4*i+1,face+side,4,.1,.1,iron);
                for(const dx of [-1.9,0,1.9]) box(x+dx,3.4*i,face+side,.08,1,.08,iron);
            }
        }
        // Glazed shopfronts and stoops on the two public elevations.
        box(x,.22,face,w-.25,3,.32,paint);
        box(x,.22,face+side*.19,1.5,2.52,.12,iron);
        for(const dir of [-1,1]){
            const a=x+dir*w*.29;
            box(a,.58,face+side*.2,w*.33,2,1,0xffffff,dir===side?sideBays[style]:displays[style],pane,0,side===1?0:Math.PI);
        }
        if(style!==1){
            box(x,2.88,face+side*.84,w-.18,.16,1.6,paint);
            box(x,2.6,face+side*1.6,w-.18,.4,.09,paint);
            if(style===2) for(let n=-3;n<=3;n++)
                box(x+n*w/8,2.59,face+side*1.62,w/16,.41,.13,0xeee1bc);
        }else{
            for(let n=0;n<3;n++) box(x,.22,face+side*(1.1-.35*n),2.3,.16*(n+1),.4,0xb19077);
        }
    }
}
// Far bank and layered skyline.
box(0,-8,-760,2400,8,800,iron);
for(let i=0;i<430;i++){
    const x=random()*1600-800,z=-385-random()*560;
    const h=12+random()**3*(40+(-z-385)*.36);
    const w=12+random()*30;
    box(x,0,z,w,h,w,pick([0x607080,0x696d82,0x9e8d81,0x485767]),facade);
    if(h>90) box(x,h,z,w*.65,12,w*.7,iron,facade);
}
for(const [x,z,h] of [[-170,-550,205],[55,-650,240],[310,-540,180]]){
    for(let i=0;i<4;i++) box(x,h*i/4,z,45-i*9,h/4,40-i*7,0x647189,facade);
    box(x,h,z,1,35,1,iron);
    box(x,h+35,z,2,2,2,0xff4632,glow);
}
// Sample both the grade breaks and the bends. The mesh and markings use
// the same centreline, including the final descent to the quay.
function subdivide(profile){
    const points=[profile[0][0]];
    for(const [end] of profile.slice(1)){
        const start=points.at(-1);
        const count=Math.ceil((end-start)/4);
        for(let i=1;i<=count;i++)points.push(start+(end-start)*i/count);
    }
    return points;
}
const xs=subdivide(columns),zs=subdivide(rows);
const street=new T.PlaneGeometry(1,1,xs.length-1,zs.length-1);
for(const [j,z] of zs.entries())for(const [i,u] of xs.entries()){
    const n=j*xs.length+i,x=u+bend(z);
    street.attributes.position.setXYZ(n,x,grade(u,z)-.025,streetZ(x,z));
    street.attributes.uv.setXY(n,x/7,z/7);
}
street.computeVertexNormals();
const road=new T.Mesh(street,asphalt);
road.receiveShadow=true;
scene.add(road);

// Form the curbs and quay as strips with vertical sides, using real-world UVs.
const deckMaterial=new T.MeshStandardMaterial({
    map:sidewalk.map,normalMap:sidewalk.normalMap,roughnessMap:sidewalk.roughnessMap,
    side:T.DoubleSide,
});
function deck(points,depth){
    const positions=[],indices=[],uv=[];
    for(const [i,[x,y,z,X,Z]] of points.entries()){
        positions.push(x,y-depth,z,x,y,z,X,y,Z,X,y-depth,Z);
        uv.push(x/5,(z-depth)/5,x/5,z/5,X/5,Z/5,X/5,(Z+depth)/5);
        if(i)for(let k=0;k<3;k++){
            const n=(i-1)*4+k;
            indices.push(n,n+4,n+1,n+1,n+4,n+5);
        }
    }
    for(const n of [0,positions.length/3-4]) indices.push(n,n+1,n+2,n,n+2,n+3);
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
    geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    geo.setIndex(indices);
    const flat=geo.toNonIndexed();
    flat.computeVertexNormals();
    const mesh=new T.Mesh(flat,deckMaterial);
    mesh.receiveShadow=true;
    scene.add(mesh);
}
deck(xs.map(x=>[x,.16,-88,x,shore(x)]),2);
const foliage=canopy(time);
const leaf=new T.PlaneGeometry();
leaf.rotateX(-.48);
function tree(x,z){
    box(x,0,z,.28,4.7,.28,0x493729,solid,cylinder);
    // Keep tree variation local to the tree so changing foliage leaves the street intact.
    let state=Math.round(x*391+z*117);
    const jitter=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
    for(let i=0;i<5;i++){
        const dx=random()*3-1.5,base=3+random()*2,dz=random()*2-1;
        const tint=pick([0xab5325,0xb58142,0x706032,0x73432a]);
        box(x+dx*.5,2,z,.13,2.8,.13,0x493729,solid,cylinder,-dx*.38);
        for(let k=0;k<6;k++){
            const size=1.6+jitter()*1.8;
            const shade=new T.Color(tint).multiplyScalar(.95+jitter()*1.2);
            box(x+dx+jitter()*2-1,base+jitter()*1.9,z+dz+jitter()*2-1,
                size,size*1.1,size,shade,foliage,leaf,jitter()-.5,jitter()*Math.PI);
        }
    }
}
function streetBox(x,y,v,...args){box(x,y,streetZ(x,v),...args);}
for(let i=-6;i<=6;i++) for(let j=-1;j<=4;j++){
    const x=i*68,z=j*50;
    const pad=new T.BoxGeometry(54,.32,36,18,1,12);
    const pos=pad.attributes.position;
    for(let n=0;n<pos.count;n++){
        const v=z+pos.getZ(n),u=x+pos.getX(n)+bend(v);
        pos.setXYZ(n,u,grade(x,z)+.06+pos.getY(n),streetZ(u,v));
        pad.attributes.uv.setXY(n,u/5,streetZ(u,v)/5);
    }
    pad.computeVertexNormals();
    const curb=new T.Mesh(pad,deckMaterial);
    curb.receiveShadow=true;
    scene.add(curb);
    const reserved=study && j===0 && Math.abs(i)<=1;
    if(!reserved){
        for(const lot of parcels(i,j)){
            if(study && j!==1)lot.floors+=4+lot.style;
            building(lot);
        }
    }
    const front=x+bend(z+16);
    for(let k=-2;k<=2;k++){
        streetBox(x+bend(z+25)+k*13,.01,z+25,4,.02,.15,0xecc991);
        const v=z+k*10;
        streetBox(x+34+bend(v),.01,v,.15,.02,3,0xecc991);
        if(!(reserved && k===0) && k%2===0 && !(j===0 && i===1 && k===-2))
            {
            const tx=front+k*10+(j===0 && k===0 && i===0 ? -8 : 0);
            tree(tx,streetZ(tx,z+16));
        }
        if(random()<.48 && !(reserved && Math.abs(k)<=1)){
            const car=pick([iron,0xb9b3a5,0xc17b18,0x843738]);
            streetBox(front+k*10,0,z+19.6,4.5,1,2,car);
            streetBox(front+k*10,1,z+19.6,2.7,.65,1.9,0x394251);
        }
        for(const side of [-1,1]) streetBox(x+bend(z+25+k*1.6)+side*28,.01,z+25+k*1.6,2,.02,.7,0xc1bdaf);
    }
    pool(front+24,streetZ(front+24,z+16),10,10,.88);
    streetBox(front+24,0,z+16,.16,6,.16,iron);
    streetBox(front+24,6,z+16,.6,.7,.6,0xffda83,glow);
}
if(study){
    // Close the inland street with a deeper skyline beyond the walkable blocks.
    for(let i=-16;i<=16;i++)for(let row=0;row<5;row++){
        const x=i*30+row*6,z=-108-row*42;
        const h=25+((i*i+row*11+23)%17)*5+row*13;
        box(x,-2,z,26,h,28,pick(masonry),facade);
        box(x,h-2,z,19,10,19,0xa7a093,facade);
    }
    for(const i of [-1,0,1]){
        const x=i*68;
        for(const side of [-1,1]){
            building({x:x+side*21,z:streetZ(x+side*21,0),width:6,depth:21,floors:5+(i+1)*2,style:i+1});
        }
    }
}else for(const {x,width,length} of piers){
    const end=shore(x)-length;
    box(x,-1,(end-89)/2,width,1.15,-89-end,0x886953);
    for(let v=end+.35;v<shore(x)-1;v+=.7)
        box(x,.15,v,width,.035,.66,0xa37e60);
    for(const side of [-1,1])for(let n=end+1;n<shore(x)-2;n+=5)
        box(x+side*(width/2-.28),-1.6,n,.48,2.65,.48,iron,solid,cylinder);
}
if(!study)for(let x=-410;x<420;x+=9){
    const edge=shore(x);
    tree(x,-84);
    if(!piers.some(p=>Math.abs(p.x-x)<p.width/2)) box(x,.16,edge+.6,.3,.85,.3,iron,solid,cylinder);
    if(edge<-96 && !piers.some(p=>Math.abs(p.x-x)<p.width/2+2)){
        box(x,.16,edge+3,3,.46,.64,0x805740);
        box(x,.58,edge+2.7,3,.5,.1,0x996949);
    }
}
const kit=foundryKit({box,glow,solid,cylinder,cube,masonryWall});
function sign(name,x,y,z,w){
    const c=document.createElement('canvas');
    c.width=1024;c.height=128;
    const g=c.getContext('2d');
    g.fillStyle='#19212a';g.fillRect(0,0,1024,128);
    g.font='bold 74px Georgia';g.textAlign='center';g.fillStyle='#ffe2a5';g.fillText(name,512,90,980);
    const map=new T.CanvasTexture(c);
    map.colorSpace=T.SRGBColorSpace;
    const panel=new T.Mesh(new T.PlaneGeometry(w,w/8),new T.MeshBasicMaterial({map}));
    panel.position.set(x,y+ground(x,z),z);
    scene.add(panel);
}

// A shallow display bay lets the frames move against the exhibits as the
// viewer walks by. Keep the fixtures independent of interactive destinations.
function exhibit(x,z,index){
    const wall=z-2.2;
    box(x,.8,wall,3.55,6.45,1,0xffffff,exhibition(index),pane);
    for(const side of [-1,1]){
        box(x+side*1.65,.8,z-1.1,.3,6.45,2.2,0x966750);
        box(x+side*1.5,.9,z,.12,6.2,.22,iron);
    }
    box(x,5.7,z-1.15,.04,1.6,.04,iron);
    box(x,5.52,z-1.15,.7,.25,.7,iron,solid,cylinder);
    box(x,5.43,z-1.15,.57,.1,.57,0xffdc91,glow,cylinder);
    box(x,.7,z-1,3.4,.3,2.4,0x715048);
    box(x,7,z-1,3.4,.3,2.4,iron);
    box(x,1,z,3,4.52,.05,0xffffff,glass,pane);
    for(const dx of [-.5,.5]) box(x+dx,1,z+.07,.065,6,.1,iron);
    for(const y of [2.4,5.2,6.2]) box(x,y,z+.08,3,.065,.1,iron);
}

function shop(x,z,w,d,h,name,brick,gallery=false){
    const inset=gallery?2.4:0;
    box(x,0,z-inset/2,w,h,d-inset,brick,masonryWall);
    const front=z+d/2;
    pool(x,front+2,w*.8,7,.96);
    for(let i=0;i<w/4;i++){
        const a=x-w/2+2+i*4;
        if(gallery){
            box(a,0,front-1.2,4,1,2.4,brick,masonryWall);
            box(a,7,front-1.2,4,h-7,2.4,brick,masonryWall);
            if(a!==x) exhibit(a,front,i);
            else box(x,0,front-1.2,4,h,2.4,brick,masonryWall);
        }else{
            box(a,.85,front,3,h-2.7,.16,iron);
            const pane=(h-2.95)/2;
            for(let l=0;l<2;l++) for(let m=-1;m<=1;m++){
                const tint=pick([0xd38951,0xffcb82,0xedab6c,0x966040,0xffdf99]);
                box(a+m*.94,1+l*pane,front+.09,.85,pane-.09,.05,tint,glow);
            }
        }
        box(a,.73,front+.15,3.3,.22,.52,0xb5967e);
        box(a,h-1.9,front+.15,3.3,.22,.52,0xb5967e);
        box(a-1.8,0,front,.6,h,.6,brick,masonryWall);
    }
    if(gallery){
        kit.facade();
        // Door plaques remain decorative in this fixture.
        for(const side of [-1,1]){
            box(x+side*2.35,1.33,front+.68,.64,.48,.06,0x362b21);
            for(let k=0;k<4;k++)
                box(x+side*2.35,1.44+k*.065,front+.72,.44-k*.04,.013,.01,0xd4b996);
        }
        sign(name,x,4.31,front+2.76,4.08);
        pool(x,front+2,4,4,1);
    }else{
        kit.cornice(x,h-.63,front,w);
        for(const side of [-1,1])kit.lantern(x+side*(w/2-.4),2.7,front+.4);
        box(x,0,front+.3,5,4,.65,0xe6e1d7,steel);
        for(const side of [-1,1]){
            box(x+side*.78,.1,front+.65,1.49,3,.12,0x966347);
            box(x+side*.78,.7,front+.72,1.24,2.2,.06,0x523128,glow);
            box(x+side*.25,1.1,front+.83,.06,.58,.08,0xffd184,glow);
        }
        for(const side of [-1,1]) for(let i=-2;i<=2;i++)
            box(x+side*w/2,0,z+5*i,.45,h,.55,brick,masonryWall);
        box(x,3.8,front+1,7,.2,2,0xffffff,steel);
        sign(name,x,h-.75,front+1.15,Math.min(w-1,15));
    }
    box(x,h,z,w+.5,.4,d+.5,iron);
}
const studyViews=study?buildStreet(study,{box,sign,pool,facade,glow,iron,kit,displays:sideBays,pane}):null;
if(!study){
    shop(0,0,36,24,9,'T H E   F O U N D R Y',0xefaa91,true);
    box(-15,8,-8,2,17,2,0x8c4231,solid,cylinder);
    tower(13,9,-7);
    shop(48,0,8,24,5,'LOS PRIMOS',0x46635d);
    shop(-12,-54,16,16,6,'PIER PRESS',0x757887);
    for(let i=0;i<8;i++) tree(i*5-17,-69);
 }
finish();
illuminate(asphalt,night);
illuminate(deckMaterial,night);
const rain=weather(scene,time);
const drive=traffic(scene);

// Moving broken reflections on the channel.
const water=new T.Mesh(new T.PlaneGeometry(2300,290),new T.ShaderMaterial({
    uniforms:{night,time,horizon,wet},
    vertexShader:`varying vec3 p;void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
    fragmentShader:`varying vec3 p;uniform vec3 horizon;uniform float night,time,wet;
    float hash(vec2 q){return fract(sin(dot(q,vec2(34.15,71.67)))*14231.);}
    void main(){
        vec3 dir=normalize(p-cameraPosition);
        float wave=.5+.24*sin(p.z*3.+sin(p.x*.9+time)+time*1.7)
            +.15*sin(p.z*8.3+time*2.7+p.x)+.16*hash(floor(p.xz*vec2(.35,2.)+time*.4));
        wave=mix(wave,hash(floor(p.xz*4.+time*3.)),wet*.35);
        float band=hash(vec2(floor((dir.x+wave*.02)*115.),1.));
        vec3 col=mix(vec3(.015,.052,.09),horizon,.12+wave*.14);
        col+=vec3(1.,.51,.19)*wave*wave*(night*step(.91,band)+.8*exp(-abs(dir.x+.51)*20.));
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
    }`
}));
water.rotation.x=-Math.PI/2;
water.position.set(0,-1.2,-225);
if(!study)scene.add(water);
// Small local sources model the light under the canopy and the wall sconces.
const entryLights=(study?studyViews.slice(1).map(v=>v[1]):[-6,0,6]).map(x=>{
    const lamp=new T.PointLight(0xffb16b,0,8,2);
    const z=study?streetZ(x,13.4):x===0?14:13.45;
    lamp.position.set(x,ground(x,z)+(x===0?3.46:3.37),z);
    scene.add(lamp);
    return lamp;
});
const presets=[
    [0xffe6bc,0xc0e1fc,0x2868aa,2.2,1.8,.04,.0012],
    [0xffae72,0xf6a181,0x374979,2.1,1.05,.72,.00155],
    [0x9fbaff,0x47547d,0x090f2c,.38,.45,1,.0018],
];
let hour=1;
function light(index){
    hour=index;
    reflection.invalidate();
    const [color,fog,skyColor,key,fill,lit,density]=presets[index];
    sun.color.set(color);sun.intensity=key;
    ambient.intensity=fill;
    scene.fog.color.set(fog);scene.fog.density=density;
    zenith.value.set(skyColor);night.value=lit;
    for(const lamp of entryLights)lamp.intensity=lit*18;
    glow.color.setScalar(.52+lit);
    sun.position.y=[145,65,90][index];
    renderer.shadowMap.needsUpdate=true;
    if(wet.value){
        scene.fog.color.lerp(new T.Color(0x536681),.6);
        scene.fog.density*=2.15;
        zenith.value.lerp(new T.Color(0x1e2d42),.72);
        sun.intensity*=.45;
    }
    for(const material of [...displays,...sideBays])material.color.setScalar(.54+lit*.66);
    document.querySelectorAll('[data-hour]').forEach((el,i)=>el.setAttribute('aria-pressed',i===index));
}
document.querySelectorAll('[data-hour]').forEach((el,i)=>el.onclick=()=>light(i));
const rainButton=document.querySelector('#rain');
rainButton.onclick=()=>{
    wet.value=1-wet.value;
    rainButton.setAttribute('aria-pressed',String(!!wet.value));
    asphalt.roughness=wet.value?.33:1;
    deckMaterial.roughness=wet.value?.48:1;
    light(hour);
};
light(study?({night:2,day:0}[study.atmosphere.time]??1):1);
if(study && ['rain','storm'].includes(study.atmosphere.weather))rainButton.click();
const views=studyViews||[
    ['Overview',0,-15,98,.24,.14],
    ['Foundry',0,2,39,.22,.31,'Established','The Foundry Gallery','A converted brick workshop on Bedford Avenue.'],
    ['Deli',48,6,26,.24,-.25,'Established','Los Primos Deli','The next stop along Bedford Avenue.'],
    ['Pier Press',-12,-55,39,.27,-.23,'Suggested · Sample','Pier Press','An independent print studio by the pier. What would you bring to an open print night?'],
    ['Street',-1,12,16,-.018,.61,'Camera study','Bedford Avenue','The Foundry entrance at eye level.'],
    ['Quay',0,-38,187,.89,2.52,'Explore','Waterfront','Walk to the end of the pier or follow the promenade along the river.'],
];
let target=views[0].slice(1,6),current=[...target];
const panel=document.querySelector('aside');
const walkButton=document.querySelector('#walk');
const hint=document.querySelector('footer p');
const orbitHint=hint.textContent;
const held=new Set();
let walker=null, selected=0;
function setWalk(active){
    held.clear();
    panel.hidden=active || selected===0;
    walkButton.setAttribute('aria-pressed',String(active));
    hint.textContent=active?'WASD Move　·　← → Turn　·　Shift Faster　·　Drag to look　·　Esc Exit':orbitHint;
    camera.fov=active?70:42;
    camera.updateProjectionMatrix();
    // Start in the open lane outside the selected frontage.
    const [x,z]=views[selected][9] || [[0,24],[0,24],[48,24],[-12,-25],[8,23],[9,-91]][selected];
    walker=active?{x,z,yaw:0,pitch:.08}:null;
}
walkButton.onclick=()=>setWalk(!walker);
function clearAt(x,z){
    return (!study || z>-84) && onLand(x,z) &&
        !obstacles.some(([left,right,back,front])=>x>left && x<right && z>back && z<front);
}
function stroll(dt){
    const w=walker;
    w.yaw+=(held.has('ArrowLeft')-held.has('ArrowRight'))*dt*1.65;
    const {dx,dz}=displacement(held,w.yaw,dt);
    // Small steps and independent axes allow sliding along walls.
    const steps=Math.ceil(Math.hypot(dx,dz)/.25);
    for(let i=0;i<steps;i++){
        const x=w.x+dx/steps;
        const z=w.z+dz/steps;
        if(clearAt(x,w.z)) w.x=x;
        if(clearAt(w.x,z)) w.z=z;
    }
    camera.position.set(w.x,1.85+ground(w.x,w.z),w.z);
    camera.rotation.set(w.pitch,w.yaw,0,'YXZ');
}
const buttons=views.map((v,i)=>{
    const button=document.createElement('button');
    button.textContent=v[0];
    button.onclick=()=>{
        selected=i;
        setWalk(false);
        target=v.slice(1,6);
        panel.hidden=!i;
        if(i) [...panel.children].forEach((el,j)=>el.textContent=v[6+j]);
        buttons.forEach(b=>b.setAttribute('aria-pressed',b===button));
    };
    document.querySelector('#places').append(button);
    return button;
});
buttons[0].click();
const canvas=renderer.domElement;
document.body.append(canvas);
function resize(){
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
    renderer.setSize(innerWidth,innerHeight);
    camera.aspect=innerWidth/innerHeight;
    camera.updateProjectionMatrix();
}
resize();
window.onresize=resize;
canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId);
canvas.onpointermove=e=>{
    if(!canvas.hasPointerCapture(e.pointerId))return;
    if(walker){
        walker.yaw-=e.movementX*.004;
        walker.pitch=T.MathUtils.clamp(walker.pitch-e.movementY*.004,-1.3,1.3);
        return;
    }
    target[4]-=e.movementX*.006;
    target[3]=T.MathUtils.clamp(target[3]+e.movementY*.005,target[2]<26?-.04:0,1.43);
};
canvas.onwheel=e=>{if(!walker)target[2]=T.MathUtils.clamp(target[2]*Math.exp(e.deltaY*.001),views[selected][3]<26?13:26,245);};
window.onkeydown=e=>{
    if(e.target instanceof HTMLSelectElement)return;
    if(e.altKey || e.ctrlKey || e.metaKey)return;
    if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','KeyW','KeyA','KeyS','KeyD'].includes(e.code)){
        e.preventDefault();
        if(!walker && !e.repeat)setWalk(true);
        if(walker)held.add(e.code);
        if(e.shiftKey)held.add('Shift');
        return;
    }
    if(e.key==='Shift')held.add('Shift');
    if(e.repeat)return;
    if(e.key.toLowerCase()==='h')document.body.classList.toggle('clean');
    if(e.key==='Escape')walker?setWalk(false):buttons[0].click();
};
window.onkeyup=e=>held.delete(e.key==='Shift'?e.key:e.code);
window.onblur=()=>held.clear();
let lastFrame=0;
const reduce=matchMedia('(prefers-reduced-motion: reduce)');
renderer.setAnimationLoop(ms=>{
    time.value=reduce.matches?0:ms*.001;
    const dt=Math.min(.1,(ms-lastFrame)/1000);
    lastFrame=ms;
    if(walker) stroll(dt);
    else {
        current=current.map((v,i)=>T.MathUtils.lerp(v,target[i],reduce.matches?1:.14));
        const [x,z,r,a,b]=current;
        const focusHeight=ground(x,z)+3+.9*(1-T.MathUtils.smoothstep(r,16,26))+3*T.MathUtils.smoothstep(r,26,56);
        const eyeHeight=ground(x,z)+T.MathUtils.smoothstep(r,16,30)*4+2;
        camera.position.set(x+r*Math.cos(a)*Math.sin(b),eyeHeight+r*Math.sin(a),z+r*Math.cos(a)*Math.cos(b));
        camera.lookAt(x,focusHeight,z);
    }
    rain.visible=!!wet.value && !reduce.matches;
    drive(time.value);
    reflection.capture(renderer,scene,sky);
    sky.position.copy(camera.position);
    renderer.render(scene,camera);
    document.querySelector('#status').hidden=true;
});

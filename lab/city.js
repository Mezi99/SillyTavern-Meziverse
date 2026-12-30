import * as T from '../vendor/three.module.js';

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
const facade = new T.MeshStandardMaterial({roughness:.82});
facade.onBeforeCompile = shader=>{
    shader.uniforms.night=night;
    const vary='varying vec3 wall; varying float roof; varying float key;\n';
    shader.vertexShader=vary+shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        vec3 size=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
        roof=abs(normal.y);
        wall=(position+.5)*size;
        key=mod(floor(instanceMatrix[3].x),79.);
    `);
    shader.fragmentShader='uniform float night;\n'+vary+shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        vec2 st=vec2(wall.x+wall.z,wall.y)/vec2(2.5,3.4);
        vec2 cell=fract(st);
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
const cube=new T.BoxGeometry();
const cylinder=new T.CylinderGeometry(.5,.5,1,12);
const batches=new Map();
const obstacles=[];
const dummy=new T.Object3D();
function box(x,y,z,w,h,d,color,material=solid,geometry=cube,rotation=0){
    // Footprints intersecting a pedestrian, excluding pavement and road markings.
    if(y<2 && y+h>.35 && z>-90 && z<230){
        obstacles.push([x-w/2-.55,x+w/2+.55,z-d/2-.55,z+d/2+.55]);
    }
    const id=geometry.uuid+material.uuid;
    if(!batches.has(id)) batches.set(id,{geometry,material,items:[]});
    dummy.position.set(x,y+h/2,z);
    dummy.rotation.z=rotation;
    dummy.scale.set(w,h,d);
    dummy.updateMatrix();
    batches.get(id).items.push([dummy.matrix.clone(),new T.Color(color)]);
}
function finish(){
    for(const {geometry,material,items} of batches.values()){
        const mesh=new T.InstancedMesh(geometry,material,items.length);
        items.forEach(([m,c],i)=>{mesh.setMatrixAt(i,m);mesh.setColorAt(i,c);});
        mesh.castShadow=mesh.receiveShadow=material!==glow;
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
function building(x,z,w,d,floors){
    const h=floors*3.4;
    box(x,0,z,w,h,d,pick(masonry),facade);
    box(x,h-.6,z,w+.45,.45,d+.45,iron);
    box(x,h,z,w*.35,2,d*.4,0x777579);
    for(let i=0;i<3;i++) box(x-w*.32,h,z+i*2,1.3,1,1.5,0xa9aba8);
    if(random()<.36) tower(x+w*.24,h,z-d*.22);
    for(const side of [-1,1]){
        const face=z+side*d/2;
        for(let i=1;i<floors;i++){
            box(x,3.4*i,face,4,.12,2,iron);
            box(x,3.4*i+1,face+side,4,.1,.1,iron);
            for(const dx of [-1.9,0,1.9]) box(x+dx,3.4*i,face+side,.08,1,.08,iron);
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
box(0,-7,310,1800,6.97,800,0x373947);
const leaf=new T.IcosahedronGeometry(.5,1);
function tree(x,z){
    box(x,0,z,.34,5,.34,0x43332a);
    for(let i=0;i<5;i++) box(x+random()*3-1.5,3+random()*2,z+random()*2-1,3,3.7,3,pick([0xab5325,0xb58142,0x706032,0x73432a]),solid,leaf);
}
for(let i=-6;i<=6;i++) for(let j=-1;j<=4;j++){
    const x=i*68,z=j*50;
    box(x,0,z,54,.22,36,0x928e89);
    for(let k=-2;k<=2;k++){
        if(!(i===0&&j===1&&k>=-1) && !(i===0&&j===0) && !(i===0&&j===-1) && !(i===1&&j===0&&k===-2))
            building(x+k*10,z,9.95,25,2+Math.floor(random()*(j===-1?3:6)));
        box(x+k*13,.01,z+25,4,.02,.15,0xecc991);
        box(x+34,.01,z+k*10,.15,.02,3,0xecc991);
        if(k%2===0) tree(x+k*10+(j===0 && k===0 && i===0 ? -8 : 0),z+(j===0 && i===1 && k===-2 ? -16 : 16));
        if(random()<.65){
            const car=pick([iron,0xb9b3a5,0xc17b18,0x843738]);
            box(x+k*10,0,z+19.6,4.5,1,2,car);
            box(x+k*10,1,z+19.6,2.7,.65,1.9,0x394251);
        }
        for(const side of [-1,1]) box(x+side*28,.01,z+25+k*1.6,2,.02,.7,0xc1bdaf);
    }
    box(x+24,0,z+16,.16,6,.16,iron);
    box(x+24,6,z+16,.6,.7,.6,0xffda83,glow);
}
for(let i=-8;i<=8;i++){
    box(i*18,0,-85,16,.25,7,0x927763);
    if(i%3===0) box(i*18,-1,-107,9,1,43,0x705349);
    tree(i*18,-82);
}
function sign(name,x,y,z,w){
    const c=document.createElement('canvas');
    c.width=1024;c.height=128;
    const g=c.getContext('2d');
    g.fillStyle='#19212a';g.fillRect(0,0,1024,128);
    g.font='bold 72px sans-serif';g.textAlign='center';g.fillStyle='#ffe2a5';g.fillText(name,512,90);
    const map=new T.CanvasTexture(c);
    map.colorSpace=T.SRGBColorSpace;
    const panel=new T.Mesh(new T.PlaneGeometry(w,w/8),new T.MeshBasicMaterial({map}));
    panel.position.set(x,y,z);
    scene.add(panel);
}

function shop(x,z,w,d,h,name,brick){
    box(x,0,z,w,h,d,brick);
    const front=z+d/2;
    for(let i=0;i<w/4;i++){
        const a=x-w/2+2+i*4;
        box(a,.85,front,3,h-2.7,.16,iron);
        const rows=h>6?4:2;
        const pane=(h-2.95)/rows;
        for(let l=0;l<rows;l++) for(let m=-1;m<=1;m++){
            box(a+m*.94,1+l*pane,front+.09,.85,pane-.09,.05,
                pick([0xd38951,0xffcb82,0xedab6c,0x966040,0xffdf99]),glow);
        }
        box(a,.73,front+.15,3.3,.22,.52,0xb5967e);
        box(a,h-1.9,front+.15,3.3,.22,.52,0xb5967e);
        box(a-1.8,0,front,.6,h,.6,brick);
    }
    box(x,0,front+.3,5,4,.65,iron);
    for(const side of [-1,1]){
        box(x+side*.78,.1,front+.65,1.49,3,.12,0x966347);
        box(x+side*.78,.7,front+.72,1.24,2.2,.06,0x523128,glow);
        box(x+side*.25,1.1,front+.83,.06,.58,.08,0xffd184,glow);
    }
    for(const side of [-1,1]) for(let i=-2;i<=2;i++)
        box(x+side*w/2,0,z+5*i,.45,h,.55,brick);
    box(x,3.8,front+1,7,.2,2,iron);
    sign(name,x,h-.75,front+1.15,Math.min(w-1,15));
    box(x,h,z,w+.5,.4,d+.5,iron);
}
shop(0,0,36,24,9,'T H E   F O U N D R Y',0xab5132);
for(let i=-2;i<=2;i++){
    box(i*7,9.4,0,6.8,1,23,iron);
    for(let j=-5;j<=5;j++){
        box(i*7,10.4,j*2,4.6,.15,1.85,0xb89872,glow);
        box(i*7,10.55,j*2,.1,.1,2,iron);
    }
}
box(-15,8,-8,2,17,2,0x8c4231,solid,cylinder);
tower(13,9,-7);
shop(48,0,8,24,5,'LOS PRIMOS',0x46635d);
shop(-12,-54,16,16,6,'PIER PRESS',0x757887);
for(let i=0;i<8;i++) tree(i*5-17,-69);
finish();

// Moving broken reflections on the channel.
const time={value:0};
const water=new T.Mesh(new T.PlaneGeometry(2300,270),new T.ShaderMaterial({
    uniforms:{night,time,horizon},
    vertexShader:`varying vec3 p;void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
    fragmentShader:`varying vec3 p;uniform vec3 horizon;uniform float night,time;
    float hash(vec2 q){return fract(sin(dot(q,vec2(34.15,71.67)))*14231.);}
    void main(){
        vec3 dir=normalize(p-cameraPosition);
        float wave=hash(floor(p.xz*vec2(.35,2.)+vec2(time*.23,time*.54)));
        float band=hash(vec2(floor((dir.x+wave*.02)*115.),1.));
        vec3 col=mix(vec3(.015,.052,.09),horizon,.12+wave*.14);
        col+=vec3(1.,.51,.19)*wave*wave*(night*step(.91,band)+.8*exp(-abs(dir.x+.51)*20.));
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
    }`
}));
water.rotation.x=-Math.PI/2;
water.position.set(0,-1.2,-225);
scene.add(water);
const presets=[
    [0xffe6bc,0xc0e1fc,0x2868aa,2.2,1.8,.04,.0012],
    [0xffae72,0xf6a181,0x374979,2.1,1.05,.72,.00155],
    [0x9fbaff,0x47547d,0x090f2c,.38,.45,1,.0018],
];
function light(index){
    const [color,fog,skyColor,key,fill,lit,density]=presets[index];
    sun.color.set(color);sun.intensity=key;
    ambient.intensity=fill;
    scene.fog.color.set(fog);scene.fog.density=density;
    zenith.value.set(skyColor);night.value=lit;
    glow.color.setScalar(.52+lit);
    sun.position.y=[145,65,90][index];
    renderer.shadowMap.needsUpdate=true;
    document.querySelectorAll('nav button').forEach((el,i)=>el.setAttribute('aria-pressed',i===index));
}
document.querySelectorAll('nav button').forEach((el,i)=>el.onclick=()=>light(i));
light(1);
const views=[
    ['Overview',0,-15,98,.24,.14],
    ['Foundry',0,2,39,.22,.31,'Established','The Foundry Gallery','A converted brick workshop on Bedford Avenue.'],
    ['Deli',48,6,26,.24,-.25,'Established','Los Primos Deli','The next stop along Bedford Avenue.'],
    ['Pier Press',-12,-55,39,.27,-.23,'Suggested · Sample','Pier Press','An independent print studio by the pier. What would you bring to an open print night?'],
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
    hint.textContent=active?'↑ ↓ Move　·　← → Turn　·　Shift Faster　·　Drag to look　·　Esc Exit':orbitHint;
    camera.fov=active?70:42;
    camera.updateProjectionMatrix();
    // Start in the open lane outside the selected frontage.
    const [x,z]=[[0,24],[0,24],[48,24],[-12,-25]][selected];
    walker=active?{x,z,yaw:0,pitch:.08}:null;
}
walkButton.onclick=()=>setWalk(!walker);
function clearAt(x,z){
    return Math.abs(x)<423 && z>-87 && z<216 &&
        !obstacles.some(([left,right,back,front])=>x>left && x<right && z>back && z<front);
}
function stroll(dt){
    const w=walker;
    w.yaw+=(held.has('ArrowLeft')-held.has('ArrowRight'))*dt*1.65;
    const distance=(held.has('ArrowUp')-held.has('ArrowDown'))*dt*(held.has('Shift')?10:2.6);
    // Small steps and independent axes allow sliding along walls.
    const steps=Math.ceil(Math.abs(distance)/.25);
    for(let i=0;i<steps;i++){
        const x=w.x-Math.sin(w.yaw)*distance/steps;
        const z=w.z-Math.cos(w.yaw)*distance/steps;
        if(clearAt(x,w.z)) w.x=x;
        if(clearAt(w.x,z)) w.z=z;
    }
    camera.position.set(w.x,1.85,w.z);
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
    target[3]=T.MathUtils.clamp(target[3]+e.movementY*.005,.18,1.43);
};
canvas.onwheel=e=>{if(!walker)target[2]=T.MathUtils.clamp(target[2]*Math.exp(e.deltaY*.001),26,245);};
window.onkeydown=e=>{
    if(e.altKey || e.ctrlKey || e.metaKey)return;
    if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){
        e.preventDefault();
        if(!walker && !e.repeat)setWalk(true);
        if(walker)held.add(e.key);
        if(e.shiftKey)held.add('Shift');
        return;
    }
    if(e.key==='Shift')held.add('Shift');
    if(e.repeat)return;
    if(e.key.toLowerCase()==='h')document.body.classList.toggle('clean');
    if(e.key==='Escape')walker?setWalk(false):buttons[0].click();
};
window.onkeyup=e=>held.delete(e.key);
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
        camera.position.set(x+r*Math.cos(a)*Math.sin(b),6+r*Math.sin(a),z+r*Math.cos(a)*Math.cos(b));
        camera.lookAt(x,r<55?3+(r-26)*.1:6,z);
    }
    sky.position.copy(camera.position);
    renderer.render(scene,camera);
    document.querySelector('#status').hidden=true;
});

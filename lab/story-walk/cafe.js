import {narrative} from './narrative.js';
import * as T from '../../vendor/three.module.js';

// Only use an explicitly named cafe. Never turn an arbitrary chat location into a shop.
let snapshot;
try {snapshot=JSON.parse(sessionStorage.getItem('meziverse.lab.street'));}catch{}
const sites=Array.isArray(snapshot?.slots)?snapshot.slots.filter(s=>typeof s?.name==='string'&&typeof s.key==='string'):[];
const site=sites.find(s=>/\b(?:coffeehouse|coffee shop|espresso|cafe\b)|café|カフェ|咖啡/i.test(s.name));
export const name=site?.name||'Grove Café';
export function cafe({scene,front,getWalker,held,renderer}){
 const x0=front.position.x, door=-6;
 const room=new T.Group();room.position.set(x0,0,door);scene.add(room);
 const materials=new Map(), cube=new T.BoxGeometry();
 function box(x,y,z,w,h,d,color,angle=0){
 if(!materials.has(color))materials.set(color,new T.MeshStandardMaterial({color,roughness:.72}));
 const m=new T.Mesh(cube,color.isMaterial?color:materials.get(color));
 m.position.set(x,y,z);m.scale.set(w,h,d);m.rotation.y=angle;room.add(m);return m;
 }
 const wood=0x663826,oak=0xb27645,green=0x204844,cream=0xe6cf9e,black=0x231e21,brass=0xc28b46;
 const glow=new T.MeshBasicMaterial({color:0xffe6ae});
 function round(x,y,z,r,h,c,top=r){
 const m=new T.Mesh(new T.CylinderGeometry(top,r,h,24),c.isMaterial?c:new T.MeshStandardMaterial({color:c}));
 m.position.set(x,y,z);room.add(m);return m;
 }
 // Stagger the seams in the floorboards.
 for(let i=0;i<32;i++)for(let j=0;j<5;j++)box(-6+j*3+(i%2)*1.5,-.047,-.15-i*.3,2.994,.09,.296,[0x98603f,0x885437,0xa9704b,0x925c40][(i*5+j*3)%4]);
 box(0,4.15,-4.75,12.4,.22,9.7,cream);
 box(0,2,-9.5,12,4,.2,green);
 for(const side of [-1,1]){
 box(side*6,2,-4.75,.2,4.2,9.5,cream);
 box(side*5.87,.63,-4.75,.1,1.26,9.5,green);
 box(side*5.8,1.27,-4.75,.2,.08,9.5,oak);
 box(side*3.5,.4,0,5,.8,.15,green);
 for(let i=1;i<=6;i++)box(side*i,2,0,.1,4,.16,wood);
 }
 box(0,3.55,0,12,1,.17,green);box(0,2.6,0,12,.09,.18,wood);
 box(0,1.42,0,2,2.84,.14,green);
 for(const s of [-1,1]){box(.46*s,1.8,-.08,.76,1.46,.04,black);box(.1*s,1.15,-.15,.05,.36,.06,brass)}
 for(let i=0;i<5;i++)box(0,3.91,-.6-i*2,12,.23,.19,wood);
 // Counter, pastry case, espresso machine and wall-mounted menu.
 box(1.9,.55,-6.5,6.6,1.1,1.2,green);
 for(let i=0;i<32;i++)box(-1.28+i*.205,.55,-5.88,.038,1,.04,oak);
 box(1.9,1.13,-6.5,6.84,.14,1.34,oak);
 box(1.9,.17,-5.82,6.6,.04,.05,brass);
 for(const y of [1.25,1.62,2])box(3.55,y,-6.4,2.6,.055,.8,wood);
 for(const x of [2.28,4.82])box(x,1.61,-6.4,.05,.79,.78,brass);
 for(let i=0;i<7;i++)for(const y of [1.35,1.72])round(2.5+i*.35,y,-6.28,.14,.14,y<1.6?0xbe6928:0xe9b057,.09);
 box(1.38,1.48,-6.6,1.4,.55,.72,black);box(1.38,1.7,-6.2,1.45,.24,.14,brass);
 for(const x of [.96,1.38,1.8])round(x,1.32,-6.11,.083,.15,cream,.105);
 for(let j=0;j<3;j++){
 box(3.85,1.45+j*.61,-9.1,3.7,.08,.54,oak);
 for(let i=0;i<10;i++)round(2.31+i*.34,1.65+j*.61,-9.07,.119,.32,[cream,wood,brass][(i+j)%3]);
 }
 function print(text,x,y,z,w,h){
 const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=512;
 const ctx=canvas.getContext('2d');ctx.fillStyle='#132927';ctx.fillRect(0,0,1024,512);ctx.strokeStyle='#d5a862';ctx.lineWidth=7;ctx.strokeRect(17,17,990,478);
 ctx.fillStyle='#fff0c8';ctx.textAlign='center';
 text.forEach((v,i)=>{ctx.font=i?'48px Georgia':'bold 74px Georgia';ctx.fillText(v,512,126+i*98,924)});
 const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;
 box(x,y,z,w,h,.08,new T.MeshBasicMaterial({map:tex}));
 }
 print([name,'Espresso     ·     Filter coffee','Cappuccino     ·     Chai','Butter croissant     ·     Lemon cake'],-.46,2.48,-9.32,4.2,2.1);
 const obstacles=[[-1.78,5.55,-7.42,-4.97]];
 for(const [x,z] of [[-3.85,-2],[-3.85,-5.3],[-3.85,-8],[3.6,-2.8]]){
 round(x,.79,z,.81,.1,oak);round(x,.4,z,.09,.77,black);round(x,.05,z,.42,.07,black);
 for(const s of [-1,1]){
 box(x+s, .47,z,.55,.1,.61,wood);box(x+1.24*s,.85,z,.07,.8,.6,green);
 for(const dz of [-.22,.22])for(const dx of [-.19,.19])box(x+s+dx,.23,z+dz,.055,.46,.055,wood);
 }
 round(x,.91,z,.084,.15,cream,.103);round(x,.988,z,.087,.009,wood);
 obstacles.push([x-1.6,x+1.6,z-1,z+1]);
 }
 for(const [x,z] of [[-3.85,-2],[-3.85,-5.3],[3.6,-2.8],[.25,-6.4],[3.7,-6.4]]){
 round(x,3.57,z,.016,1.05,black);round(x,2.95,z,.41,.32,green,.12);round(x,2.78,z,.355,.035,glow);
 const lamp=new T.PointLight(0xffc784,15,6);lamp.position.set(x,2.62,z);room.add(lamp);
 }
 const fill=new T.PointLight(0xffdfaf,26,11);fill.position.set(0,3,-4);room.add(fill);
 room.visible=false;
 let inside=false;
 const ui=document.createElement('div');ui.id='venue';
 ui.innerHTML=`<style>
 #venue{position:fixed;inset:0;pointer-events:none;z-index:5;font:14px system-ui;color:#fff4db}
 #venue button,#venue dialog{pointer-events:auto}
 #venue button{background:#102527f5;border:1px solid #e6bf7866;padding:11px 18px;font:600 14px system-ui}
 #venue #act{position:absolute;bottom:19%;left:50%;transform:translateX(-50%);background:#ffdfab;color:#192527}
 #venue #map{position:absolute;left:4vw;top:24%}
 #venue dialog{background:#142526;color:inherit;width:min(410px,80vw);border:1px solid #ad8e5c;padding:22px;border-radius:20px}
 #venue dialog::backdrop{background:#071112aa}
 #venue svg{width:100%;margin:16px 0;border-radius:12px;background:#233739}
 #venue #go{background:#ffdfab;color:#102527}
 #venue #details{line-height:1.55;margin-bottom:16px}
 #venue h2{margin:6px 0}
 .clean #venue:not(:has(dialog[open])){display:none}
 </style><button id="map">M　Local map</button><button id="act" hidden></button>
 <dialog><small>LOCAL MAP　 /　 WALKING STUDY</small><h2></h2>
 <svg viewBox="0 0 400 180" role="img" aria-label="Street plan with café and your position">
 <path fill="#405455" d="M0 10h117v52H0zM195 10h96v52h-96zM296 10h104v52H296zM0 120h84v52H0zM89 120h130v52H89zM224 120h176v52H224z"/>
 <path stroke="#b09b74" stroke-dasharray="14 9" d="M0 91h400"/>
 <rect id="lot" width="70" height="52" y="10" fill="#eabb74" rx="4"/>
 <text id="pin" y="44" text-anchor="middle" fill="#172527" font-size="24">☕</text>
 <circle id="here" r="6" fill="#74e8da" stroke="#142526" stroke-width="2"/></svg>
 <div id="details"></div><button id="go">Go to entrance</button> <button id="back">Close</button></dialog>`;
 document.body.append(ui);
 const el=q=>ui.querySelector(q),dialog=el('dialog'),act=el('#act');
 const draft=narrative(ui,snapshot,site,name,held,()=>inside);
 const heading=document.querySelector('h1'),sub=document.querySelector('header span');
 const px=x=>200+x*4;
 el('#lot').setAttribute('x',px(x0)-35);el('#pin').setAttribute('x',px(x0));
 function info(){
 draft.labels();
 heading.textContent=inside?name:'Hybrid street';
 sub.textContent=inside?'Walk to the counter · E to draft':'Downtown · Local study';
 }
 function map(){
 if(dialog.open){dialog.close();return}
 held.clear();const w=getWalker();
 el('h2').textContent=name;
 el('#here').setAttribute('cx',px(w.x));el('#here').setAttribute('cy',inside?35:91+4*w.z);
 el('#details').textContent='Story · '+draft.origin()+'. Exploring · '+(inside?name:'street')+' (turquoise dot). '+(site?(site.suggested?'Suggested':'Established'):'Preview café')+'. Walking does not change the story.';
 el('#go').hidden=inside;dialog.showModal();
 }
 function move(toRoom,approach=false){
 inside=toRoom;room.visible=inside;front.visible=!inside;held.clear();
 Object.assign(getWalker(),{x:x0,z:door+(inside?-1.35:1.95),yaw:inside||approach?0:Math.PI,pitch:inside?-.06:.02});

 renderer.shadowMap.needsUpdate=true;info();
 }
 el('#map').onclick=map;el('#back').onclick=()=>dialog.close();el('#go').onclick=()=>{dialog.close();move(false,true)};
 function action(){
 const w=getWalker(),dist=Math.hypot(w.x-x0,w.z-door);
 if(inside&&w.z<door-4.05&&Math.abs(w.x-x0)<1.9)return 'order';
 if(dist<(inside?1.12:2.6))return inside?'leave':'enter';
 return '';
 }
 function interact(){
 if(dialog.open||draft.panel.open)return;
 const a=action();
 if(a==='order')draft.open();
 else if(a)move(a==='enter');
 }
 act.onclick=interact;
 window.addEventListener('keydown',e=>{
 if(draft.panel.open){e.stopImmediatePropagation();return}
 if(!dialog.open&&e.code==='KeyR'&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)draft.open();return}
 if(e.ctrlKey||e.altKey||e.metaKey)return;
 if(dialog.open&&e.code!=='KeyM'){e.stopImmediatePropagation();return}
 if(['KeyM','KeyE'].includes(e.code)){
 e.preventDefault();e.stopImmediatePropagation();
 if(!e.repeat)(e.code==='KeyM'?map:interact)();
 }
 },true);
 return {
 reset(){if(inside)move(false);info()},
 clear(x,z){if(!inside)return Math.abs(x)<40&&Math.abs(z)<5.48;
 x-=x0;z-=door;return Math.abs(x)<5.55&&z<-.39&&z>-9.04&&!obstacles.some(([a,b,c,d])=>x>a&&x<b&&z>c&&z<d)},
 tick(){const a=action();act.hidden=!a;
 const text={order:'E　Talk to the barista',enter:'E　Enter '+name,leave:'E　Return to street'}[a]||'';
 if(act.textContent!==text)act.textContent=text;

 return inside}
 };
}

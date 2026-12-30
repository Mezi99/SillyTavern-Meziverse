import * as T from '../vendor/three.module.js';
import {ground,streetZ} from './district.js';

// Bake light footprints once for the district instead of adding hundreds
// of light sources to the forward renderer.
const c=document.createElement('canvas');
c.width=2048;
c.height=1024;
const g=c.getContext('2d');
// Opaque black stores falloff in RGB through filtering and mip generation.
g.fillStyle='#000';
g.fillRect(0,0,c.width,c.height);
g.globalCompositeOperation='lighter';
export function pool(x,z,w,d,strength){
    g.save();
    g.translate(1024+2*x,512+2*z);
    g.scale(w*2,d*2);
    const gradient=g.createRadialGradient(0,0,0,0,0,1);
    gradient.addColorStop(0,'rgba(255,172,78,'+strength+')');
    gradient.addColorStop(.45,'rgba(255,135,51,'+strength*.42+')');
    gradient.addColorStop(1,'rgba(255,120,40,0)');
    g.fillStyle=gradient;
    g.fillRect(-1,-1,2,2);
    g.restore();
}
// Bake soft footprint occlusion in the same coordinates as the light map.
const shade=document.createElement('canvas');
shade.width=c.width;
shade.height=c.height;
const pen=shade.getContext('2d');
pen.fillStyle='#fff';
pen.fillRect(0,0,shade.width,shade.height);
const occlusion=new T.CanvasTexture(shade);
occlusion.flipY=false;
export function contact(x,z,w,d){
    const spread=Math.min(3, .72+Math.min(w,d)*.3);
    for(let i=1;i<=9;i++){
        const pad=spread*i/9;
        pen.fillStyle='rgba(0,0,0,'+(.18*(1-i/10))+')';
        pen.fillRect(1024+2*x-w-pad,512+2*z-d-pad,2*(w+pad),2*(d+pad));
    }
}
export const wet={value:0};
const lights=new T.CanvasTexture(c);
lights.flipY=false;
export function illuminate(material,night){
    material.onBeforeCompile=shader=>{
        Object.assign(shader.uniforms,{lit:{value:lights},occlusion:{value:occlusion},night,wet});
        shader.vertexShader='varying vec3 streetPoint;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
            #include <begin_vertex>
            streetPoint=position;
        `);
        shader.fragmentShader='varying vec3 streetPoint; uniform sampler2D lit,occlusion; uniform float night,wet;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
            vec2 uvLight=.5+streetPoint.xz/vec2(1024.,512.);
            vec3 spill=texture2D(lit,uvLight).rgb;
            vec3 ray=normalize(streetPoint-cameraPosition);
            float grazing=pow(1.-abs(ray.y),3.);
            vec2 ripple=normal.xy*.0015;
            vec3 sheen=texture2D(lit,uvLight+ripple+ray.xz*vec2(.007,.014)).rgb;
            outgoingLight*=1.-wet*.35;
            outgoingLight+=night*(spill*.31+wet*grazing*sheen*.56);
            outgoingLight+=wet*grazing*vec3(.04,.062,.1);
            outgoingLight*=texture2D(occlusion,uvLight).r;
            #include <opaque_fragment>
        `);
    };
}

export function weather(scene,time){
    const geometry=new T.BufferGeometry();
    const points=[];
    for(let i=0;i<3800;i++){
        const x=Math.random()*80,y=Math.random()*48,z=Math.random()*80;
        points.push(x,y,z,x,y,z);
    }
    geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));
    const rain=new T.LineSegments(geometry,new T.ShaderMaterial({
        uniforms:{time},transparent:true,depthWrite:false,
        vertexShader:`uniform float time;
        void main(){
            vec3 p=position+vec3(time*2.,-time*17.,time*.8)-cameraPosition;
            p=mod(p,vec3(80.,48.,80.))-vec3(40.,24.,40.);
            p+=float(gl_VertexID%2)*vec3(-.045,.4,-.02);
            gl_Position=projectionMatrix*viewMatrix*vec4(cameraPosition+p,1.);
        }`,
        fragmentShader:`void main(){gl_FragColor=vec4(.74,.84,.99,.21);}`
    }));
    rain.frustumCulled=false;
    scene.add(rain);
    return rain;
}

// Ambient vehicles run on parallel lanes, with no narrative or collision state.
export function traffic(scene){
    const cars=[];
    const cube=new T.BoxGeometry();
    for(let i=0;i<12;i++){
        const car=new T.Group();
        function part(x,y,z,w,h,d,color,lit=false){
            const material=lit?new T.MeshBasicMaterial({color}):new T.MeshStandardMaterial({color});
            const mesh=new T.Mesh(cube,material);
            mesh.position.set(x,y,z);
            mesh.scale.set(w,h,d);
            car.add(mesh);
        }
        part(0,.64,0,4.2,.82,1.8,[0xc78922,0x354151,0x963831,0xd3cabb][i%4]);
        part(-.1,1.22,0,2.6,.64,1.62,0x293443);
        for(const s of [-1,1]){
            part(2.11,.75,s*.6,.07,.2,.4,0xffefb5,true);
            part(-2.11,.75,s*.6,.07,.18,.38,0xff3211,true);
            for(const end of [-1,1])part(end*1.35,.35,s*.83,.68,.68,.22,0x171820);
        }
        scene.add(car);
        cars.push(car);
    }
    return seconds=>cars.forEach((car,i)=>{
        const dir=i%2?1:-1;
        const x=dir*((seconds*(dir>0?7:9)+i*141+460)%920-460);
        const v=25+50*(i%3-1)+dir*1.85;
        const z=streetZ(x,v);
        const next=streetZ(x+dir,v);
        car.position.set(x,ground(x,z),z);
        car.rotation.set(0,-Math.atan2(next-z,dir),Math.atan(ground(x+dir,next)-ground(x,z)),'YXZ');
    });
}

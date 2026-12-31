import * as T from '../vendor/three.module.js';
import {ground,streetZ} from './district.js';

// Cross sections along +X. Round the shoulders while keeping a flat belt line.
function shell(sections){
    const vertices=[],indices=[];
    const ring=[[0,1],[.72,1],[.94,.88],[1,.61],[1,.19],[.87,0],
        [-.87,0],[-1,.19],[-1,.61],[-.94,.88],[-.72,1]];
    const n=ring.length;
    sections.forEach(([x,base,top,width],i)=>{
        ring.forEach(([z,y],k)=>{
            vertices.push(x,base+(top-base)*y,z*width);
            const a=i*n+k,b=i*n+(k+1)%n;
            if(i)indices.push(a-n,a,b,b,b-n,a-n);
        });
    });
    const last=vertices.length/3-n;
    for(let i=1;i<n-1;i++)indices.push(0,i,i+1,last,last+i+1,last+i);
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
    geo.setIndex(indices.reverse());
    geo.computeVertexNormals();
    return geo;
}

export function sedan(){
    const body=shell([[-2.23,.38,.77,.71],[-2.12,.28,.96,.89],[-1.76,.25,1.01,.94],
        [1.32,.25,.96,.94],[2.04,.29,.86,.87],[2.22,.39,.69,.74]]);
    const cabin=shell([[-1.78,.9,.98,.79],[-1.04,.91,1.49,.74],[-.76,.9,1.55,.72],
        [.38,.9,1.53,.71],[.62,.9,1.45,.72],[1.37,.9,.94,.81]]);
    const roof=shell([[-1.1,1.43,1.49,.62],[-.77,1.49,1.58,.69],[.41,1.48,1.56,.68],[.65,1.42,1.48,.65]]);
    const wheel=new T.CylinderGeometry(.5,.5,1,20).rotateX(Math.PI/2);
    const cube=new T.BoxGeometry();
    const parts=[];
    function add(geo,color,x=0,y=0,z=0,w=1,h=1,d=1,finish='paint'){
        const transform=new T.Matrix4().makeScale(w,h,d).setPosition(x,y,z);
        parts.push({geo,color,transform,finish});
    }
    add(body,null);
    add(cabin,0x293d50,0,0,0,1,1,1,'glass');
    add(roof,null);
    add(cube,0x202530,2.2,.53,0,.06,.22,1);
    add(cube,0xccc7af,-2.24,.57,0,.04,.16,.46);
    for(const s of [-1,1]){
        add(cube,0x222732,-.27,1.2,s*.719,.115,.59,.056);
        add(cube,0xbbbdba,0,.96,s*.862,3.2,.034,.042);
        add(cube,null,.89,1.04,s*.91,.22,.11,.21);
        add(cube,0xffebb5,2.13,.694,s*.612,.14,.12,.38,'light');
        add(cube,0xff3118,-2.19,.731,s*.62,.12,.14,.38,'light');
        for(const e of [-1,1]){
            add(wheel,0x171820,e*1.41,.349,s*.866,.7,.7,.25,'rubber');
            add(wheel,0xaab0b5,e*1.41,.349,s*.995,.45,.45,.024);
            add(wheel,0x434752,e*1.41,.349,s*1.01,.26,.26,.03);
            add(cube,0xc0c1bc,e*.69-.61,.846,s*.925,.23,.04,.04);
        }
    }
    return parts;
}

// One instance batch per shared geometry and finish. Only moving cars update.
export function traffic(scene,parked,model=sedan){
    const finishes={
        paint:new T.MeshStandardMaterial({roughness:.31,metalness:.32}),
        glass:new T.MeshStandardMaterial({roughness:.12,metalness:.45,emissive:0x101822}),
        rubber:new T.MeshStandardMaterial({roughness:.95}),
        light:new T.MeshBasicMaterial(),
    };
    const batches=new Map();
    for(const part of model()){
        const key=part.geo.uuid+part.finish;
        if(!batches.has(key))batches.set(key,[]);
        batches.get(key).push(part);
    }
    const pose=new T.Object3D(), matrix=new T.Matrix4();
    function place(x,v,dir){
        const z=streetZ(x,v),y=ground(x,z);
        const slope=(streetZ(x+.5,v)-streetZ(x-.5,v));
        pose.position.set(x,y-.021,z);
        pose.rotation.set(-Math.atan(ground(x,z+.5)-ground(x,z-.5))*dir,
            -Math.atan2(slope*dir,dir),Math.atan(ground(x+.5,streetZ(x+.5,v))-ground(x-.5,streetZ(x-.5,v)))*dir,'YXZ');
        pose.updateMatrix();
        return pose.matrix;
    }
    const movers=[];
    for(const [moving,count] of [[true,12],[false,parked.length]]){
        if(!count)continue;
        for(const parts of batches.values()){
            const mesh=new T.InstancedMesh(parts[0].geo,finishes[parts[0].finish],count*parts.length);
            mesh.castShadow=!moving;
            mesh.receiveShadow=true;
            mesh.frustumCulled=!moving;
            scene.add(mesh);
            for(let i=0;i<count;i++){
                const color=moving?[0xc78922,0x354151,0x963831,0xd3cabb][i%4]:parked[i].color;
                const m=moving?null:place(parked[i].x,parked[i].v,1);
                parts.forEach((p,k)=>{
                    const index=i*parts.length+k;
                    mesh.setColorAt(index,new T.Color(p.color??color));
                    if(m)mesh.setMatrixAt(index,matrix.multiplyMatrices(m,p.transform));
                });
            }
            if(moving)movers.push({mesh,parts});
        }
    }
    return seconds=>{
        for(let i=0;i<12;i++){
            const dir=i%2?1:-1;
            const x=dir*((seconds*(dir>0?7:9)+i*141+460)%920-460);
            const m=place(x,25+50*(i%3-1)+dir*1.85,dir);
            for(const {mesh,parts} of movers)parts.forEach((p,k)=>
                mesh.setMatrixAt(i*parts.length+k,matrix.multiplyMatrices(m,p.transform)));
        }
        for(const {mesh} of movers)mesh.instanceMatrix.needsUpdate=true;
    };
}

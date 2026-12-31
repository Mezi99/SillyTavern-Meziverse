import * as T from '../vendor/three.module.js';
import {streetZ,bend} from './district.js';
import {canopy} from './finishes.js';

// Shared branch meshes, rooted at the origin. Each crown is composed around
// the actual tips so a change of scale or orientation keeps foliage attached.
export function branch(points,radius){
    const curve=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)));
    const tube=new T.TubeGeometry(curve,6,radius,6);
    const pos=tube.attributes.position,pt=new T.Vector3();
    for(let i=0;i<pos.count;i++){
        const t=Math.floor(i/7)/6;
        pt.fromBufferAttribute(pos,i).lerp(curve.getPointAt(t),t*.85);
        pos.setXYZ(i,pt.x,pt.y,pt.z);
    }
    tube.computeVertexNormals();
    return tube;
}

export function streetscape({box,time,solid,cylinder,glow}){
    const foliage=canopy(time);
    const leaf=new T.PlaneGeometry().rotateX(-.42);
    const trunk=branch([[0,0,0],[.09,1.5,.04],[0,2.7,0],[-.26,4,.2],[0,6,0]],.24);
    const limb=branch([[0,0,0],[.48,.41,.09],[1.24,1.17,-.18],[1.75,2,0]],.115);
    const litter=new T.CircleGeometry(.5,6).rotateX(-Math.PI/2);
    function tree(x,z){
        let state=Math.round(x*391+z*117);
        const rng=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
        const scale=.86+rng()*.37,phase=rng()*6.28;
        const tint=[0xba5827,0xd99032,0x948035,0x9f4326][Math.floor(rng()*4)];
        box(x,.02,z,scale,scale,scale,0x513b2c,solid,trunk,0,phase);
        for(let i=0;i<8;i++){
            const angle=phase+i*2.4,r=scale*(1.15-i*.064);
            const base=(2.18+i*.34)*scale;
            box(x,base-.5*scale,z,r,scale,r,0x60412b,solid,limb,0,angle);
            const u=x+1.75*r*Math.cos(angle),v=z-1.75*r*Math.sin(angle);
            for(let k=0;k<4;k++){
                const size=scale*(1.8+rng()*1.25);
                const color=new T.Color(tint).multiplyScalar(.64+i*.1+rng()*.57);
                box(u+rng()-.5,base+scale*(1.18+rng()),v+rng()-.5,
                    size,size,size,color,foliage,leaf,rng()-.5,k*1.54+phase);
            }
        }
        for(let k=0;k<18;k++){
            const dx=(rng()-.5)*5,dz=(rng()-.5)*2;
            box(x+dx,.225,z+dz,.09+rng()*.11,.008,.075,tint,solid,litter,0,rng()*6);
        }
    }

    function furniture(cx,v,index){
        const x=cx+bend(v+16);
        const metal=0x293339;
        const a=x+(index%2?14:-14),z=streetZ(a,v+16);
        // Slatted timber bench, facing the shops.
        for(const s of [-1,1]){
            box(a+s*.81,.22,z,.11,.44,.55,metal);
            box(a+s*.81,.62,z+.24,.08,.56,.08,metal);
        }
        for(let i=0;i<4;i++)box(a,.65,z-.21+i*.14,2.16,.065,.123,0xad6c39);
        for(let i=0;i<3;i++)box(a,.81+i*.14,z+.23,2.16,.12,.074,0x986039);
        const b=a+1.86,c=streetZ(b,v+16);
        box(b,.22,c,.57,.88,.57,metal,solid,cylinder);
        box(b,1.08,c,.61,.08,.61,0x647074,solid,cylinder);
        box(b,1.16,c,.45,.01,.45,0x15181c,solid,cylinder);
        const p=x+24,q=streetZ(p,v+16);
        box(p,.2,q,.39,.61,.39,metal,solid,cylinder);
        box(p,.74,q,.138,4.91,.138,metal,solid,cylinder);
        box(p,5.53,q,.5,.13,.5,metal,solid,cylinder);
        box(p,5.66,q,.4,.66,.4,0xffd18c,glow,cylinder);
        box(p,6.32,q,.62,.12,.62,metal,solid,cylinder);
        box(p,6.44,q,.14,.22,.14,metal,solid,cylinder);
        for(const s of [-1,1]){
            const u=x+s*23,t=streetZ(u,v+18.36);
            const yaw=-Math.atan(streetZ(u+.5,v)-streetZ(u-.5,v));
            box(u,.034,t,1.06,.023,.47,0x171b1e,solid,undefined,0,yaw);
            for(let k=-5;k<=5;k++)box(u+k*.09*Math.cos(yaw),.057,t-k*.09*Math.sin(yaw),
                .035,.018,.44,0x696964,solid,undefined,0,yaw);
        }
    }
    return {tree,furniture};
}

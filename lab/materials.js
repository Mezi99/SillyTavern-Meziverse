import * as T from '../vendor/three.module.js';

// Local image tiles. Keep surface randomness independent of building placement.
function tile(kind){
    let seed=8735;
    const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
    const c=document.createElement('canvas');
    c.width=c.height=1024;
    const g=c.getContext('2d');
    g.fillStyle=kind==='road'?'#aaa':kind==='brick'?'#c5b9ab':'#555';
    g.fillRect(0,0,1024,1024);
    if(kind!=='road'){
        const brick=kind==='brick';
        const w=brick?128:256,h=brick?32:256;
        for(let y=0;y<1024;y+=h)for(let x=0;x<1024;x+=w){
            const offset=x+(brick && y/h%2?w/2:0);
            const v=Math.floor(147+random()*(brick?98:47));
            for(const left of [offset,offset-1024]){
                g.fillStyle='rgb('+v+','+(v-random()*12)+','+(v-random()*21)+')';
                g.fillRect(left+1,y+1,w-3,h-3);
                g.fillStyle='#0004';
                g.fillRect(left+1,y+1,w-3,2);
                g.fillStyle='#fff4';
                g.fillRect(left+1,y+h-3,w-3,1);
            }
        }
    }
    // Multi-scale wear and aggregate, with seamless wrapping.
    for(const size of [128,32,8]){
        const noise=Array.from({length:size*size},()=>random());
        const at=(x,y)=>noise[(y%size)*size+x%size];
        const data=g.getImageData(0,0,1024,1024);
        for(let y=0;y<1024;y++)for(let x=0;x<1024;x++){
            const u=x*size/1024,v=y*size/1024,i=u|0,j=v|0;
            const a=T.MathUtils.lerp(at(i,j),at(i+1,j),u-i);
            const b=T.MathUtils.lerp(at(i,j+1),at(i+1,j+1),u-i);
            const grain=(T.MathUtils.lerp(a,b,v-j)-.5)*39+(size===128?(random()-.5)*95:0);
            const p=(y*1024+x)*4;
            for(let k=0;k<3;k++)data.data[p+k]+=grain;
        }
        g.putImageData(data,0,0);
    }
    const map=new T.CanvasTexture(c);
    map.wrapS=map.wrapT=T.RepeatWrapping;
    map.anisotropy=4;
    return map;
}

export const brickMap=tile('brick');
export const asphalt=tile('road');
export const paving=tile('paving');

// Use physical metres for instanced box UVs so mortar stays the same size.
export function surface(map,scale,bumpScale){
    const material=new T.MeshStandardMaterial({map,bumpMap:map,bumpScale,roughness:.82});
    material.customProgramCacheKey=()=>String(scale);
    material.onBeforeCompile=shader=>{
        shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`
            #include <uv_vertex>
            vec3 p=(instanceMatrix*vec4(position,1.)).xyz;
            vec2 tileUV=abs(normal.y)>.5?p.xz:vec2(abs(normal.x)>.5?p.z:p.x,p.y);
            vMapUv=tileUV/${scale.toFixed(2)};
            vBumpMapUv=vMapUv;
        `);
    };
    return material;
}

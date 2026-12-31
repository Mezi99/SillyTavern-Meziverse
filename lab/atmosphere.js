import * as T from '../vendor/three.module.js';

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
export function illuminate(material,night,surface='quay'){
    material.customProgramCacheKey=()=>surface;
    material.onBeforeCompile=shader=>{
        if(surface==='pavement')shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
            #include <map_fragment>
            vec2 metres=vMapUv*5.;
            vec2 edge=vec2(27.,18.)-abs(metres);
            float border=min(edge.x,edge.y);
            vec2 cell=metres/1.5;
            vec2 seam=abs(fract(cell+.5)-.5)*1.5;
            float aa=max(.002,length(fwidth(metres))*.45);
            float line=min(min(seam.x,seam.y),abs(border-.32));
            float joint=1.-smoothstep(.016-aa,.016+aa,line);
            float variation=fract(sin(dot(floor(cell),vec2(43.1,17.4)))*3584.);
            diffuseColor.rgb*=vec3(1.7,1.56,1.39)*(.9+.22*variation);
            diffuseColor.rgb*=1.+.42*(1.-smoothstep(.30,.34,border));
            diffuseColor.rgb*=1.-.72*joint*(1.-smoothstep(.04,.17,aa));
        `);
        if(surface==='road')shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
            #include <map_fragment>
            vec2 p=vMapUv*7.;
            // Block-local distance keeps gutter strips out of the junctions.
            vec2 block=abs(mod(p+vec2(34.,25.),vec2(68.,50.))-vec2(34.,25.));
            float edge=max(block.x-27.,block.y-18.);
            float gutter=1.-smoothstep(.46,.53,edge);
            float wear=texture2D(map,vMapUv*.29).g;
            float track=abs(abs(edge-5.15)-.86);
            diffuseColor.rgb*=vec3(.51,.57,.65)*(.76+wear*1.6);
            diffuseColor.rgb*=1.-.18*(1.-smoothstep(.05,.46,track));
            diffuseColor.rgb*=1.+gutter*(.65-wet);
        `).replace('#include <roughnessmap_fragment>',`
            #include <roughnessmap_fragment>
            roughnessFactor=mix(roughnessFactor,.09,wet*max(gutter,smoothstep(.16,.29,wear)));
        `);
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

import {streetZ} from './district.js';

export const sites=[0,68,-68];

export function buildStreet(study,{box,sign,pool,facade,glow,iron,kit,displays,pane}){
    const views=[['Overview',8,-17,190,.83,.03]];
    for(const [index,site] of study.slots.entries()){
        if(!site)continue;
        const x=sites[index], z=streetZ(x,0);
        const {floors,wall,accent,footprint,kind,roof,landmark,note,windows}=site.style;
        const tower=kind==='tower'||floors>=8;
        const theatre=landmark && !tower;
        const width=Math.min(36,Math.max(14,footprint*17));
        const top=Math.max(6,floors*3.4);
        const front=z+11;
        const stone=0xe0c298;
        const paint=Number.parseInt(accent.slice(1),16);
        const body=Number.parseInt(wall.slice(1),16);
        // Keep all massing within the reserved block, independent of neighbours.
        let base=0;
        const tiers=tower?[.55,.28,.17]:[1];
        for(const [k,fraction] of tiers.entries()){
            const w=width*(1-k*.19), d=22-k*5,h=top*fraction;
            box(x,base,z,w,h,d,body,windows?facade:undefined);
            box(x,base+h-.44,z,w+.55,.44,d+.5,stone);
            for(const side of [-1,1]){
                for(const offset of [-.47,-.28,0,.28,.47]){
                    box(x+w*offset,base,z+side*d/2,.55,h,.64,body);
                }
            }
            base+=h;
        }
        if(roof==='spire'){
            for(let k=0;k<4;k++)box(x,top+k*1.6,z,7-k*1.6,1.6,7-k*1.6,k%2?paint:iron,k%2?glow:undefined);
            box(x,top+6,z,.17,7,.17,stone);
            box(x,top+13,z,.3,.45,.3,0xff4630,glow);
        }
        const podium=theatre?8.2:4.7;
        box(x,0,front,width,podium,.84,iron);
        const count=Math.floor(width/3.5);
        for(let n=1-count;n<count;n+=2){
            const a=x+n*(width-1)/(2*count);
            if(kind==='shop'){
                box(a,.55,front+.46,width/count-.4,2.7,.1,0xffffff,displays[1],pane);
            }else{
                box(a,.6,front+.46,width/count-.4,3.2,.1,0xb4824b,glow);
                for(const side of [-1,1])box(a+side*.56,.6,front+.56,.09,3.2,.13,iron);
            }
            box(a,3,front+.56,width/count,.12,.15,iron);
        }
        for(const side of [-1,1]){
            box(x+side*1,.24,front+.65,1.95,3.1,.18,paint);
            box(x+side*1,.58,front+.76,1.68,2.5,.1,0x423534);
            box(x+side*.22,1,front+.86,.08,1,.08,stone);
            kit.lantern(x+side*2.35,2.7,front+.82);
        }
        const marquee=Math.min(theatre?19:tower?12:10,width-.7);
        box(x,3.75,front+1.6,marquee,.38,3,paint);
        box(x,4,front+2.94,marquee,marquee/8+.4,.4,paint);
        sign(site.name.toUpperCase(),x,4.2+marquee/16,front+3.16,marquee-.24);
        if(theatre)for(let n=-20;n<=20;n++){
            box(x+n*marquee/42,3.83,front+3.15,.12,.12,.09,0xffce7d,glow);
        }
        if(tower){
            for(const side of [-1,1]){
                const a=x+side*5.7;
                box(a,0,front+2.7,.32,4,.32,stone);
                for(let k=0;k<3;k++)box(a+side*k*.42,4,front+.51,.22,6-k,.3,paint,glow);
            }
        }
        if(theatre){
            kit.cornice(x,7.6,front+.38,width);
            for(const side of [-1,1]){
                const a=x+side*(width/2-2);
                box(a,1,front+.47,2,top+3,.92,paint);
                for(const dx of [-.66,.66])box(a+dx,1,front+.98,.09,top+2,.12,0xffb670,glow);
                for(let k=-1;k<=1;k++)box(a+k*.39,top+4,front+.48,.32,2-Math.abs(k),.5,stone);
            }
        }
        pool(x,front+3,width*.64,8,.95);
        const label=(site.current?'Now':site.suggested?'Suggested':'Established')+(site.styled?'':' · Default style');
        views.push([site.name,x,front,21,.04,.18,label,site.name,note||(site.styled?kind:'No saved building style for this location.'),[x,streetZ(x,24)]]);
    }
    return views;
}

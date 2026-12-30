import {grade} from './grade.js';

// Distances along the avenues are measured from the Foundry cross street.
// Ground and curbs follow this course. Buildings remain rigid.
export function bend(z) {
    return 13*Math.sin(z/40) - 4*Math.sin(z/19);
}

// Second shear is evaluated after the avenue bend. Fade it at the quay.
export function cross(x){
    return 7*Math.sin(x/54)-2.4*Math.sin(x/21);
}
export function streetZ(x,v){
    return v+cross(x)*Math.max(0,Math.min(1,(v+90)/22));
}
export function localZ(x,z){
    const offset=cross(x);
    if(z<=-90)return z;
    return z>=-68+offset ? z-offset : -90+(z+90)*22/(22+offset);
}

export function shore(x) {
    return -97 + 5*Math.sin(x/29) + 3*Math.cos(x/16);
}

export function ground(x,z) {
    const v=localZ(x,z);
    return grade(x-bend(v),v);
}

export const piers = [
    {x:-114,width:8,length:26}, {x:-52,width:12,length:39},
    {x:9,width:7,length:23}, {x:84,width:11,length:45},
    {x:151,width:8,length:31},
];

export function onLand(x,z) {
    if(Math.abs(x)>423 || z>216)return false;
    return z>shore(x)+.8 || piers.some(p=>
        Math.abs(x-p.x)<p.width/2-.6 && z>shore(p.x)-p.length+1);
}

// Reserve a through alley between two groups of independently sized lots.
// The gallery, deli and print shop have their own fixed footprints.
export function parcels(i,j) {
    if(i===0 && j<=0)return [];
    const key=Math.abs(i*17+j*31);
    const west=i===1 && j===0 ? -10 : -21;
    const east=i===0 && j===1 ? -11 : 21;
    const gap=(key%4)+3;
    const split=west+(east-west-gap)*(.35+.1*(key%4));
    const groups=east-west<20?[[west,east]]:[[west,split],[split+gap,east]];
    const lots=[];
    for(const [a,b] of groups){
        const count=Math.max(1,Math.round((b-a)/(9+key%5)));
        const span=(b-a)/count;
        for(let k=0;k<count;k++){
            const id=key+lots.length*7;
            const x=i*68+bend(j*50)+a+span*(k+.5);
            lots.push({
                x, z:streetZ(x,j*50+id%5-2),
                width:span-.45, depth:16+id%7,
                floors:2+id%(j===-1?3:6), style:id%4,
            });
        }
    }
    return lots;
}

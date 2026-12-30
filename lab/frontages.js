import * as T from '../vendor/three.module.js';

// Draw each storefront once, then instance its bays across the neighbourhood.
const designs = [
    ['BOTANICA', '#204a42', '#86ac65'],
    ['SECOND EDITION', '#693127', '#da8752'],
    ['BREAD & BUTTER', '#66371f', '#dc9454'],
    ['STUDIO 48', '#133246', '#589fb0'],
];

function draw([name,paint,accent], style, label=name){
    const c=document.createElement('canvas');
    c.width=512;
    c.height=384;
    const g=c.getContext('2d');
    const rect=(color,...args)=>{g.fillStyle=color;g.fillRect(...args);};
    const glow=g.createRadialGradient(256,135,8,256,180,300);
    glow.addColorStop(0,'#fff6bb');
    glow.addColorStop(1,'#ae6038');
    rect(glow,0,0,512,384);
    rect(paint,0,0,512,76);
    g.font='bold 34px Georgia';
    g.textAlign='center';
    g.fillStyle='#ffedbe';
    g.fillText(label,256,51);
    for(let i=0;i<3;i++){
        const x=88+i*168;
        rect('#382a24',x,76,4,43);
        g.fillStyle=paint;
        g.beginPath();
        g.arc(x,125,23,Math.PI,0);
        g.fill();
        if(style===0){
            for(let k=-2;k<=2;k++){
                g.fillStyle=k%2?accent:paint;
                g.beginPath();
                g.ellipse(x+k*16,253+9*Math.abs(k),16,72,k*.37,0,Math.PI*2);
                g.fill();
            }
            rect('#995030',x-32,302,64,53);
        }else if(style===3){
            rect(paint,x-60,164,120,143);
            rect('#ffedc8',x-55,169,110,133);
            rect(i===1?'#bd4a2d':accent,x-41,186,82,98);
            rect(paint,x-29+i*13,211,38,53);
        }
    }
    if(style===1 || style===2)for(let y=216;y<=358;y+=69){
        for(let x=14;x<494;x+=style===1?14:61){
            const h=32+(x*y%27);
            if(style===1)rect([accent,paint,'#f5cb81','#345565'][x/14%4],x,y-h,12,h);
            else{
                g.fillStyle=accent;
                g.beginPath();
                g.ellipse(x+25,y-15,28,16,0,0,Math.PI*2);
                g.fill();
                for(let n=0;n<3;n++)rect('#ffd995',x+11+n*11,y-29,4,13);
            }
        }
        rect('#553028',0,y,512,9);
    }
    for(const x of [0,164,332,502])rect(paint,x,76,10,308);
    rect(paint,0,355,512,29);
    const map=new T.CanvasTexture(c);
    map.colorSpace=T.SRGBColorSpace;
    map.anisotropy=4;
    return new T.MeshBasicMaterial({map});
}
export const displays=designs.map((design,i)=>draw(design,i));
export const sideBays=designs.map((design,i)=>draw(design,i,["FLOWERS","BOOKS","BAKERY","PRINTS"][i]));
export const pane=new T.PlaneGeometry();

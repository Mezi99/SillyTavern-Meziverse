import * as T from '../vendor/three.module.js';

// A fanlight spans the three-metre opening between masonry piers.
// Each radial frame and arch block is instanced by the district renderer.
const iron=0x263139, limestone=0xd4b996, bronze=0x9a6d44;
export function foundryKit({box,glow,solid,cylinder,cube,masonryWall}){
    const halfDisc=new T.CircleGeometry(1,32,0,Math.PI);
    const surround=new T.Shape();
    surround.moveTo(-2,0);
    surround.lineTo(-1.5,0);
    surround.absarc(0,0,1.5,Math.PI,0,true);
    surround.lineTo(2,0);
    surround.lineTo(2,2.4);
    surround.lineTo(-2,2.4);
    surround.closePath();
    const spandrel=new T.ShapeGeometry(surround,24);
    function fanlight(x,y,z){
        box(x,y-.5,z-.065,1,1,1,0xe7a080,masonryWall,spandrel);
        box(x,y-1.5,z,1.5,3,1,0x775332,glow,halfDisc);
        for(let i=0;i<21;i++){
            const angle=Math.PI*(i+.5)/21;
            const a=Math.cos(angle), b=Math.sin(angle);
            box(x+1.47*a,y+1.47*b-.07,z+.04,.14,.245,.17,iron,solid,cube,angle);
            const key=i===10;
            box(x+1.70*a,y+1.70*b-.133,z+.09,key ? .58 : .39,.258,key ? .56 : .35,
                key?limestone:[0x88432e,0x9a5139,0xa96846][i%3],solid,cube,angle);
        }
        for(let i=1;i<8;i++){
            const angle=Math.PI*i/8;
            box(x+.72*Math.cos(angle),y+.72*Math.sin(angle)-.028,z+.12,
                1.44,.056,.09,iron,solid,cube,angle);
        }
        box(x,y-.07,z+.1,3.15,.14,.2,iron);
    }

    function cornice(x,y,z,w){
        for(const [dy,h,d,color] of [[0,.22,.35,limestone],[.22,.44,.28,iron],
            [.66,.11,.58,bronze],[.77,.16,.79,iron]]){
            box(x,y+dy,z,w+.45,h,d,color);
        }
        for(let k=-w/2+.24;k<w/2;k+=.48)
            box(x+k,y+.26,z+.18,.17,.34,.23,bronze);
    }

    function lantern(x,y,z){
        box(x,y+.24,z,.12,.1,.76,iron);
        box(x,y-.32,z+.33,.25,.58,.25,0xffcb76,glow,cylinder);
        for(const dy of [-.38,.26])box(x,y+dy,z+.33,.41,.09,.41,iron,solid,cylinder);
        for(const side of [-1,1])box(x+side*.14,y-.33,z+.46,.027,.6,.03,iron);
    }

    function entrance(x,z){
        // Recessed paired doors and sidelights, bronze rails and a transom.
        box(x,.2,z+.34,4.24,4.66,.62,iron);
        for(const side of [-1,1]){
            const a=x+side*.69;
            box(a,.24,z+.68,1.34,2.77,.13,bronze);
            box(a,.52,z+.76,1.19,2.38,.07,0x453123,glow);
            box(a,.52,z+.81,.045,2.38,.04,iron);
            for(const h of [.88,2.24])box(a,h,z+.82,1.23,.05,.04,iron);
            box(x+side*.18,.97,z+.88,.045,.84,.065,0xffcf82,glow);
            box(x+side*1.72,.44,z+.69,.44,2.55,.09,0xfbaf61,glow);
            box(x+side*2.08,.22,z+.51,.22,4.54,.48,limestone);
            lantern(x+side*2.18,2.54,z+.8);
        }
        for(let k=-4;k<=4;k++)box(x+k*.43,3.12,z+.7,.365,.54,.08,0xbf7741,glow);
        box(x,3.77,z+1.54,5.48,.14,2.4,iron);
        box(x,3.91,z+2.7,5.6,.24,.14,bronze);
        for(let k=-4;k<=4;k++){
            box(x+k*.61,3.71,z+1.56,.055,.12,2.3,bronze);
            box(x+k*.61,3.73,z+2.68,.125,.075,.12,0xffcb74,glow,cylinder);
        }
        for(const side of [-1,1]){
            const a=x+side*2.55;
            for(let i=0;i<2;i++){
                const y=4.04+i*.46;
                box(a,y,z+1.49,.065,.063,2.56,iron);
            }
            box(a,4.02,z+2.7,.08,.54,.08,iron);
        }
        box(x,4.05,z+2.69,5.44,.52,.09,iron);
        for(let i=-1;i<=1;i++)box(x+i*1.8,.22,z+1.15,1.78,.09,.85,limestone);
    }

    function roof(){
        // Five raised glazed monitors, flashed and capped along the ridge.
        for(let i=-2;i<=2;i++){
            const x=i*7;
            box(x,9.42,0,6.65,.43,23,0x42515a,solid);
            for(const side of [-1,1]){
                const a=x+side*1.57,angle=-side*.43;
                box(a,10.48,0,3.47,.14,22,0x465465,solid,cube,angle);
                for(let j=-5;j<=5;j++){
                    box(a,10.58,j*2,3.18,.06,1.84,0x9c7951,glow,cube,angle);
                    box(a,10.62,j*2+.96,3.56,.1,.085,iron,solid,cube,angle);
                }
                for(let j=0;j<5;j++)box(x+side*(.33+j*.63),9.84,11,.65,1.26-j*.28,.2,iron);
            }
            box(x,11.27,0,.24,.13,22.4,bronze);
        }
    }

    function flank(x,z,side){
        const wall=x+side*18;
        for(let i=-2;i<=2;i++){
            const a=z+4*i;
            box(wall,0,a,.74,8.7,.62,0x924936);
            const face=wall+side*.36;
            box(face,2,a,.15,4,2.82,iron);
            for(let j=-1;j<=1;j++)for(let row=0;row<4;row++)
                box(face+side*.09,2.12+row*.96,a+j*.88,.06,.86,.81,
                    row===3?0x453b34:0x956442,glow);
            for(const h of [1.84,6])box(face,h,a,.5,.18,3.24,limestone);
        }
        box(wall,8.2,z,.79,.22,24,limestone);
    }

    function facade(){
        for(let i=-4;i<=4;i++){
            fanlight(i*4,5.52,12.19);
            if(i!==0)box(i*4,.43,12.22,3.42,.34,.44,limestone);
        }
        for(let i=0;i<=9;i++){
            const x=-18+i*4;
            box(x,.21,12.17,.65,.76,.7,limestone);
            box(x,5.33,12.24,.75,.22,.65,limestone);
            box(x,7.77,12.19,.8,.34,.59,limestone);
            if([1,3,6,8].includes(i))lantern(x,3.55,12.55);
        }
        for(const side of [-1,1]){
            flank(0,0,side);
            const a=side*17.65;
            box(a,.22,12.6,.14,7.9,.14,iron,solid,cylinder);
            for(let j=1;j<=7;j+=2)box(a,j,12.6,.19,.09,.19,bronze,solid,cylinder);
        }
        cornice(0,8.09,12.2,36);
        entrance(0,12);
        roof();
    }
    return {facade,cornice,lantern};
}

// A small series of screen prints for the recessed bays. The paper and the
// illuminated back wall share one texture. The physical glazing sits in front.
export function exhibition(index){
    const c=document.createElement('canvas');
    c.width=512;
    c.height=1024;
    const g=c.getContext('2d');
    const light=g.createRadialGradient(256,420,12,256,420,600);
    light.addColorStop(0,'#ffe9ba');
    light.addColorStop(.64,'#cca06e');
    light.addColorStop(1,'#563528');
    g.fillStyle=light;
    g.fillRect(0,0,512,1024);
    g.shadowColor='#36201c99';
    g.shadowOffsetY=14;
    g.shadowBlur=22;
    g.fillStyle='#372f2b';
    g.fillRect(91,339,330,466);
    g.shadowBlur=g.shadowOffsetY=0;
    g.fillStyle='#ffedcd';
    g.fillRect(100,348,312,448);
    g.beginPath();
    g.rect(124,372,264,390);
    g.clip();
    const palettes=[
        ['#e7be8a','#b13d29','#52302c','#232734'],
        ['#a4b9ad','#ffefc7','#336572','#193349'],
        ['#d49870','#ffe3aa','#924231','#352837'],
    ];
    const [sky,sun,ridge,base]=palettes[index%3];
    g.fillStyle=sky;
    g.fillRect(124,372,264,390);
    g.fillStyle=sun;
    g.beginPath();
    g.arc(175+index*21,475+index*8,82,0,Math.PI*2);
    g.fill();
    for(let i=0;i<5;i++){
        g.fillStyle=i%2?ridge:base;
        g.beginPath();
        g.moveTo(120,780);
        for(let x=120;x<=400;x+=4){
            const y=550+i*46+46*Math.sin(x/79+index+i)+8*Math.sin(x/17+i);
            g.lineTo(x,y);
        }
        g.lineTo(400,780);
        g.fill();
    }
    const map=new T.CanvasTexture(c);
    map.colorSpace=T.SRGBColorSpace;
    map.anisotropy=4;
    return new T.MeshBasicMaterial({map});
}

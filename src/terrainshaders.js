/**
 * GLSL sources for the terrain renderer.
 *
 * One vertex shader (a fullscreen triangle), a bake pass that evaluates the
 * world height / towns / road distance / region id once per texel, a light
 * pass that reads those fields for every frame, and a live-field fallback
 * (single height evaluation + screen-space derivative gradient) for devices
 * that cannot render to a float texture. The shading body is shared so the
 * light pass and the fallback cannot drift apart.
 */

export const TERRAIN_VS = `#version 300 es
in vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`;

const HEAD = `#version 300 es
precision highp float;
#define MAXR 24
#define MAXP 48
#define MAXT 20
#define MAXL 64
#define SIG 28.
out vec4 fragColor;`;

const NOISE = `
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p,float oct){float a=.5,s=0.,n=0.;for(int i=0;i<8;i++){if(float(i)>=oct)break;s+=a*vn(p);n+=a;p=p*2.03+vec2(17.1,31.7);a*=.5;}return s/n;}
float ss(float a,float b,float x){float t=clamp((x-a)/(b-a),0.,1.);return t*t*(3.-2.*t);}
`;

const ROADS = `
float segD(vec2 p,vec2 a,vec2 b){vec2 pa=p-a,ba=b-a;float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-4),0.,1.);return length(pa-ba*h);}
float roadDist(vec2 p){
  vec2 wp=p+(vec2(vn(p*.045),vn(p*.045+9.))-.5)*16.;
  float d=1e4;
  for(int i=0;i<MAXL;i++){if(i>=uNL)break;d=min(d,segD(wp,uLeg[i].xy,uLeg[i].zw));}
  return d;
}
float roadField(vec2 p,float w,float aa){return 1.-ss(w*.5,w*.5+aa,roadDist(p));}
`;

/* Inland lake tuning: one block so the look is easy to tune or revert.
   The old (v2.18.4) values were scale .017, base .235, water .13, width .07,
   depth .12 - which put a lake in most noise lows of every water-rated region.
   Now lakes are rarer, larger and mostly only in the wettest land. */
export const INLAND_LAKE = {
    scale: 0.008,          // noise frequency: lower = fewer, larger lakes
    thresholdBase: 0.16,   // minimum fbm low for a lake
    thresholdWater: 0.055, // extra threshold per region water ratio (times uWater)
    transition: 0.06,      // softness of the lake edge
    depth: 0.10,           // how deep a lake carves below the land height
};
const lakeNum = value => String(Math.round(Number(value) * 100000) / 100000);

const FIELDS = `
${ROADS}/* the same radial blob the SVG draws, as a field: positive inside */
void regionField(vec2 p,out float S,out int rid){
  float best=-1e4;int bi=0;
  for(int i=0;i<MAXR;i++){if(i>=uNR)break;
    vec4 r=uReg[i],b=uRegB[i];vec2 q=p-r.xy;q.y/=.9;
    float t=atan(q.y,q.x);
    float k=1.+b.w*(sin(2.*t+b.x)*.42+sin(3.*t+b.y)*.26+sin(5.*t+b.z)*.16+sin(7.*t+b.x+b.y)*.10+sin(11.*t+b.z-b.x)*.06);
    float d=r.z*k-length(q);
    if(d>best){best=d;bi=i;}
  }
  rid=bi;S=.5+best/(2.*SIG);
}

/* where the towns are: the mockup's field, verbatim - pin gaussians and
   city/plot discs, MAX-combined so stacking never grows the town */
float townField(vec2 p){
  float t=0.;
  for(int i=0;i<MAXP;i++){if(i>=uNP)break;vec4 q=uPin[i];if(q.z>.5){float d=length(p-q.xy);float wob=(vn(p*.05+q.xy*.013)-.5)*q.z*.45;d=max(d+wob,0.);t=max(t,exp(-d*d/(q.z*q.z))*.95);}}
  for(int i=0;i<MAXT;i++){if(i>=uNT)break;vec4 q=uTer[i];float d=length(p-q.xy);t=max(t,(1.-ss(.15*q.z,q.z,d))*q.w);}
  return t;
}
/* the places-hull: an organic patch of land at every place the story put on
   the map (each leaf and lot). The land EXPANDS to contain them - a place is
   never in the sea, and the land grows with the story (uncapped locations
   are free). A noise-wobbled edge, so no land is a perfect circle. */
float landHull(vec2 p){
  float t=0.;
  for(int i=0;i<MAXP;i++){if(i>=uNLand)break;vec4 q=uLand[i];if(q.z>.5){
    float d=length(p-q.xy);
    float wob=(vn(p*.035+q.xy*.01)-.5)*q.z*.55;
    t=max(t,1.-ss(.55,1.,(d+wob)/q.z));
  }}
  return t;
}

/* land height, 0.30 is the sea line */
float elev(vec2 p,float towns,float oct,out float landV,out int rid,out float mount){
  float S;regionField(p,S,rid);
  vec2 sp=p+uSeedV;
  float wob=(fbm(sp*.016,min(oct,3.))-.5)*.6;
  if(oct>4.5)wob+=(fbm(sp*.05+5.,4.)-.5)*.09;
  float land=max(S+wob,landHull(p));landV=land;
  vec4 P=uRegP[rid];
  float rug=clamp(P.x*uRelief,0.,1.5);
  vec2 q=sp+(vec2(fbm(sp*.012+3.,3.),fbm(sp*.012+9.,3.))-.5)*60.;
  float n=fbm(q*.011,oct);
  float rd=1.-abs(fbm(q*.013+2.,3.)*2.-1.);rd*=rd;
  float rd2=1.-abs(fbm(q*.03+4.,min(oct,5.))*2.-1.);
  float massif=ss(.38,.66,fbm(q*.0065+7.,3.)+.2*(rug-.4));
  mount=(rd*.75+rd2*.25)*massif;
  float inland=ss(.55,1.05,land),isLand=ss(.46,.54,land);
  float rel=(mount*rug*.6+(n-.5)*.22)*inland*(1.-.9*towns);
  float h=.30*ss(-.1,.5,land)+isLand*(.012+.05*inland+rel);
  float lk=fbm(sp*${lakeNum(INLAND_LAKE.scale)}+31.,3.);
  float lake=1.-ss(.0,${lakeNum(INLAND_LAKE.transition)},lk-(${lakeNum(INLAND_LAKE.thresholdBase)}+P.z*uWater*${lakeNum(INLAND_LAKE.thresholdWater)}));
  h-=lake*${lakeNum(INLAND_LAKE.depth)}*inland*(1.-towns)*(1.-mount);
  return h;
}
`;

const WATER = `
float caus(vec2 uv,float t){ /* tiling caustic, after Abyssal Garden's water */
  vec2 p=uv*6.2831853,i=p;float c=0.;
  for(int n=1;n<=4;n++){float tt=t*(1.-3.5/float(n));i=p+vec2(cos(tt-i.x)+sin(tt+i.y),sin(tt-i.y)+cos(tt+i.x));float s=sin(i.x+tt),k=cos(i.y+tt);c+=abs(s*k)/(1.25*sqrt(s*s+k*k)+1e-4);}
  c=1.17-pow(c/4.,1.4);return pow(abs(c),8.);
}
vec2 vor(vec2 p){vec2 i=floor(p),f=fract(p);float d1=9.,d2=9.,id=0.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 o=vec2(float(x),float(y)),c=i+o;vec2 r=o+.12+.76*vec2(h21(c),h21(c+17.3))-f;float d=dot(r,r);if(d<d1){d2=d1;d1=d;id=h21(c+5.1);}else if(d<d2)d2=d;}
  return vec2(sqrt(d2)-sqrt(d1),id);}
float lines(float v,float w){float g=abs(fract(v-.5)-.5)/(fwidth(v)*w+1e-5);return 1.-min(g,1.);}
`;

/* The shared shading body. Expects in scope: p, sp, px1, t, towns, h0, rid,
   g (height gradient), road. The light pass adds the world-edge fade. */
function shadeBody(withEdge) {
    return `
  float shadeK=70.*clamp(uRelief,.2,1.6);
  vec3 nrm=normalize(vec3(-g.x*shadeK,-g.y*shadeK,1.));
  vec3 lightDir=normalize(vec3(uSun.x*.8-.45,-uSun.y*.8-.45,max(uSun.z,.15)+.55));
  float sh=clamp(dot(nrm,lightDir),0.,1.);
  sh=mix(sh,.6,uCloud*.4);
  float isWater=1.-ss(.296,.304,h0);
  vec4 P=uRegP[rid];
  vec3 Lc=uRC[rid*3],Fc=uRC[rid*3+1],Hc=uRC[rid*3+2];
  /* the map's ink: the derived sage leaned lightly on this region's own land */
  vec3 ink=mix(uAcc,clamp(Lc*1.2,0.,1.),.25);
  float hh=h0-.30;
  float fm=ss(.46,.62,fbm(sp*.028+11.,uOct)+(P.y*uForest-.5)*.55)*(1.-ss(.14,.26,hh))*(1.-ss(.1,.4,towns));
  float tw=ss(.32,.46,towns)*uTowns;
  float zf=ss(.55,1.5,uZ);
  float snowDetail=uBakeTexel>0.?ss(.85,2.0,uBakeTexel/max(px1,1e-4)):0.;

  /* the ink look: dark land, accent contour lines, a lit shore */
  vec3 land=mix(vec3(.07,.13,.125),vec3(.15,.25,.225),ss(0.,.3,hh));
  land=mix(land,Lc*.32+vec3(.03),.22);
  land=mix(land,Fc*.30+vec3(.02),fm*.45);
  land*=.72+.6*sh;
  land*=.95+.1*vn(sp*.1)+.05*(vn(sp*.45)-.5)*zf;
  float lv=hh*10.;
  float cl=lines(lv,1.0)*(1.-isWater)*ss(.01,.03,hh)*zf;
  float idx=lines(lv/4.,1.2)*(1.-isWater)*ss(.01,.03,hh);
  land+=ink*(cl*.09+idx*.15)*(1.-.6*uMist);
  vec2 vv=tw>.01?vor(sp/15.):vec2(1.,.5);float blk=vv.y;float street=1.-ss(.0,.11,vv.x);
  vec3 tc=uTownC*(.36+.1*mix(.5,blk,zf))*(1.-.3*street*zf);
  land=mix(land,tc,tw*.8);
  land=mix(land,ink*.9,road*.55);
  vec3 wat=mix(uSea*.9,uShallow*.6,ss(.10,.30,h0));
  wat+=ink*caus(sp*.012,t*.5+3.)*.06*ss(.12,.30,h0)*(1.-.6*uNight);

  /* weather on the land: material groups, each multiplied by its own strength
     (all zero = the plain look above); light moves, nothing is tinted */
  float drift=uWind*(vn(sp*vec2(.03,.12)+vec2(t*.4,0.))-.5)*.35;
  land=mix(land,vec3(dot(land,vec3(.33)))*vec3(1.4,1.12,.8)+vec3(.10,.06,.0),uDry*.7);
  wat=mix(wat,wat*.7+vec3(.12,.09,.04),uDry*.5);
  float snowGrain=(vn(sp*.12+9.)-.5)+.55*(vn(sp*.29+4.)-.5);
  vec3 snowCol=vec3(.80,.86,.92)*(.58+.5*sh)*(1.+snowGrain*snowDetail*.32);
  land=mix(land,snowCol,clamp(uSnow*(1.-.55*road)*(1.-.6*tw)+drift*uSnow,0.,1.));
  wat=mix(wat,vec3(.62,.74,.82)*(.7+.3*sh),uSnow*.85);
  float crack=1.-ss(.0,.06,vor(sp/40.).x);
  wat=mix(wat,vec3(.70,.82,.90)*(.65+.35*sh)-crack*.12,uIce*(1.-.3*ss(.24,.30,h0)));
  land=mix(land,vec3(.74,.82,.90)*(.6+.5*sh),uIce*.35*(1.-.6*road));
  land*=1.-.3*uWet;wat*=1.-.2*uWet;
  wat+=uWind*ink*.03*vn(sp*vec2(.18,.04)+vec2(t*1.2,0.));
  vec3 col=mix(wat,land,1.-isWater);
  float glow=exp(-abs(h0-.30)*60.);
  col+=ink*glow*.14;
  float cs=1.-min(abs(h0-.30)/(fwidth(h0)*1.1+1e-5),1.);
  col=mix(col,ink*.9,cs*.5);
  /* wet glints/rings, cloud shadows (moving light), mist patches */
  col+=uWet*pow(sh,5.)*.07*(1.-isWater);
  col+=uWet*isWater*(1.-ss(0.,.55,length(fract(sp/9.+vn(sp*.2+t*.5))-.5)))*.05;
  float cs2=ss(.52,.72,fbm(sp*.004+vec2(t*(.9+uWind),t*.3)+3.,3.));
  col*=1.-uCloud*.24*cs2;
  float mist=fbm(sp*.006+vec2(t*.15,0.),4.);
  col=mix(col,vec3(.62,.68,.70),uMist*(.18+.22*mist)*(1.-.4*road));

  /* the sky: the story's hour over the land */
  col*=uTint;

  /* fog of war: clouds over everything the story has not earned */
  float fogA=0.;vec3 fogC=vec3(0.);
  if(uFog>.5){
    float cn=fbm(sp*.014+vec2(t*.6,t*.25),4.);
    /* the mockup's fog, verbatim: every pin breathes its own hole in the
       cloud (200 now / 160 stopped / 112 passed), and the drift bends the
       rim before the edge is cut - so the edges swirl like cloud edges */
    float rev=0.;
    for(int i=0;i<MAXP;i++){if(i>=uNP)break;vec4 q=uPin[i];float d=length(p-q.xy)+(cn-.5)*70.;rev=max(rev,1.-ss(.52*q.w,q.w,d));}
    float cloud=.8+.4*fbm(sp*.02+vec2(-t*.8,t*.3)+7.,5.);
    fogC=vec3(.05,.075,.082)*cloud;
    fogA=(1.-rev)*.88;
  }
  col=mix(col,fogC,fogA);
  if(uMode>.5){
    /* horizon haze: the sky's own horizon colour through the distance air */
    float dh=max(px.y*uCss-uHy,0.);
    col=mix(col,uHaze,clamp(exp(-dh/uHzL),0.,1.)*uHzA);
  }
${withEdge ? `  if(uEdgeFade>.5){
    vec2 e=abs(p-(uBox.xy+.5*uBox.zw))/(.5*uBox.zw);
    float f=ss(.85,1.15,max(e.x,e.y));
    col=mix(col,uEdgeColor,f);
  }
` : ''}  col+=(h21(gl_FragCoord.xy)-.5)/255.;
  fragColor=vec4(col,1.);
`;
}

export const TERRAIN_BAKE_FS = `${HEAD}
uniform vec2 uSeedV;
uniform vec4 uReg[MAXR],uRegB[MAXR],uRegP[MAXR];
uniform vec4 uPin[MAXP],uTer[MAXT],uLand[MAXP],uLeg[MAXL];
uniform int uNR,uNP,uNT,uNLand,uNL;
uniform float uRelief,uWater;
uniform vec4 uBox;
uniform float uN;
${NOISE}
${FIELDS}
void main(){
  vec2 p=uBox.xy+gl_FragCoord.xy/uN*uBox.zw;
  float towns=townField(p);
  float landV,mountV;int rid;
  float h0=elev(p,towns,6.0,landV,rid,mountV);
  fragColor=vec4(h0,towns,min(roadDist(p),32.),float(rid));
}`;

export const TERRAIN_LIGHT_FS = `${HEAD}
uniform vec2 uRes,uCenter,uSeedV;
uniform float uZ,uScale,uTime,uOct,uFog,uNight;
uniform vec3 uAcc,uSea,uShallow,uTownC,uTint,uSun;
uniform int uNR,uNP,uNL;
uniform vec4 uRegP[MAXR],uPin[MAXP],uLeg[MAXL];
uniform vec3 uRC[MAXR*3];
uniform float uRelief,uForest,uTowns;
uniform sampler2D uBake;
uniform vec4 uBox;
uniform float uN;
uniform float uBakeTexel;
uniform vec3 uEdgeColor;
uniform float uEdgeFade;
uniform mat2 uM;
uniform float uMode,uCss,uHy,uHzL,uHzA;
uniform vec3 uHaze;
uniform float uWet,uSnow,uDry,uIce,uMist,uCloud,uWind;
${NOISE}
${WATER}
${ROADS}
vec4 bakeAt(vec2 p){vec2 t=(p-uBox.xy)/uBox.zw*uN-.5;vec2 i=floor(t),f=t-i;int n=int(uN);
  ivec2 a=clamp(ivec2(i),ivec2(0),ivec2(n-1)),b=clamp(ivec2(i)+ivec2(1),ivec2(0),ivec2(n-1));
  vec4 v00=texelFetch(uBake,ivec2(a.x,a.y),0),v10=texelFetch(uBake,ivec2(b.x,a.y),0),v01=texelFetch(uBake,ivec2(a.x,b.y),0),v11=texelFetch(uBake,ivec2(b.x,b.y),0);
  return mix(mix(v00,v10,f.x),mix(v01,v11,f.x),f.y);}
int ridAt(vec2 p){vec2 t=(p-uBox.xy)/uBox.zw*uN;int n=int(uN);ivec2 a=clamp(ivec2(floor(t)),ivec2(0),ivec2(n-1));return int(texelFetch(uBake,a,0).a+.5);}
float liveField(vec2 q){return (fbm(q*.065+23.,2.)-.5)*1.1+(vn(q*.19+11.)-.5)*.9;}
void main(){
  vec2 px=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);
  if(uMode>.5 && px.y*uCss < uHy){fragColor=vec4(0.);return;}
  vec2 p=uMode>.5?uCenter+uM*((px-.5*uRes)*uCss):uCenter+(px-.5*uRes)/uScale;
  vec2 sp=p+uSeedV;
  float px1=uMode>.5?max(length(dFdx(p)),length(dFdy(p))):1./uScale;
  float t=uTime;
  vec4 B=bakeAt(p);
  float towns=B.g,h0=B.r;int rid=clamp(ridAt(p),0,max(uNR-1,0));
  float eps=max(2.*px1,uBox.z/uN);
  float hx=bakeAt(p+vec2(eps,0.)).r,hy=bakeAt(p+vec2(0.,eps)).r;
  vec2 g=vec2(hx-h0,hy-h0)/eps;
  /* live high-frequency height detail fades in once screen pixels fall below
     the bake texel size: restores crisp shoreline/contour/snow micro-shading */
  float liveMix=ss(.85,2.0,uBakeTexel/max(px1,1e-4));
  if (liveMix>0.001) {
    vec4 regP=uRegP[rid];
    float dAmp=0.020*liveMix*clamp(regP.x*uRelief,.35,1.5);
    float dh0=liveField(sp);
    float dhx=liveField(sp+vec2(px1,0.));
    float dhy=liveField(sp+vec2(0.,px1));
    h0+=dh0*dAmp;
    g+=vec2(dhx-dh0,dhy-dh0)*dAmp/max(px1,0.05);
  }
  float roadW=max(1.5*clamp(uTowns,.3,1.4),px1*1.4);
  float roadAA=max(px1*.9,roadW*.32);
  /* the baked distance field cannot resolve roads thinner than a few texels
     (at close zoom a road is ~2 world units wide while a texel can be 6+):
     fall back to the exact live distance there, keep the baked field at the
     far overview where it is crisp enough */
  float roadTexel=max(uBox.z,uBox.w)/uN;
  float roadD=B.b;
  if (roadW < roadTexel*3.0) roadD=min(roadDist(p),32.);
  float road=(1.-ss(roadW*.5,roadW*.5+roadAA,roadD))*step(.01,uTowns);
${shadeBody(true)}}`;

export const TERRAIN_LIVE_FS = `${HEAD}
uniform vec2 uRes,uCenter,uSeedV;
uniform float uZ,uScale,uTime,uOct,uFog,uNight;
uniform vec3 uAcc,uSea,uShallow,uTownC,uTint,uSun;
uniform int uNR,uNP,uNT,uNLand,uNL;
uniform vec4 uReg[MAXR],uRegB[MAXR],uRegP[MAXR];
uniform vec4 uPin[MAXP],uTer[MAXT],uLand[MAXP],uLeg[MAXL];
uniform vec3 uRC[MAXR*3];
uniform float uRelief,uWater,uForest,uTowns;
uniform mat2 uM;
uniform float uMode,uCss,uHy,uHzL,uHzA;
uniform vec3 uHaze;
uniform float uWet,uSnow,uDry,uIce,uMist,uCloud,uWind;
uniform float uBakeTexel;
${NOISE}
${FIELDS}
${WATER}
void main(){
  vec2 px=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);
  if(uMode>.5 && px.y*uCss < uHy){fragColor=vec4(0.);return;}
  vec2 p=uMode>.5?uCenter+uM*((px-.5*uRes)*uCss):uCenter+(px-.5*uRes)/uScale;
  vec2 sp=p+uSeedV;
  float px1=uMode>.5?max(length(dFdx(p)),length(dFdy(p))):1./uScale;
  float t=uTime;
  float towns=townField(p);
  float landV,mountV;int rid;
  float h0=elev(p,towns,uOct,landV,rid,mountV);
  mat2 Jm=mat2(dFdx(p),dFdy(p));
  vec2 g=inverse(transpose(Jm))*vec2(dFdx(h0),dFdy(h0));
  float roadW=max(1.5*clamp(uTowns,.3,1.4),px1*1.4);
  float roadAA=max(px1*.9,roadW*.32);
  float road=roadField(p,roadW,roadAA)*step(.01,uTowns);
${shadeBody(false)}}`;

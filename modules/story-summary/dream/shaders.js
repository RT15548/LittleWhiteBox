// Shared projection for the observer, memories and drifting light.
const GLSL_COMMON=`
uniform vec3 uEye,uRight,uUp,uFront;uniform vec2 uRes;uniform float uL;
vec3 toScreen(vec3 p){vec3 d=p-uEye;float k=dot(d,uFront);return vec3(uRes.x*.5+uL*dot(d,uRight)/k,uRes.y*.5-uL*dot(d,uUp)/k,k);}
vec4 clipAt(vec2 s){return vec4(s.x/uRes.x*2.-1.,1.-s.y/uRes.y*2.,0.,1.);}
float h2(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
float h3(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float vn(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+vec3(1.7,9.2,3.1);a*=.5;}return s;}
const vec2 QUAD[4]=vec2[4](vec2(-1,-1),vec2(1,-1),vec2(-1,1),vec2(1,1));
`;
const FULL_VS=`void main(){const vec2 P[3]=vec2[3](vec2(-1,-1),vec2(3,-1),vec2(-1,3));gl_Position=vec4(P[gl_VertexID],0,1);}`;
// The distant veil follows the viewing direction, independent of the eye position.
const SKY_FS=`
uniform float uTime;uniform vec2 uSkyRes;out vec4 o;
void main(){vec2 f=gl_FragCoord.xy/uSkyRes;
 f=vec2(f.x,1.-f.y)*uRes;
 vec3 d=normalize(uFront*uL+uRight*(f.x-uRes.x*.5)-uUp*(f.y-uRes.y*.5));
 float drift=uTime*.0015;
 float swell=fbm(d*2.6+vec3(1.7,drift,4.8))-.46;
 float fold=fbm(d*7.+vec3(swell*2.,3.2,drift))-.45;
 float arc=dot(d,vec3(-.40,.88,-.09))+swell*.33+fold*.10;
 float veil=exp(-arc*arc*12.)*(.24+.76*smoothstep(-.22,.26,fold+swell*.55));
 vec3 tint=mix(vec3(.065,.065,.102),vec3(.062,.10,.122),smoothstep(-.25,.26,d.x+swell));
 vec3 c=vec3(.008,.014,.027)+vec3(.022,.032,.052)*smoothstep(-.18,.28,swell+fold*.5);
 o=vec4(c+tint*veil,1.);}`;
const BG_FS=`
uniform sampler2D uSky;uniform float uTime,uDim;uniform vec4 uPool;uniform float uPoolOn;out vec4 o;
void main(){vec2 f=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);
 vec3 c=texture(uSky,gl_FragCoord.xy/uRes).rgb*(1.-uDim*.76);
 vec2 q=(f-uPool.xy)/max(uPool.zw,vec2(.001));float r2=dot(q,q);
 c+=uPoolOn*(vec3(.05,.07,.09)*exp(-r2*.05)+vec3(.13,.16,.18)*exp(-r2*1.6)+vec3(.26,.28,.28)*exp(-r2*16.));
 c+=(h2(f+fract(uTime)*97.)-.5)/180.;
 o=vec4(c,1);}`;
// World-space points occupy a deep volume. Only nearby motes drift and defocus.
const DUST_VS=`
uniform float uTime,uDim,uFocus;
out vec3 vLight;
out float vBlur;
void main(){
 float id=float(gl_VertexID)+1.;
 vec3 seed=vec3(h3(vec3(id,3.,7.)),h3(vec3(1.,id,5.)),h3(vec3(4.,7.,id)));
 float az=seed.x*6.283185;
 float y=seed.y*2.-1.,xz=sqrt(max(0.,1.-y*y));
 vec3 dir=vec3(cos(az)*xz,y,sin(az)*xz);
 float radius=gl_VertexID%10==0 ? 4.+seed.z*35. : 120.+seed.z*220.;
 vec3 point=dir*radius;
 if(radius<40.)point+=.36*sin(seed*31.+uTime*vec3(.08,.12,.05));
 vec3 s=toScreen(point);
 if(s.z<1.){gl_Position=vec4(2,2,2,1);gl_PointSize=1.;return;}
 float intensity=h3(seed*93.);
 float blur=radius<40. ? min(16.,.065*uL*abs(1./s.z-1./uFocus)) : 0.;
 vBlur=blur/(1.+blur);
 gl_PointSize=clamp((1.+intensity*2.)*sqrt(uRes.y/720.)+blur*2.,1.,34.);
 gl_Position=clipAt(s.xy);
 vec3 tint=mix(vec3(.50,.73,1.),vec3(.92,.85,.76),seed.z);
 vLight=tint*(.12+.47*pow(intensity,6.))*smoothstep(1.,4.,s.z)*(1.-uDim*.90);
}`;
const DUST_FS=`
in vec3 vLight;in float vBlur;out vec4 o;
void main(){
 vec2 p=gl_PointCoord*2.-1.;
 float r=dot(p,p);
 float light=mix(exp(-4.5*r),.10*(1.-smoothstep(.12,1.,r)),vBlur);
 o=vec4(vLight*light,1.);
}`;
// A soap film rendered analytically: thin-film interference for the colour,
// Fresnel for where it is visible, and the floor light for which side catches.
const BUB_VS=`
layout(location=0) in vec4 aPos;layout(location=1) in vec4 aMeta;
uniform float uAperture,uFocus;
out vec2 vUV;out float vR,vCoc,vK;out vec3 vC;flat out vec4 vMeta;
void main(){vec3 s=toScreen(aPos.xyz);vC=aPos.xyz;vMeta=aMeta;
 if(s.z<.35){gl_Position=vec4(2,2,2,1);return;}
 float R=uL*aPos.w/s.z;float coc=min(uAperture*uL*abs(s.z-uFocus)/(s.z*uFocus),max(1.,R*.26));
 float S=1.18+coc/R*1.6;vec2 c=QUAD[gl_VertexID];vUV=c*S;vR=R;vCoc=coc;vK=s.z;
 gl_Position=clipAt(s.xy+c*S*R);}`;
const BUB_FS=`
uniform vec3 uLight;uniform float uTime,uDim;uniform sampler2D uAtlas;uniform vec2 uCells;
in vec2 vUV;in float vR,vCoc,vK;in vec3 vC;flat in vec4 vMeta;out vec4 o;
void main(){
 float r=length(vUV),w=(1.+vCoc)/vR;
 if(vMeta.z<0.){
  float glow=exp(-5.*r*r)*vMeta.w;
  o=vec4(vec3(.46,.68,.89)*glow,glow*.55);return;}
 float body=1.-smoothstep(1.-w,1.+w,r);
 float rc=min(r,.999);vec2 nxy=r>0.?vUV/r*rc:vec2(0);float nz=sqrt(1.-rc*rc);
 vec3 N=normalize(uRight*nxy.x-uUp*nxy.y-uFront*nz),V=-uFront,Rf=reflect(-V,N);
 vec3 toL=uLight-vC;float dl=length(toL);vec3 Ld=toL/dl;float Li=1.7/(1.+dl*dl/60.);
 float sd=abs(vMeta.x);
 vec3 fp=N*1.6+vec3(sd*31.,sd*17.,sd*7.);
 float sw=fbm(fp+vec3(0.,uTime*.06,uTime*.035));
 float h=240.+400.*fbm(fp*1.7+sw*2.+vec3(uTime*.025))+260.*(.5-.5*N.y);
 float ct=sqrt(1.-(1.-nz*nz)/1.77);
 vec3 film=.5-.5*cos(6.2832*2.66*h*ct/vec3(640.,535.,450.));
 vec3 col=mix(vec3(dot(film,vec3(.333))),film,.6)*vec3(.80,.97,1.10)+.03;
 float rim=pow(1.-nz,2.4);
 float face=smoothstep(-.35,.8,dot(N,Ld));
 float blur=clamp(vCoc/vR*4.,0.,1.);
 float spec=pow(max(dot(Rf,Ld),0.),mix(240.,20.,blur))*mix(1.,.25,blur);
 float wide=pow(max(dot(Rf,Ld),0.),4.);
 float ink=vMeta.y*(1.-smoothstep(.33,.57,abs(vUV.y)));
 spec*=1.-.96*ink;
 wide*=1.-.64*ink;
 float sky=.04+.05*smoothstep(-.2,.9,Rf.y);
 vec3 c=col*(rim*(.10+face*Li*1.05+sky*1.4)+wide*Li*.16+.008)+vec3(.94,.97,.96)*spec*Li*1.5;
 c*=body;
 float lip=exp(-pow((r-.995)/(w*.7+.01),2.))*(.05+.55*face*Li);
 c+=mix(col,vec3(.75),.4)*lip*.55;
 if(vMeta.x<0.)c+=vec3(.44,.68,.78)*lip*2.5;
 if(vMeta.z>=0.&&vMeta.y>.002){
  float bend=1.+.15*vUV.x*vUV.x;vec2 p=vec2(vUV.x*bend,(vUV.y+.02)*bend);
  vec2 size=vec2(textureSize(uAtlas,0))/uCells;
  vec2 cu=p/vec2(1.76,1.76*size.y/size.x)+.5;
  if(cu.x>0.&&cu.x<1.&&cu.y>0.&&cu.y<1.){
   vec2 cell=vec2(mod(vMeta.z,uCells.x),floor(vMeta.z/uCells.x));
   float a=texture(uAtlas,(cell+cu)/uCells,-.55).a;
   c+=mix(vec3(.86,.88,.85),col,.25)*min(1.,a*1.2)*vMeta.y*1.25*body*(1.-blur*.7);}}
 float farField=smoothstep(14.,52.,vK);
 c+=vec3(.16,.29,.39)*farField*(rim*body+.08*body);
 float atm=mix(max(.80,exp(-vK/94.)),1.,uDim)*smoothstep(.9,2.4,vK);
 float shade=body*(.12+.43*vMeta.y)*min(1.,vMeta.w)*atm;
 o=vec4(c*atm*vMeta.w,shade);}`;
const PERSON_VS=`
uniform vec3 uFoot;uniform float uPH;out vec2 vT;
void main(){vec3 a=toScreen(uFoot),b=toScreen(uFoot+vec3(0,uPH,0));
 if(a.z<.4||b.z<.4){gl_Position=vec4(2,2,2,1);return;}
 vec2 c=QUAD[gl_VertexID]*.5+.5;float h=a.y-b.y;vT=vec2(c.x,1.-c.y);
 gl_Position=clipAt(vec2(a.x+(c.x-.5)*h*.5,a.y-c.y*h));}`;
const PERSON_FS=`uniform sampler2D uTex;uniform float uA;in vec2 vT;out vec4 o;
void main(){vec4 t=texture(uTex,vT);o=vec4(t.rgb,t.a*uA);}`;
const LENS_FS=`uniform float uTime;out vec4 o;
void main(){vec2 f=gl_FragCoord.xy,u=f/uRes-.5;u.x*=uRes.x/uRes.y;
 float v=1.-.38*smoothstep(.32,1.12,length(u*vec2(.86,1.12)));
 o=vec4(vec3(v*(1.+(h2(f+fract(uTime*7.)*311.)-.5)*.08)),1.);}`;

export { GLSL_COMMON, FULL_VS, SKY_FS, BG_FS, DUST_VS, DUST_FS, BUB_VS, BUB_FS, PERSON_VS, PERSON_FS, LENS_FS };

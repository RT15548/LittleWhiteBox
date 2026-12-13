import{t as je}from"./inscription-JcFN7ql4.js";var Ze=`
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
`,De="void main(){const vec2 P[3]=vec2[3](vec2(-1,-1),vec2(3,-1),vec2(-1,3));gl_Position=vec4(P[gl_VertexID],0,1);}",Je=`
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
 o=vec4(c+tint*veil,1.);}`,et=`
uniform sampler2D uSky;uniform float uTime,uDim;uniform vec4 uPool;uniform float uPoolOn;out vec4 o;
void main(){vec2 f=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);
 vec3 c=texture(uSky,gl_FragCoord.xy/uRes).rgb*(1.-uDim*.76);
 vec2 q=(f-uPool.xy)/max(uPool.zw,vec2(.001));float r2=dot(q,q);
 c+=uPoolOn*(vec3(.05,.07,.09)*exp(-r2*.05)+vec3(.13,.16,.18)*exp(-r2*1.6)+vec3(.26,.28,.28)*exp(-r2*16.));
 c+=(h2(f+fract(uTime)*97.)-.5)/180.;
 o=vec4(c,1);}`,tt=`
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
}`,ot=`
in vec3 vLight;in float vBlur;out vec4 o;
void main(){
 vec2 p=gl_PointCoord*2.-1.;
 float r=dot(p,p);
 float light=mix(exp(-4.5*r),.10*(1.-smoothstep(.12,1.,r)),vBlur);
 o=vec4(vLight*light,1.);
}`,rt=`
layout(location=0) in vec4 aPos;layout(location=1) in vec4 aMeta;
uniform float uAperture,uFocus;
out vec2 vUV;out float vR,vCoc,vK;out vec3 vC;flat out vec4 vMeta;
void main(){vec3 s=toScreen(aPos.xyz);vC=aPos.xyz;vMeta=aMeta;
 if(s.z<.35){gl_Position=vec4(2,2,2,1);return;}
 float R=uL*aPos.w/s.z;float coc=min(uAperture*uL*abs(s.z-uFocus)/(s.z*uFocus),max(1.,R*.26));
 float S=1.18+coc/R*1.6;vec2 c=QUAD[gl_VertexID];vUV=c*S;vR=R;vCoc=coc;vK=s.z;
 gl_Position=clipAt(s.xy+c*S*R);}`,nt=`
uniform vec3 uLight;uniform float uTime,uDim;uniform sampler2D uAtlas;uniform vec2 uCells;
in vec2 vUV;in float vR,vCoc,vK;in vec3 vC;flat in vec4 vMeta;out vec4 o;
void main(){
 float r=length(vUV),w=(1.+vCoc)/vR;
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
 float atm=mix(exp(-vK/94.),1.,uDim)*smoothstep(.9,2.4,vK);
 float shade=body*(.12+.43*vMeta.y)*min(1.,vMeta.w)*atm;
 o=vec4(c*atm*vMeta.w,shade);}`,it=`
uniform vec3 uFoot;uniform float uPH;out vec2 vT;
void main(){vec3 a=toScreen(uFoot),b=toScreen(uFoot+vec3(0,uPH,0));
 if(a.z<.4||b.z<.4){gl_Position=vec4(2,2,2,1);return;}
 vec2 c=QUAD[gl_VertexID]*.5+.5;float h=a.y-b.y;vT=vec2(c.x,1.-c.y);
 gl_Position=clipAt(vec2(a.x+(c.x-.5)*h*.5,a.y-c.y*h));}`,at=`uniform sampler2D uTex;uniform float uA;in vec2 vT;out vec4 o;
void main(){vec4 t=texture(uTex,vT);o=vec4(t.rgb,t.a*uA);}`,ct=`uniform float uTime;out vec4 o;
void main(){vec2 f=gl_FragCoord.xy,u=f/uRes-.5;u.x*=uRes.x/uRes.y;
 float v=1.-.38*smoothstep(.32,1.12,length(u*vec2(.86,1.12)));
 o=vec4(vec3(v*(1.+(h2(f+fract(uTime*7.)*311.)-.5)*.08)),1.);}`,me=288,Le=120,be=4,Ve=4,Fe=30,ve=48,st=me*.89,He=1.76/me,we=n=>Math.min(ve,Math.floor(ve*st/n));var ht=11/(ve*He),pt=be*Ve;var lt=[0,.12,0];function ut(n){const e=n.getContext("webgl2",{alpha:!1,antialias:!1,depth:!1,powerPreference:"low-power"});if(!e)return null;const u=[];function d(p,w){if(!p)throw new Error("Dream GPU allocation failed");return u.push(()=>w.call(e,p)),p}function N(){for(const p of u.reverse())p();u.length=0,e.getExtension("WEBGL_lose_context")?.loseContext()}function F(p,w){const L=d(e.createProgram(),e.deleteProgram);for(const[U,P]of[[e.VERTEX_SHADER,p],[e.FRAGMENT_SHADER,w]]){const x=e.createShader(U);try{if(e.shaderSource(x,`#version 300 es
precision highp float;
`+Ze+P),e.compileShader(x),!e.getShaderParameter(x,e.COMPILE_STATUS))throw new Error(e.getShaderInfoLog(x));e.attachShader(L,x)}finally{e.deleteShader(x)}}if(e.linkProgram(L),!e.getProgramParameter(L,e.LINK_STATUS))throw new Error(e.getProgramInfoLog(L));const B={};for(let U=0;U<e.getProgramParameter(L,e.ACTIVE_UNIFORMS);U++){const{name:P}=e.getActiveUniform(L,U);B[P]=e.getUniformLocation(L,P)}return{p:L,u:B}}function k(p){e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,p)}function S(){const p=d(e.createTexture(),e.deleteTexture);return k(p),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),p}try{let te=function(f){const v=C.measureText(f).width;if(we(v)>=40)return{lines:[f],font:we(v)};if(we(v/2)<Fe)return null;const b=Array.from(f);let D={lines:[f],width:v,score:v};for(let _=1;_<b.length;_++){const K=b[_-1],$=b[_];if(/^[“「『（(]$/u.test(K)||/^[，。！？、；：）”」』,.!?;:)]$/u.test($)||/[\p{L}\p{N}]/u.test(K)&&/[\p{L}\p{N}]/u.test($)&&!/[\p{Script=Han}]/u.test(K+$))continue;const ue=[b.slice(0,_).join("").trim(),b.slice(_).join("").trim()],g=Math.max(...ue.map(q=>C.measureText(q).width)),G=/[，。！？；：、,.!?:;]/u.test(K)?g-ve*1.2:g;we(g)>=Fe&&G<D.score&&(D={width:g,lines:ue,score:G})}const I=we(D.width);return I>=Fe?{lines:D.lines,font:I}:null},Y=function(f,v,b){const D=b*He;if(!v||D*ve<=11)return 0;if(ge[f]===v)return Re[f]*D;ge[f]=v,C.clearRect(0,0,me,Le);const{lines:I,font:_}=te(v);return Re[f]=_,ae(_),I.forEach((K,$)=>C.fillText(K,me/2,Le/2+($-(I.length-1)/2)*(_+5))),ae(ve),k(H),e.texSubImage2D(e.TEXTURE_2D,0,f%be*me,Math.floor(f/be)*Le,e.RGBA,e.UNSIGNED_BYTE,z),y=!0,_*D},se=function({basis:f,length:v,scale:b,time:D,feet:I,visible:_,focus:K,dim:$,presence:ue}){y&&(k(H),e.generateMipmap(e.TEXTURE_2D),y=!1);const g=n.width,G=n.height;function q({p:i,u:a}){return e.useProgram(i),e.uniform3fv(a.uEye,f.eye),e.uniform3fv(a.uRight,f.right),e.uniform3fv(a.uUp,f.up),e.uniform3fv(a.uFront,f.front),e.uniform2f(a.uRes,g,G),e.uniform1f(a.uL,v*b),e.uniform1f(a.uTime,D),e.uniform1f(a.uDim,$),e.uniform1f(a.uFocus,K),a}e.bindVertexArray(O),e.disable(e.BLEND);const Me=Math.min(1,Math.sqrt(32e4/(g*G))),le=Math.max(1,Math.round(g*Me)),j=Math.max(1,Math.round(G*Me));k(w);const pe=[g,G,v*b,...f.front,...f.right];(!P||D-x>=.25||pe.some((i,a)=>P[a]!==i))&&(e.bindFramebuffer(e.FRAMEBUFFER,L),(le!==B||j!==U)&&(B=le,U=j,e.texImage2D(e.TEXTURE_2D,0,e.RGBA,le,j,0,e.RGBA,e.UNSIGNED_BYTE,null),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,w,0)),e.viewport(0,0,le,j),e.uniform2f(q(p).uSkyRes,le,j),e.drawArrays(e.TRIANGLES,0,3),e.bindFramebuffer(e.FRAMEBUFFER,null),P=pe,x=D),e.viewport(0,0,g,G);let t=q(m);if(e.uniform1i(t.uSky,0),I){const i=v*b/I.z;e.uniform4f(t.uPool,I.x*b,I.y*b,i*1.65,i*.38)}e.uniform1f(t.uPoolOn,I?ue:0),e.drawArrays(e.TRIANGLES,0,3),e.enable(e.BLEND),e.blendFunc(e.ONE,e.ONE),q(A),e.drawArrays(e.POINTS,0,5120);const o=I?_.findIndex(i=>i.screen.z<I.z):-1;for(let i=0;i<_.length;i++){const{point:a,row:E,worldRadius:r,alpha:s,cell:l,light:R}=_[i];ie.set([a[0],a[1],a[2],r,E.marked?-E.seed:E.seed,s,l,R],i*8)}function c(i,a){i!==a&&(e.blendFunc(e.ONE,e.ONE_MINUS_SRC_ALPHA),t=q(M),e.uniform1f(t.uAperture,.085+$*.18),e.uniform3fv(t.uLight,lt),e.uniform1i(t.uAtlas,0),e.uniform2f(t.uCells,be,Ve),k(H),e.bindVertexArray(V),e.bindBuffer(e.ARRAY_BUFFER,ne),e.bufferData(e.ARRAY_BUFFER,ie.subarray(i*8,a*8),e.DYNAMIC_DRAW),e.drawArraysInstanced(e.TRIANGLE_STRIP,0,4,a-i))}c(0,o<0?_.length:o),e.bindVertexArray(O),I&&(e.blendFunc(e.SRC_ALPHA,e.ONE_MINUS_SRC_ALPHA),t=q(he),e.uniform3f(t.uFoot,0,0,0),e.uniform1f(t.uPH,1.22),e.uniform1f(t.uA,ue),e.uniform1i(t.uTex,0),k(Se),e.drawArrays(e.TRIANGLE_STRIP,0,4)),o>=0&&c(o,_.length),e.bindVertexArray(O),e.blendFunc(e.DST_COLOR,e.ZERO),q(re),e.drawArrays(e.TRIANGLES,0,3)};const p=F(De,Je),w=S(),L=d(e.createFramebuffer(),e.deleteFramebuffer);let B=0,U=0,P,x=0;const m=F(De,et),M=F(rt,nt),A=F(tt,ot),he=F(it,at),re=F(De,ct),O=d(e.createVertexArray(),e.deleteVertexArray),V=d(e.createVertexArray(),e.deleteVertexArray),ne=d(e.createBuffer(),e.deleteBuffer),ie=new Float32Array(1280);e.bindVertexArray(V),e.bindBuffer(e.ARRAY_BUFFER,ne);for(const f of[0,1])e.enableVertexAttribArray(f),e.vertexAttribPointer(f,4,e.FLOAT,!1,32,f*16),e.vertexAttribDivisor(f,1);const H=S();e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAX_LEVEL,3);let y=!0;e.texImage2D(e.TEXTURE_2D,0,e.RGBA,me*be,Le*Ve,0,e.RGBA,e.UNSIGNED_BYTE,null);const z=document.createElement("canvas");z.width=me,z.height=Le;const C=z.getContext("2d"),X=getComputedStyle(n).getPropertyValue("--dream-serifs"),ae=f=>{C.font=`400 ${f}px ${X}`};ae(ve),C.fillStyle="#fff",C.textAlign="center",C.textBaseline="middle";const ge=Array(16).fill(""),Re=new Float32Array(16),ce=je(f=>!!te(f)),Se=S();return e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texImage2D(e.TEXTURE_2D,0,e.RGBA,e.RGBA,e.UNSIGNED_BYTE,ft()),e.generateMipmap(e.TEXTURE_2D),{draw:se,write:Y,lettering:ce,dispose:N}}catch(p){throw N(),p}}function ft(){const n=document.createElement("canvas");n.width=160,n.height=320;const e=n.getContext("2d");e.save(),e.scale(1,2);const u=e.createRadialGradient(80,78,8,80,78,79);u.addColorStop(0,"#96c5de58"),u.addColorStop(.55,"#8daaca24"),u.addColorStop(1,"#8393af00"),e.fillStyle=u,e.fillRect(0,0,160,160),e.restore();const d=e.createLinearGradient(0,0,0,320);d.addColorStop(0,"#9baac4"),d.addColorStop(.32,"#475667"),d.addColorStop(.68,"#62747c"),d.addColorStop(1,"#ccdfdb"),e.lineJoin="round",e.lineCap="round",e.strokeStyle=d,e.lineWidth=2.6,e.fillStyle="#030508";function N(F){const k=new Path2D(F);e.fill(k),e.stroke(k)}return N(`M55 183 L104 183 Q101 243 100 297 L100 306
        Q110 312 105 316 L84 316 L84 298 L80 222
        L72 264 L66 304 L65 313 L44 313 Q42 309 50 304 L52 288 Z`),N(`M65 56 Q62 67 56 71 C45 77 46 96 42 114
        L32 162 Q30 168 37 170 L37 180 Q40 186 45 180 L52 153
        Q50 187 39 206 Q68 216 86 212 L91 205 L92 213 L111 211
        Q106 177 108 148 L113 177 Q118 184 122 178 L122 168 Q129 167 126 159
        L118 102 C116 83 113 76 102 70 Q95 65 94 56 Z`),e.fillStyle="#080e17",N(`M60 61 C59 48 51 44 54 27 Q57 5 82 6 C100 7 109 21 106 39
        Q104 52 101 59 L106 66 Q103 82 80 94 Q61 85 55 69 Z`),e.strokeStyle="#7c9db5",N(`M102 57 Q86 70 60 61 C42 58 36 79 12 74
        L17 80 L9 84 C31 91 43 73 60 76 Q88 82 106 66 Z`),e.strokeStyle="#46596b99",e.stroke(new Path2D("M56 103 Q56 141 49 167 M105 99 Q104 130 111 165 M62 163 L51 204 M98 176 L102 205 M78 11 Q92 29 85 53")),n}var{sin:J,cos:ee,atan2:Ue,hypot:de}=Math,ye=(n,e,u)=>Math.max(e,Math.min(u,n)),Be=1.12,Ye=[0,Be,0],Ce={yaw:0,pitch:.22,distance:9,zoom:1,focus:14,dx:0,dy:0,dz:0},W=(n,e,u)=>{const d=ye((u-n)/(e-n),0,1);return d*d*(3-2*d)},Ne=(n,e)=>n[0]*e[0]+n[1]*e[1]+n[2]*e[2],ke=(n,e)=>[n[0]-e[0],n[1]-e[1],n[2]-e[2]],qe=n=>.21*W(0,7,n);function Oe(n,e){return[J(n)*ee(e),J(e),ee(n)*ee(e)]}function Ge({yaw:n,pitch:e,distance:u,dx:d,dy:N,dz:F}){const[k,S,p]=Oe(n,e-qe(u));return[d-u*k,Be+N-u*S,F-u*p]}var dt=[[-.42,.36,6.9],[.45,.64,8.6],[.04,.9,12],[-.65,.51,18],[.61,.1,22],[1.02,.72,14],[-1.27,.28,10],[.11,1.28,12],[-.95,1.23,16],[1.61,.52,9],[-1.92,.4,8],[2.47,.48,8],[-2.52,.68,11],[3.02,.35,11],[-.12,.36,34],[.15,.15,42],[-.38,.09,54],[.39,.5,65]],Qe=10;function ze(n,e){let u=(2166136261^Math.imul(e,1597334677))>>>0;for(let d=0;d<n.length;d++)u=Math.imul(u^n.charCodeAt(d),16777619);return u^=u>>>16,u=Math.imul(u,2146121005),u^=u>>>15,(u>>>0)/2**32}function mt(n){const[e,u,d]=dt[n.slot]??[ze(n.id,3)*Math.PI*2,-.18+ze(n.id,7)**.8*1.66,12+70*ze(n.id,5)**.68];return Oe(e,u).map((N,F)=>Ye[F]+d*N)}function xt({stage:n,canvas:e,hits:u,onRead:d,onNearby:N,onLoss:F,label:k}){const S=ut(e);if(!S)return null;const p=new AbortController,w=(t,o,c,i)=>t.addEventListener(o,c,{...i,signal:p.signal}),L=matchMedia("(prefers-reduced-motion: reduce)"),B=new Map,U=new Map,P=[],x={...Ce},m={...Ce};let M=0,A=0,he=1,re=1,O=1;const V=new Map;let ne=0,ie,H=0,y=null,z,C=!1,X=0,ae=0,ge=0,Re,ce,Se,te,Y=!1,se,f=0;for(let t=0;t<16;t++){const o=document.createElement("button");o.type="button",o.hidden=!0,o.className="dream-hit",o.onclick=c=>{const i=o.dataset.memory;i&&!y&&(c.detail===0||!C&&Se===i)&&d(i)},o.onfocus=v,o.onblur=v,u.append(o),P.push(o)}function v(){!ne&&!p.signal.aborted&&!document.hidden&&(ne=requestAnimationFrame(ue))}function b(){cancelAnimationFrame(ne),ne=0,ie=void 0}function D(){se=null,M=n.clientWidth,A=n.clientHeight,he=Math.min(devicePixelRatio||1,1.5,Math.sqrt(125e4/Math.max(1,M*A))),e.width=Math.max(1,Math.round(M*he)),e.height=Math.max(1,Math.round(A*he)),re=M<580?Math.max(M*.93,A*.51):Math.min(M*.64,A*.86),y&&M&&A&&G(y,!0),v()}function I(){const{yaw:t,pitch:o}=x;return{eye:Ge(x),right:[ee(t),0,-J(t)],up:[-J(t)*J(o),ee(o),-ee(t)*J(o)],front:Oe(t,o)}}function _(t,o,c=0){const i=ke(t,o.eye),a=Ne(i,o.front);if(a+c<.35)return null;const E=Ne(i,o.right),r=Ne(i,o.up);return c&&(Math.abs(E)-c>(a+c)*(M/2+12)/O||Math.abs(r)-c>(a+c)*(A/2+12)/O)||a<.35?null:{x:M/2+O*E/a,y:A/2-O*r/a,z:a}}function K(t){const o=[],c=L.matches?0:1,i=Math.min(66,M*.17,A*.17);function a(l){const R=H+l.seed*19,[h,Q,fe]=l.position,oe=[h+.08*c*J(R*.19),Q+.13*c*J(R*.23),fe+.08*c*ee(R*.15)],T=_(oe,t,l.radius+.3);if(!T)return;const Ee=y===l.id,Ie=Ee?1:W(1.65,3.1,T.z/l.radius);if(!Ie)return;const Te=te===l.id,Ae=O*l.radius/T.z,Pe=1-W(.17,.46,de(T.x/M-.5,T.y/A-.45)),xe=1-W(15,22,T.z),_e=Math.max(0,i-Ae)*xe*Pe*(1-X),Z=Math.max(Te?24:0,Ae+_e),We=Z*T.z/O;if(T.x<-Z*1.3||T.x>M+Z*1.3||T.y<-Z*1.3||T.y>A+Z*1.3)return;const Xe=Ee||Te;if(Z<2.3&&!Xe)return;const Ke=Xe?1/0:Z*(l.marked?1.3:1),$e=Ie*(1-X*.82)*(l.marked?1+ae*.5:1);o.push({row:l,point:oe,screen:T,radius:Z,worldRadius:We,rank:Ke,gaze:Pe,cell:-1,alpha:0,light:Ee?1:Te?1.6:$e})}const E=!Y||!se||H>=f;if(E){for(const{center:l,items:R}of U.values())if(!(!_(l,t,11)&&de(...ke(l,t.eye))>14))for(const h of R)a(h)}else for(const l of se)a(l);o.sort((l,R)=>R.rank-l.rank),Y&&E&&(se=o.slice(0,192).map(l=>l.row),f=H+.4);let r=0,s=0;for(const l of o){if(s===160||r>=.85)break;l.row.marked||(l.light*=1-W(.35,.85,r)),r+=Math.min(.016,Math.PI*l.radius**2/(M*A)),s++}return o.length=s,o}function $(t,o){const c=t.filter(r=>r.light>.12&&r.radius>=3&&r.screen.x>=0&&r.screen.x<=M&&r.screen.y>=0&&r.screen.y<=A),i=(y?c.filter(r=>r.row.id===y):c).slice(0,16),a=new Set;for(const r of i){const s=r.row.id,l=P.findIndex((R,h)=>!a.has(h)&&R.dataset.memory===s);l<0||(r.cell=l,a.add(l))}const E=[];i.sort((r,s)=>r.screen.z-s.screen.z);for(const r of i){r.cell<0&&(r.cell=P.findIndex((xe,_e)=>!a.has(_e)),a.add(r.cell));const s=P[r.cell],{screen:l,radius:R,row:h}=r;s.dataset.memory!==h.id&&(s.dataset.memory=h.id);const Q=S.lettering.choose(h.caption),fe=S.write(r.cell,Q,R),oe=Q||h.caption?.title||k(h.slot+1);s.getAttribute("aria-label")!==oe&&s.setAttribute("aria-label",oe),s.hidden!==!!y&&(s.hidden=!!y);const T=Math.round(Math.max(44,Math.min(430,R*1.89)));s.style.width!==T+"px"&&(s.style.width=s.style.height=T+"px"),s.style.zIndex=h.id===te?1001:Math.max(1,1e3-Math.round(l.z*10)),s.style.transform=`translate(${Math.round(l.x-T/2)}px,${Math.round(l.y-T/2)}px)`;const Ee=y||s===document.activeElement||s.matches(":hover"),Ie=Math.min(l.x,M-l.x)-R*.72,Te=Math.min(l.y,A-l.y)-R*.38;let Ae=1;for(const xe of E){const _e=Math.max(0,Math.abs(xe.screen.x-l.x)-R*.72),Z=Math.max(0,Math.abs(xe.screen.y-l.y)-R*.38);Ae*=W(.8,1.1,de(_e,Z)/xe.radius)}E.push(r);const Pe=Ee?1:W(.32,.86,r.gaze)*Ae;h.alpha+=(Pe-h.alpha)*o,r.alpha=h.alpha*W(11,13,fe)*W(0,16,Math.min(Ie,Te))}for(const[r,s]of P.entries())a.has(r)||!s.dataset.memory||(s.hidden=!0,delete s.dataset.memory);if(ce&&X<.02&&(ce.from===document.activeElement&&P.find(r=>r.dataset.memory===ce.id&&!r.hidden)?.focus({preventScroll:!0}),ce=null),H-ge>.18||L.matches||y&&Y){ge=H;const r=i.filter(s=>!s.row.caption&&s.radius>=37.5).map(s=>s.row.id);r.length&&N(r)}}function ue(t){if(ne=0,p.signal.aborted||document.hidden||!M||!A)return;if(Y&&!L.matches&&t-ie<32)return v();const o=Math.min(.05,(t-(ie??t-16))/1e3);ie=t,L.matches||(H+=o);const c=L.matches?1:1-Math.exp(-o*(z&&C?24:7));Y=!0;for(const h of Object.keys(x)){const Q=m[h]-x[h];L.matches||Math.abs(Q)<1e-5?x[h]=m[h]:(Y=!1,x[h]+=Q*c)}const i=y?1:0;X+=(i-X)*c,Math.abs(i-X)<.001?X=i:Y=!1,ae=L.matches?0:Math.max(0,ae-o*.8);const a=Math.min(re,M*.71,A*.76),E=(1-W(0,8,x.distance))*(1-X);O=(re+(a-re)*E)*x.zoom;const r=I(),s=K(r);$(s,c),s.sort((h,Q)=>Q.screen.z-h.screen.z);const l=W(.7,3.3,x.distance)*(1-X),R=l>.001?_([0,0,0],r):null;S.draw({basis:r,length:O,scale:he,time:H,feet:R,visible:s,focus:x.focus,dim:X,presence:l}),!L.matches&&!(y&&Y)?v():ie=void 0}function g(t){Y=!1,se=null,te=null,ce=null,Object.assign(m,t),m.pitch=ye(m.pitch,-.65,1.5),m.distance=ye(m.distance,0,16),t.distance!=null&&t.focus==null&&(m.focus=m.distance+6),v()}function G(t,o){const c=B.get(t);if(!c)return;o&&!y&&(Re=Ge(x));const i=o?Re:Ye,[a,E,r]=ke(c.position,i),s=de(a,E,r),l=Ue(E,de(a,r)),R=Ue(a,r),h=x.yaw+Ue(J(R-x.yaw),ee(R-x.yaw));if(!o){g({yaw:h,pitch:l-Math.asin(ye(m.distance*J(qe(m.distance))/s,0,1)),focus:m.distance+s}),te=t;return}y=t;const Q=.23*Math.min(M,A)*s/(re*c.radius),fe=Math.min(4,Math.sqrt(Q)),oe=Math.atan(.18*A/(re*fe)),T=1-fe/(Q*ee(oe));g({yaw:h,pitch:l-oe,distance:0,zoom:fe,focus:s*(1-T)*ee(oe),dx:i[0]+T*a,dy:i[1]-Be+T*E,dz:i[2]+T*r})}function q(){const[t,o]=V.values();return Math.max(1,de(t.x-o.x,t.y-o.y))}function Me(){const[t]=V.values();z={...t,yaw:m.yaw,pitch:m.pitch}}function le(){C=!0;for(const t of V.keys())n.setPointerCapture(t);n.classList.add("dream-dragging")}w(n,"pointerdown",t=>{y||t.button!==0||V.size>=2||(V.set(t.pointerId,{x:t.clientX,y:t.clientY}),V.size===1?(Se=t.target.dataset.memory,C=!1,Me()):(le(),z={span:q(),distance:m.distance}))}),w(n,"pointermove",t=>{const o=V.get(t.pointerId);if(!o||y)return;if(o.x=t.clientX,o.y=t.clientY,V.size===2){g({distance:z.distance-Math.log2(q()/z.span)*Ce.distance});return}const c=o.x-z.x,i=o.y-z.y;if(!C){if(de(c,i)<6)return;le()}const a=ye(Math.PI/M,.0035,.009);g({yaw:z.yaw-c*a,pitch:z.pitch+i*.004})});const j=t=>{if(V.delete(t.pointerId)){if(V.size)return Me();z=null,n.classList.remove("dream-dragging")}};w(window,"pointerup",j,{capture:!0}),w(window,"pointercancel",j,{capture:!0}),w(n,"pointerleave",t=>{n.hasPointerCapture(t.pointerId)||j(t)}),w(n,"lostpointercapture",t=>{t.target===n&&j(t)}),w(n,"wheel",t=>{if(!y)if(t.preventDefault(),Math.abs(t.deltaX)>Math.abs(t.deltaY))g({yaw:m.yaw+t.deltaX*.004});else{const o=t.deltaMode===0?t.deltaY:t.deltaY*32;g({distance:m.distance+ye(o*(t.ctrlKey?.07:.01),-2,2)})}},{passive:!1}),w(document,"visibilitychange",()=>document.hidden?b():v()),w(L,"change",v),w(e,"webglcontextlost",t=>{t.preventDefault(),p.abort(),pe.disconnect(),b(),F()});const pe=new ResizeObserver(D);return pe.observe(n),D(),{inscription:S.lettering.choose,captionFor(t){return S.lettering.choose(B.get(t)?.caption)},copyCamera:()=>({...m,locatedId:te}),restore({locatedId:t,...o},c){y=null,g(o),te=t,c&&(ce={id:c,from:document.activeElement})},aim:G,pulse(){ae=1,v()},key(t){if(y)return!1;if(t==="ArrowLeft")g({yaw:m.yaw-.14});else if(t==="ArrowRight")g({yaw:m.yaw+.14});else if(t==="ArrowUp")g({pitch:m.pitch+.12});else if(t==="ArrowDown")g({pitch:m.pitch-.12});else if(t==="+"||t==="=")g({distance:m.distance-.7});else if(t==="-")g({distance:m.distance+.7});else return!1;return!0},add(t,o){se=null,o&&(U.clear(),B.clear(),S.lettering.reset());for(const c of t){if(B.has(c.id))continue;S.lettering.remember(c.id,c.caption);const i=mt(c),a=i.map(s=>Math.floor(s/Qe)),E=a.join(",");U.has(E)||U.set(E,{center:a.map(s=>(s+.5)*Qe),items:[]});const r={...c,position:i,seed:.001+ze(c.id,1)*.998,alpha:0,radius:1+.38*Math.min(3.1,Math.log2(Math.max(1,c.count)))};U.get(E).items.push(r),B.set(r.id,r),y===r.id&&M&&A&&G(r.id,!0)}v()},captions(t){for(const[o,c]of t){const i=B.get(o);S.lettering.remember(o,c),i&&(i.caption=c??{})}v()},dispose(){p.abort(),b(),n.classList.remove("dream-dragging"),pe.disconnect(),S.dispose(),u.replaceChildren()}}}export{xt as createDreamSpace};

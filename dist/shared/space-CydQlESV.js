import{t as We}from"./inscription-JcFN7ql4.js";var Ke=`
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
`,De="void main(){const vec2 P[3]=vec2[3](vec2(-1,-1),vec2(3,-1),vec2(-1,3));gl_Position=vec4(P[gl_VertexID],0,1);}",$e=`
uniform float uTime;uniform vec2 uSkyRes;out vec4 o;
void main(){vec2 f=gl_FragCoord.xy/uSkyRes;
 f=vec2(f.x,1.-f.y)*uRes;
 vec3 d=normalize(uFront*uL+uRight*(f.x-uRes.x*.5)-uUp*(f.y-uRes.y*.5));
 float drift=uTime*.0015;
 float swell=fbm(d*2.6+vec3(1.7,drift,4.8))-.46;
 float fold=fbm(d*7.+vec3(swell*2.,3.2,drift))-.45;
 float wisps=fbm(d*32.+vec3(fold*3.,1.,2.3));
 float arc=dot(d,vec3(-.40,.88,-.09))+swell*.33+fold*.10;
 float band=exp(-abs(arc)*6.);
 float cloud=smoothstep(.20,.78,wisps+fold*.85);
 vec3 tint=mix(vec3(.14,.115,.245),vec3(.075,.24,.29),smoothstep(-.25,.26,d.x+swell));
 vec3 c=vec3(.008,.015,.033)+vec3(.034,.058,.095)*smoothstep(-.18,.28,swell+fold*.5);
 c+=tint*(band*(.26+.76*cloud)+.28*cloud*exp(-abs(arc)*1.8));
 c+=vec3(.13,.22,.24)*exp(-abs(arc+.02*wisps)*24.)*cloud;
 o=vec4(c,1.);}`,je=`
uniform sampler2D uSky;uniform float uTime,uDim;uniform vec4 uPool;uniform float uPoolOn;out vec4 o;
void main(){vec2 f=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);
 vec3 c=texture(uSky,gl_FragCoord.xy/uRes).rgb*(1.-uDim*.76);
 vec2 q=(f-uPool.xy)/max(uPool.zw,vec2(.001));float r2=dot(q,q);
 c+=uPoolOn*(vec3(.05,.09,.12)*exp(-r2*.05)+vec3(.15,.21,.23)*exp(-r2*1.6)+vec3(.29,.32,.31)*exp(-r2*16.));
 c+=(h2(f+fract(uTime)*97.)-.5)/180.;
 o=vec4(c,1);}`,Ze=`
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
 vLight=tint*(.18+.82*pow(intensity,5.))*smoothstep(1.,4.,s.z)*(1.-uDim*.90);
}`,Je=`
in vec3 vLight;in float vBlur;out vec4 o;
void main(){
 vec2 p=gl_PointCoord*2.-1.;
 float r=dot(p,p);
 float light=mix(exp(-4.5*r),.10*(1.-smoothstep(.12,1.,r)),vBlur);
 o=vec4(vLight*light,1.);
}`,et=`
layout(location=0) in vec4 aPos;layout(location=1) in vec4 aMeta;
uniform float uAperture,uFocus;
out vec2 vUV;out float vR,vCoc,vK;out vec3 vC;flat out vec4 vMeta;
void main(){vec3 s=toScreen(aPos.xyz);vC=aPos.xyz;vMeta=aMeta;
 if(s.z<.35){gl_Position=vec4(2,2,2,1);return;}
 float R=uL*aPos.w/s.z;float coc=min(uAperture*uL*abs(s.z-uFocus)/(s.z*uFocus),max(1.,R*.26));
 float S=1.18+coc/R*1.6;vec2 c=QUAD[gl_VertexID];vUV=c*S;vR=R;vCoc=coc;vK=s.z;
 gl_Position=clipAt(s.xy+c*S*R);}`,tt=`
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
 float ink=vMeta.y*(1.-smoothstep(.22,.46,abs(vUV.y)));
 spec*=1.-.96*ink;
 wide*=1.-.64*ink;
 float sky=.04+.05*smoothstep(-.2,.9,Rf.y);
 vec3 c=col*(rim*(.10+face*Li*1.05+sky*1.4)+wide*Li*.16+.008)+vec3(.94,.97,.96)*spec*Li*1.5;
 c*=body;
 float lip=exp(-pow((r-.995)/(w*.7+.01),2.))*(.05+.55*face*Li);
 c+=mix(col,vec3(.75),.4)*lip*.55;
 if(vMeta.x<0.)c+=vec3(.44,.68,.78)*lip*2.5;
 if(vMeta.z>=0.&&vMeta.y>.002){
  float bend=1.+.30*vUV.x*vUV.x;vec2 p=vec2(vUV.x*bend,(vUV.y+.02)*bend);
  vec2 cu=vec2(p.x/1.76+.5,.5+p.y/.44);
  if(cu.x>0.&&cu.x<1.&&cu.y>0.&&cu.y<1.){
   vec2 cell=vec2(mod(vMeta.z,uCells.x),floor(vMeta.z/uCells.x));
   float a=texture(uAtlas,(cell+cu)/uCells,-.55).a;
   c+=mix(vec3(.86,.88,.85),col,.25)*min(1.,a*1.2)*vMeta.y*1.25*body*(1.-blur*.7);}}
 float farField=smoothstep(14.,52.,vK);
 c+=vec3(.16,.29,.39)*farField*(rim*body+.08*body);
 float atm=mix(exp(-vK/94.),1.,uDim)*smoothstep(.9,2.4,vK);
 float shade=body*(.12+.43*vMeta.y)*min(1.,vMeta.w)*atm;
 o=vec4(c*atm*vMeta.w,shade);}`,ot=`
uniform vec3 uFoot;uniform float uPH;out vec2 vT;
void main(){vec3 a=toScreen(uFoot),b=toScreen(uFoot+vec3(0,uPH,0));
 if(a.z<.4||b.z<.4){gl_Position=vec4(2,2,2,1);return;}
 vec2 c=QUAD[gl_VertexID]*.5+.5;float h=a.y-b.y;vT=vec2(c.x,1.-c.y);
 gl_Position=clipAt(vec2(a.x+(c.x-.5)*h*.5,a.y-c.y*h));}`,rt=`uniform sampler2D uTex;uniform float uA;in vec2 vT;out vec4 o;
void main(){vec4 t=texture(uTex,vT);o=vec4(t.rgb,t.a*uA);}`,nt=`uniform float uTime;out vec4 o;
void main(){vec2 f=gl_FragCoord.xy,u=f/uRes-.5;u.x*=uRes.x/uRes.y;
 float v=1.-.38*smoothstep(.32,1.12,length(u*vec2(.86,1.12)));
 o=vec4(vec3(v*(1.+(h2(f+fract(uTime*7.)*311.)-.5)*.08)),1.);}`,ve=384,Le=96,Ae=4,ke=4,Oe=26,de=48,ze=ve*.89,Qe=1.76/ve;var ft=11/(de*Qe),dt=Ae*ke;var it=[0,.12,0];function at(a){const e=a.getContext("webgl2",{alpha:!1,antialias:!1,depth:!1,powerPreference:"low-power"});if(!e)return null;const l=[];function d(h,_){if(!h)throw new Error("Dream GPU allocation failed");return l.push(()=>_.call(e,h)),h}function B(){for(const h of l.reverse())h();l.length=0,e.getExtension("WEBGL_lose_context")?.loseContext()}function U(h,_){const T=d(e.createProgram(),e.deleteProgram);for(const[N,D]of[[e.VERTEX_SHADER,h],[e.FRAGMENT_SHADER,_]]){const p=e.createShader(N);try{if(e.shaderSource(p,`#version 300 es
precision highp float;
`+Ke+D),e.compileShader(p),!e.getShaderParameter(p,e.COMPILE_STATUS))throw new Error(e.getShaderInfoLog(p));e.attachShader(T,p)}finally{e.deleteShader(p)}}if(e.linkProgram(T),!e.getProgramParameter(T,e.LINK_STATUS))throw new Error(e.getProgramInfoLog(T));const O={};for(let N=0;N<e.getProgramParameter(T,e.ACTIVE_UNIFORMS);N++){const{name:D}=e.getActiveUniform(T,N);O[D]=e.getUniformLocation(T,D)}return{p:T,u:O}}function C(h){e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,h)}function S(){const h=d(e.createTexture(),e.deleteTexture);return C(h),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),h}try{let ce=function(f){const v=Math.min(de,Math.floor(de*ze/F.measureText(f).width));if(v<39){const w=Array.from(f);G(42);let I;for(let L=1;L<w.length;L++){const b=w[L-1],j=w[L];if(/^[，。！？、；：）”」』,.!?;:]$/u.test(j)||/[\p{L}\p{N}]/u.test(b)&&/[\p{L}\p{N}]/u.test(j)&&!/[\p{Script=Han}]/u.test(b+j))continue;const Z=[w.slice(0,L).join("").trim(),w.slice(L).join("").trim()],le=Math.max(...Z.map(E=>F.measureText(E).width));le<=ze&&(!I||le<I.width)&&(I={width:le,lines:Z})}if(G(de),I)return{lines:I.lines,font:42}}return{lines:[f],font:Math.max(Oe,v)}},Y=function(f,v,w){const I=w*Qe;if(!v||I*de<=11)return 0;if(ge[f]===v)return Re[f]*I;ge[f]=v,F.clearRect(0,0,ve,Le);const{lines:L,font:b}=ce(v);return Re[f]=b,G(b),L.forEach((j,Z)=>F.fillText(j,ve/2,Le/2+(Z-(L.length-1)/2)*(b+5))),G(de),C(H),e.texSubImage2D(e.TEXTURE_2D,0,f%Ae*ve,Math.floor(f/Ae)*Le,e.RGBA,e.UNSIGNED_BYTE,z),x=!0,b*I},se=function({basis:f,length:v,scale:w,time:I,feet:L,visible:b,focus:j,dim:Z,presence:le}){x&&(C(H),e.generateMipmap(e.TEXTURE_2D),x=!1);const E=a.width,J=a.height;function ee({p:i,u:c}){return e.useProgram(i),e.uniform3fv(c.uEye,f.eye),e.uniform3fv(c.uRight,f.right),e.uniform3fv(c.uUp,f.up),e.uniform3fv(c.uFront,f.front),e.uniform2f(c.uRes,E,J),e.uniform1f(c.uL,v*w),e.uniform1f(c.uTime,I),e.uniform1f(c.uDim,Z),e.uniform1f(c.uFocus,j),c}e.bindVertexArray(X),e.disable(e.BLEND);const Me=Math.min(1,Math.sqrt(32e4/(E*J))),ue=Math.max(1,Math.round(E*Me)),W=Math.max(1,Math.round(J*Me));C(_);const pe=[E,J,v*w,...f.front,...f.right];(!D||I-p>=.25||pe.some((i,c)=>D[c]!==i))&&(e.bindFramebuffer(e.FRAMEBUFFER,T),(ue!==O||W!==N)&&(O=ue,N=W,e.texImage2D(e.TEXTURE_2D,0,e.RGBA,ue,W,0,e.RGBA,e.UNSIGNED_BYTE,null),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,_,0)),e.viewport(0,0,ue,W),e.uniform2f(ee(h).uSkyRes,ue,W),e.drawArrays(e.TRIANGLES,0,3),e.bindFramebuffer(e.FRAMEBUFFER,null),D=pe,p=I),e.viewport(0,0,E,J);let t=ee(m);if(e.uniform1i(t.uSky,0),L){const i=v*w/L.z;e.uniform4f(t.uPool,L.x*w,L.y*w,i*1.65,i*.38)}e.uniform1f(t.uPoolOn,L?le:0),e.drawArrays(e.TRIANGLES,0,3),e.enable(e.BLEND),e.blendFunc(e.ONE,e.ONE),ee(M),e.drawArrays(e.POINTS,0,5120);const r=L?b.findIndex(i=>i.screen.z<L.z):-1;for(let i=0;i<b.length;i++){const{point:c,row:g,worldRadius:n,alpha:o,cell:u,light:A}=b[i];ie.set([c[0],c[1],c[2],n,g.marked?-g.seed:g.seed,o,u,A],i*8)}function s(i,c){i!==c&&(e.blendFunc(e.ONE,e.ONE_MINUS_SRC_ALPHA),t=ee(R),e.uniform1f(t.uAperture,.085+Z*.18),e.uniform3fv(t.uLight,it),e.uniform1i(t.uAtlas,0),e.uniform2f(t.uCells,Ae,ke),C(H),e.bindVertexArray(k),e.bindBuffer(e.ARRAY_BUFFER,ne),e.bufferData(e.ARRAY_BUFFER,ie.subarray(i*8,c*8),e.DYNAMIC_DRAW),e.drawArraysInstanced(e.TRIANGLE_STRIP,0,4,c-i))}s(0,r<0?b.length:r),e.bindVertexArray(X),L&&(e.blendFunc(e.SRC_ALPHA,e.ONE_MINUS_SRC_ALPHA),t=ee(he),e.uniform3f(t.uFoot,0,0,0),e.uniform1f(t.uPH,1.22),e.uniform1f(t.uA,le),e.uniform1i(t.uTex,0),C(_e),e.drawArrays(e.TRIANGLE_STRIP,0,4)),r>=0&&s(r,b.length),e.bindVertexArray(X),e.blendFunc(e.DST_COLOR,e.ZERO),ee(re),e.drawArrays(e.TRIANGLES,0,3)};const h=U(De,$e),_=S(),T=d(e.createFramebuffer(),e.deleteFramebuffer);let O=0,N=0,D,p=0;const m=U(De,je),R=U(et,tt),M=U(Ze,Je),he=U(ot,rt),re=U(De,nt),X=d(e.createVertexArray(),e.deleteVertexArray),k=d(e.createVertexArray(),e.deleteVertexArray),ne=d(e.createBuffer(),e.deleteBuffer),ie=new Float32Array(1280);e.bindVertexArray(k),e.bindBuffer(e.ARRAY_BUFFER,ne);for(const f of[0,1])e.enableVertexAttribArray(f),e.vertexAttribPointer(f,4,e.FLOAT,!1,32,f*16),e.vertexAttribDivisor(f,1);const H=S();e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAX_LEVEL,3);let x=!0;e.texImage2D(e.TEXTURE_2D,0,e.RGBA,ve*Ae,Le*ke,0,e.RGBA,e.UNSIGNED_BYTE,null);const z=document.createElement("canvas");z.width=ve,z.height=Le;const F=z.getContext("2d"),q=getComputedStyle(a).getPropertyValue("--dream-serifs"),G=f=>{F.font=`400 ${f}px ${q}`};G(de),F.fillStyle="#fff",F.textAlign="center",F.textBaseline="middle";const ge=Array(16).fill(""),Re=new Float32Array(16),ae=We(f=>{G(Oe);const v=F.measureText(f).width<=ze;return G(de),v}),_e=S();return e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texImage2D(e.TEXTURE_2D,0,e.RGBA,e.RGBA,e.UNSIGNED_BYTE,ct()),e.generateMipmap(e.TEXTURE_2D),{draw:se,write:Y,lettering:ae,dispose:B}}catch(h){throw B(),h}}function ct(){const a=document.createElement("canvas");a.width=160,a.height=320;const e=a.getContext("2d");e.save(),e.scale(1,2);const l=e.createRadialGradient(80,78,8,80,78,79);l.addColorStop(0,"#96c5de58"),l.addColorStop(.55,"#8daaca24"),l.addColorStop(1,"#8393af00"),e.fillStyle=l,e.fillRect(0,0,160,160),e.restore();const d=e.createLinearGradient(0,0,0,320);d.addColorStop(0,"#9baac4"),d.addColorStop(.32,"#475667"),d.addColorStop(.68,"#62747c"),d.addColorStop(1,"#ccdfdb"),e.lineJoin="round",e.lineCap="round",e.strokeStyle=d,e.lineWidth=2.6,e.fillStyle="#030508";function B(U){const C=new Path2D(U);e.fill(C),e.stroke(C)}return B(`M57 192 L100 192 L99 267 L102 304 Q111 310 109 317 L87 317
        L85 302 L80 227 L70 267 L65 315 L42 315 Q42 310 50 306 L54 254 Z`),B(`M70 45 L92 45 L93 56 Q105 64 117 68 Q124 72 125 98
        L133 147 L130 169 L124 169 L120 180 L115 176 L114 161 L106 119
        Q109 170 122 220 Q100 227 78 222 L74 193 L68 222 Q39 226 16 213
        Q43 188 50 125 L42 154 L40 176 L33 174 L30 154 L39 94
        Q41 72 48 69 L68 58 Z`),B(`M66 54 Q56 46 58 30 L54 33 Q54 20 63 15 L59 14
        Q72 3 85 9 Q103 9 104 26 L108 37 L102 34 Q104 46 96 53
        L98 47 L91 57 L85 54 L78 59 L70 49 Z`),e.strokeStyle="#a4bbcc85",e.beginPath(),e.moveTo(63,56),e.quadraticCurveTo(83,68,99,55),e.moveTo(102,62),e.quadraticCurveTo(120,67,121,80),e.stroke(),e.strokeStyle="#41515e88",e.stroke(new Path2D("M56 84 Q59 146 36 211 M101 152 L112 217 M56 65 L63 75 L91 80")),a}var{sin:K,cos:$,atan2:Fe,hypot:me}=Math,ye=(a,e,l)=>Math.max(e,Math.min(l,a)),Ve=1.12,He=[0,Ve,0],Ue={yaw:0,pitch:.22,distance:9,zoom:1,focus:14,dx:0,dy:0,dz:0},oe=(a,e,l)=>{const d=ye((l-a)/(e-a),0,1);return d*d*(3-2*d)},Ne=(a,e)=>a[0]*e[0]+a[1]*e[1]+a[2]*e[2],Ce=(a,e)=>[a[0]-e[0],a[1]-e[1],a[2]-e[2]],qe=a=>.21*oe(0,7,a);function Be(a,e){return[K(a)*$(e),K(e),$(a)*$(e)]}function Xe({yaw:a,pitch:e,distance:l,dx:d,dy:B,dz:U}){const[C,S,h]=Be(a,e-qe(l));return[d-l*C,Ve+B-l*S,U-l*h]}var st=[[-.36,.46,6.9],[.42,.56,8.6],[.04,.77,12],[-.65,.51,18],[.61,.1,22],[1.02,.72,14],[-1.27,.28,10],[.11,1.28,12],[-.95,1.23,16],[1.61,.52,9],[-1.92,.4,8],[2.47,.48,8],[-2.52,.68,11],[3.02,.35,6.5],[-.12,.36,34],[.15,.15,42],[-.38,.09,54],[.39,.5,65]],Ge=10;function Se(a,e){let l=(2166136261^Math.imul(e,1597334677))>>>0;for(let d=0;d<a.length;d++)l=Math.imul(l^a.charCodeAt(d),16777619);return l^=l>>>16,l=Math.imul(l,2146121005),l^=l>>>15,(l>>>0)/2**32}function lt(a){const[e,l,d]=st[a.slot]??[Se(a.id,3)*Math.PI*2,-.18+Se(a.id,7)**.8*1.66,12+70*Se(a.id,5)**.68];return Be(e,l).map((B,U)=>He[U]+d*B)}function mt({stage:a,canvas:e,hits:l,onRead:d,onNearby:B,onLoss:U,label:C}){const S=at(e);if(!S)return null;const h=new AbortController,_=(t,r,s,i)=>t.addEventListener(r,s,{...i,signal:h.signal}),T=matchMedia("(prefers-reduced-motion: reduce)"),O=new Map,N=new Map,D=[],p={...Ue},m={...Ue};let R=0,M=0,he=1,re=1,X=1;const k=new Map;let ne=0,ie,H=0,x=null,z,F=!1,q=0,G=0,ge=0,Re,ae,_e,ce,Y=!1,se,f=0;for(let t=0;t<16;t++){const r=document.createElement("button");r.type="button",r.hidden=!0,r.className="dream-hit",r.onclick=s=>{const i=r.dataset.memory;i&&!x&&(s.detail===0||!F&&_e===i)&&d(i)},r.onfocus=v,r.onblur=v,l.append(r),D.push(r)}function v(){!ne&&!h.signal.aborted&&!document.hidden&&(ne=requestAnimationFrame(le))}function w(){cancelAnimationFrame(ne),ne=0,ie=void 0}function I(){se=null,R=a.clientWidth,M=a.clientHeight,he=Math.min(devicePixelRatio||1,1.5,Math.sqrt(125e4/Math.max(1,R*M))),e.width=Math.max(1,Math.round(R*he)),e.height=Math.max(1,Math.round(M*he)),re=R<580?Math.max(R*.93,M*.51):Math.min(R*.64,M*.86),x&&R&&M&&J(x,!0),v()}function L(){const{yaw:t,pitch:r}=p;return{eye:Xe(p),right:[$(t),0,-K(t)],up:[-K(t)*K(r),$(r),-$(t)*K(r)],front:Be(t,r)}}function b(t,r,s=0){const i=Ce(t,r.eye),c=Ne(i,r.front);if(c+s<.35)return null;const g=Ne(i,r.right),n=Ne(i,r.up);return s&&(Math.abs(g)-s>(c+s)*(R/2+12)/X||Math.abs(n)-s>(c+s)*(M/2+12)/X)||c<.35?null:{x:R/2+X*g/c,y:M/2-X*n/c,z:c}}function j(t){const r=[],s=T.matches?0:1;function i(o){const u=H+o.seed*19,[A,y,Q]=o.position,fe=[A+.08*s*K(u*.19),y+.13*s*K(u*.23),Q+.08*s*$(u*.15)],P=b(fe,t,o.radius+.3);if(!P)return;const V=x===o.id,we=V?1:oe(1.65,3.1,P.z/o.radius);if(!we)return;const Ee=ce===o.id,be=Ee?Math.max(o.radius,24*P.z/X):o.radius,te=X*be/P.z;if(P.x<-te*1.3||P.x>R+te*1.3||P.y<-te*1.3||P.y>M+te*1.3)return;const Te=V||Ee;if(te<2.3&&!Te)return;const Ie=Te?1/0:te*(o.marked?1.3:1),xe=we*(1-q*.82)*(o.marked?1+G*.5:1);r.push({row:o,point:fe,screen:P,radius:te,worldRadius:be,rank:Ie,cell:-1,alpha:0,light:V?1:Ee?1.6:xe})}const c=!Y||!se||H>=f;if(c){for(const{center:o,items:u}of N.values())if(!(!b(o,t,11)&&me(...Ce(o,t.eye))>14))for(const A of u)i(A)}else for(const o of se)i(o);r.sort((o,u)=>u.rank-o.rank),Y&&c&&(se=r.slice(0,192).map(o=>o.row),f=H+.4);let g=0,n=0;for(const o of r){if(n===160||g>=.85)break;o.row.marked||(o.light*=1-oe(.35,.85,g)),g+=Math.min(.016,Math.PI*o.radius**2/(R*M)),n++}return r.length=n,r}function Z(t,r){const s=t.filter(n=>n.light>.12&&n.radius>=3&&n.screen.x>=0&&n.screen.x<=R&&n.screen.y>=0&&n.screen.y<=M),i=(x?s.filter(n=>n.row.id===x):s).slice(0,16),c=new Set;for(const n of i){const o=n.row.id,u=D.findIndex((A,y)=>!c.has(y)&&A.dataset.memory===o);u<0||(n.cell=u,c.add(u))}const g=[];i.sort((n,o)=>n.screen.z-o.screen.z);for(const n of i){n.cell<0&&(n.cell=D.findIndex((xe,Pe)=>!c.has(Pe)),c.add(n.cell));const o=D[n.cell],{screen:u,radius:A,row:y}=n;o.dataset.memory!==y.id&&(o.dataset.memory=y.id);const Q=S.lettering.choose(y.caption),fe=S.write(n.cell,Q,A),P=Q||y.caption?.title||C(y.slot+1);o.getAttribute("aria-label")!==P&&o.setAttribute("aria-label",P),o.hidden!==!!x&&(o.hidden=!!x);const V=Math.round(Math.max(44,Math.min(430,A*1.89)));o.style.width!==V+"px"&&(o.style.width=o.style.height=V+"px"),o.style.zIndex=y.id===ce?1001:Math.max(1,1e3-Math.round(u.z*10)),o.style.transform=`translate(${Math.round(u.x-V/2)}px,${Math.round(u.y-V/2)}px)`;const we=1-oe(.1,.92,me(u.x-R/2,u.y-M*.45)/(Math.min(R,M)*.53)),Ee=x||o===document.activeElement||o.matches(":hover"),be=Math.min(u.x,R-u.x)-A*.72,te=Math.min(u.y,M-u.y)-A*.24;let Te=1;for(const xe of g){const Pe=Math.max(0,Math.abs(xe.screen.x-u.x)-A*.72),Ye=Math.max(0,Math.abs(xe.screen.y-u.y)-A*.24);Te*=oe(.8,1.1,me(Pe,Ye)/xe.radius)}g.push(n);const Ie=Ee?1:(.62+we*.38)*Te;y.alpha+=(Ie-y.alpha)*r,n.alpha=y.alpha*oe(11,13,fe)*oe(0,16,Math.min(be,te))}for(const[n,o]of D.entries())c.has(n)||!o.dataset.memory||(o.hidden=!0,delete o.dataset.memory);if(ae&&q<.02&&(ae.from===document.activeElement&&D.find(n=>n.dataset.memory===ae.id&&!n.hidden)?.focus({preventScroll:!0}),ae=null),H-ge>.18||T.matches||x&&Y){ge=H;const n=i.filter(o=>!o.row.caption&&o.radius>=50).map(o=>o.row.id);n.length&&B(n)}}function le(t){if(ne=0,h.signal.aborted||document.hidden||!R||!M)return;if(Y&&!T.matches&&t-ie<32)return v();const r=Math.min(.05,(t-(ie??t-16))/1e3);ie=t,T.matches||(H+=r);const s=T.matches?1:1-Math.exp(-r*(z&&F?24:7));Y=!0;for(const y of Object.keys(p)){const Q=m[y]-p[y];T.matches||Math.abs(Q)<1e-5?p[y]=m[y]:(Y=!1,p[y]+=Q*s)}const i=x?1:0;q+=(i-q)*s,Math.abs(i-q)<.001?q=i:Y=!1,G=T.matches?0:Math.max(0,G-r*.8);const c=Math.min(re,R*.71,M*.76),g=(1-oe(0,8,p.distance))*(1-q);X=(re+(c-re)*g)*p.zoom;const n=L(),o=j(n);Z(o,s),o.sort((y,Q)=>Q.screen.z-y.screen.z);const u=oe(.7,3.3,p.distance)*(1-q),A=u>.001?b([0,0,0],n):null;S.draw({basis:n,length:X,scale:he,time:H,feet:A,visible:o,focus:p.focus,dim:q,presence:u}),!T.matches&&!(x&&Y)?v():ie=void 0}function E(t){Y=!1,se=null,ce=null,ae=null,Object.assign(m,t),m.pitch=ye(m.pitch,-.65,1.5),m.distance=ye(m.distance,0,16),t.distance!=null&&t.focus==null&&(m.focus=m.distance+6),v()}function J(t,r){const s=O.get(t);if(!s)return;r&&!x&&(Re=Xe(p));const i=r?Re:He,[c,g,n]=Ce(s.position,i),o=me(c,g,n),u=Fe(g,me(c,n)),A=Fe(c,n),y=p.yaw+Fe(K(A-p.yaw),$(A-p.yaw));if(!r){E({yaw:y,pitch:u-Math.asin(ye(m.distance*K(qe(m.distance))/o,0,1)),focus:m.distance+o}),ce=t;return}x=t;const Q=.23*Math.min(R,M)*o/(re*s.radius),fe=Math.min(4,Math.sqrt(Q)),P=Math.atan(.18*M/(re*fe)),V=1-fe/(Q*$(P));E({yaw:y,pitch:u-P,distance:0,zoom:fe,focus:o*(1-V)*$(P),dx:i[0]+V*c,dy:i[1]-Ve+V*g,dz:i[2]+V*n})}function ee(){const[t,r]=k.values();return Math.max(1,me(t.x-r.x,t.y-r.y))}function Me(){const[t]=k.values();z={...t,yaw:m.yaw,pitch:m.pitch}}function ue(){F=!0;for(const t of k.keys())a.setPointerCapture(t);a.classList.add("dream-dragging")}_(a,"pointerdown",t=>{x||t.button!==0||k.size>=2||(k.set(t.pointerId,{x:t.clientX,y:t.clientY}),k.size===1?(_e=t.target.dataset.memory,F=!1,Me()):(ue(),z={span:ee(),distance:m.distance}))}),_(a,"pointermove",t=>{const r=k.get(t.pointerId);if(!r||x)return;if(r.x=t.clientX,r.y=t.clientY,k.size===2){E({distance:z.distance-Math.log2(ee()/z.span)*Ue.distance});return}const s=r.x-z.x,i=r.y-z.y;if(!F){if(me(s,i)<6)return;ue()}const c=ye(Math.PI/R,.0035,.009);E({yaw:z.yaw-s*c,pitch:z.pitch+i*.004})});const W=t=>{if(k.delete(t.pointerId)){if(k.size)return Me();z=null,a.classList.remove("dream-dragging")}};_(window,"pointerup",W,{capture:!0}),_(window,"pointercancel",W,{capture:!0}),_(a,"pointerleave",t=>{a.hasPointerCapture(t.pointerId)||W(t)}),_(a,"lostpointercapture",t=>{t.target===a&&W(t)}),_(a,"wheel",t=>{if(!x)if(t.preventDefault(),Math.abs(t.deltaX)>Math.abs(t.deltaY))E({yaw:m.yaw+t.deltaX*.004});else{const r=t.deltaMode===0?t.deltaY:t.deltaY*32;E({distance:m.distance+ye(r*(t.ctrlKey?.07:.01),-2,2)})}},{passive:!1}),_(document,"visibilitychange",()=>document.hidden?w():v()),_(T,"change",v),_(e,"webglcontextlost",t=>{t.preventDefault(),h.abort(),pe.disconnect(),w(),U()});const pe=new ResizeObserver(I);return pe.observe(a),I(),{inscription:S.lettering.choose,captionFor(t){return S.lettering.choose(O.get(t)?.caption)},copyCamera:()=>({...m,locatedId:ce}),restore({locatedId:t,...r},s){x=null,E(r),ce=t,s&&(ae={id:s,from:document.activeElement})},aim:J,pulse(){G=1,v()},key(t){if(x)return!1;if(t==="ArrowLeft")E({yaw:m.yaw-.14});else if(t==="ArrowRight")E({yaw:m.yaw+.14});else if(t==="ArrowUp")E({pitch:m.pitch+.12});else if(t==="ArrowDown")E({pitch:m.pitch-.12});else if(t==="+"||t==="=")E({distance:m.distance-.7});else if(t==="-")E({distance:m.distance+.7});else return!1;return!0},add(t,r){se=null,r&&(N.clear(),O.clear(),S.lettering.reset());for(const s of t){if(O.has(s.id))continue;S.lettering.remember(s.id,s.caption);const i=lt(s),c=i.map(o=>Math.floor(o/Ge)),g=c.join(",");N.has(g)||N.set(g,{center:c.map(o=>(o+.5)*Ge),items:[]});const n={...s,position:i,seed:.001+Se(s.id,1)*.998,alpha:0,radius:1+.38*Math.min(3.1,Math.log2(Math.max(1,s.count)))};N.get(g).items.push(n),O.set(n.id,n),x===n.id&&R&&M&&J(n.id,!0)}v()},captions(t){for(const[r,s]of t){const i=O.get(r);S.lettering.remember(r,s),i&&(i.caption=s??{})}v()},dispose(){h.abort(),w(),a.classList.remove("dream-dragging"),pe.disconnect(),S.dispose(),l.replaceChildren()}}}export{mt as createDreamSpace};

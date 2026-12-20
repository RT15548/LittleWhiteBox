import{t as ke}from"./inscription-EayxglBO.js";var Ve=`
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
`,Te="void main(){const vec2 P[3]=vec2[3](vec2(-1,-1),vec2(3,-1),vec2(-1,3));gl_Position=vec4(P[gl_VertexID],0,1);}",Be=`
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
 o=vec4(c+tint*veil,1.);}`,Oe=`
uniform sampler2D uSky;uniform float uTime,uDim;uniform vec4 uPool;uniform float uPoolOn;out vec4 o;
void main(){vec2 f=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);
 vec3 c=texture(uSky,gl_FragCoord.xy/uRes).rgb*(1.-uDim*.76);
 vec2 q=(f-uPool.xy)/max(uPool.zw,vec2(.001));float r2=dot(q,q);
 c+=uPoolOn*(vec3(.05,.07,.09)*exp(-r2*.05)+vec3(.13,.16,.18)*exp(-r2*1.6)+vec3(.26,.28,.28)*exp(-r2*16.));
 c+=(h2(f+fract(uTime)*97.)-.5)/180.;
 o=vec4(c,1);}`,Xe=`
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
}`,Ge=`
in vec3 vLight;in float vBlur;out vec4 o;
void main(){
 vec2 p=gl_PointCoord*2.-1.;
 float r=dot(p,p);
 float light=mix(exp(-4.5*r),.10*(1.-smoothstep(.12,1.,r)),vBlur);
 o=vec4(vLight*light,1.);
}`,Qe=`
layout(location=0) in vec4 aPos;layout(location=1) in vec4 aMeta;
uniform float uAperture,uFocus;
out vec2 vUV;out float vR,vCoc,vK;out vec3 vC;flat out vec4 vMeta;
void main(){vec3 s=toScreen(aPos.xyz);vC=aPos.xyz;vMeta=aMeta;
 if(s.z<.35){gl_Position=vec4(2,2,2,1);return;}
 float R=uL*aPos.w/s.z;float coc=min(uAperture*uL*abs(s.z-uFocus)/(s.z*uFocus),max(1.,R*.26));
 float S=1.18+coc/R*1.6;vec2 c=QUAD[gl_VertexID];vUV=c*S;vR=R;vCoc=coc;vK=s.z;
 gl_Position=clipAt(s.xy+c*S*R);}`,He=`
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
 o=vec4(c*atm*vMeta.w,shade);}`,Ye=`
uniform vec3 uFoot;uniform float uPH;out vec2 vT;
void main(){vec3 a=toScreen(uFoot),b=toScreen(uFoot+vec3(0,uPH,0));
 if(a.z<.4||b.z<.4){gl_Position=vec4(2,2,2,1);return;}
 vec2 c=QUAD[gl_VertexID]*.5+.5;float h=a.y-b.y;vT=vec2(c.x,1.-c.y);
 gl_Position=clipAt(vec2(a.x+(c.x-.5)*h*.5,a.y-c.y*h));}`,qe=`uniform sampler2D uTex;uniform float uA;in vec2 vT;out vec4 o;
void main(){vec4 t=texture(uTex,vT);o=vec4(t.rgb,t.a*uA);}`,We=`uniform float uTime;out vec4 o;
void main(){vec2 f=gl_FragCoord.xy,u=f/uRes-.5;u.x*=uRes.x/uRes.y;
 float v=1.-.38*smoothstep(.32,1.12,length(u*vec2(.86,1.12)));
 o=vec4(vec3(v*(1.+(h2(f+fract(uTime*7.)*311.)-.5)*.08)),1.);}`,ce=288,ve=120,pe=4,Se=4,Ee=30,ye=48,Ke=ce*.89,$e=1.76/ce,he=i=>Math.min(ye,Math.floor(ye*Ke/i)),Ze=Math.ceil(12/(Ee*$e)),at=pe*Se;var je=[0,.12,0];function Je(i){const e=i.getContext("webgl2",{alpha:!1,antialias:!1,depth:!1,powerPreference:"low-power"});if(!e)return null;const l=[];function p(h,H){if(!h)throw new Error("Dream GPU allocation failed");return l.push(()=>H.call(e,h)),h}function F(){for(const h of l.reverse())h();l.length=0,e.getExtension("WEBGL_lose_context")?.loseContext()}function E(h,H){const L=p(e.createProgram(),e.deleteProgram);for(const[x,u]of[[e.VERTEX_SHADER,h],[e.FRAGMENT_SHADER,H]]){const m=e.createShader(x);try{if(e.shaderSource(m,`#version 300 es
precision highp float;
`+Ve+u),e.compileShader(m),!e.getShaderParameter(m,e.COMPILE_STATUS))throw new Error(e.getShaderInfoLog(m));e.attachShader(L,m)}finally{e.deleteShader(m)}}if(e.linkProgram(L),!e.getProgramParameter(L,e.LINK_STATUS))throw new Error(e.getProgramInfoLog(L));const B={};for(let x=0;x<e.getProgramParameter(L,e.ACTIVE_UNIFORMS);x++){const{name:u}=e.getActiveUniform(L,x);B[u]=e.getUniformLocation(L,u)}return{p:L,u:B}}function A(h){e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,h)}function _(){const h=p(e.createTexture(),e.deleteTexture);return A(h),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),h}try{let de=function(v){const w=U.measureText(v).width;if(he(w)>=40)return{lines:[v],font:he(w)};if(he(w/2)<Ee)return null;const M=Array.from(v);let C={lines:[v],width:w,score:w};for(let S=1;S<M.length;S++){const R=M[S-1],K=M[S];if(/^[“「『（(]$/u.test(R)||/^[，。！？、；：）”」』,.!?;:)]$/u.test(K)||/[\p{L}\p{N}]/u.test(R)&&/[\p{L}\p{N}]/u.test(K)&&!/[\p{Script=Han}]/u.test(R+K))continue;const ne=[M.slice(0,S).join("").trim(),M.slice(S).join("").trim()],N=Math.max(...ne.map(k=>U.measureText(k).width)),Y=/[，。！？；：、,.!?:;]/u.test(R)?N-ye*1.2:N;he(N)>=Ee&&Y<C.score&&(C={width:N,lines:ne,score:Y})}const I=he(C.width);return I>=Ee?{lines:C.lines,font:I}:null},G=function(v,w){if(fe[v]===w)return;fe[v]=w,U.clearRect(0,0,ce,ve);const{lines:M,font:C}=de(w);q(C),M.forEach((I,S)=>U.fillText(I,ce/2,ve/2+(S-(M.length-1)/2)*(C+5))),q(ye),A(P),e.texSubImage2D(e.TEXTURE_2D,0,v%pe*ce,Math.floor(v/pe)*ve,e.RGBA,e.UNSIGNED_BYTE,z),j=!0},me=function({basis:v,length:w,scale:M,time:C,feet:I,visible:S,focus:R,dim:K,presence:ne}){j&&(A(P),e.generateMipmap(e.TEXTURE_2D),j=!1);const N=i.width,Y=i.height;function k({p:c,u:r}){return e.useProgram(c),e.uniform3fv(r.uEye,v.eye),e.uniform3fv(r.uRight,v.right),e.uniform3fv(r.uUp,v.up),e.uniform3fv(r.uFront,v.front),e.uniform2f(r.uRes,N,Y),e.uniform1f(r.uL,w*M),e.uniform1f(r.uTime,C),e.uniform1f(r.uDim,K),e.uniform1f(r.uFocus,R),r}e.bindVertexArray(Z),e.disable(e.BLEND);const le=Math.min(1,Math.sqrt(32e4/(N*Y))),t=Math.max(1,Math.round(N*le)),n=Math.max(1,Math.round(Y*le));A(H);const s=[N,Y,w*M,...v.front,...v.right];(!u||C-m>=.25||s.some((c,r)=>u[r]!==c))&&(e.bindFramebuffer(e.FRAMEBUFFER,L),(t!==B||n!==x)&&(B=t,x=n,e.texImage2D(e.TEXTURE_2D,0,e.RGBA,t,n,0,e.RGBA,e.UNSIGNED_BYTE,null),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,H,0)),e.viewport(0,0,t,n),e.uniform2f(k(h).uSkyRes,t,n),e.drawArrays(e.TRIANGLES,0,3),e.bindFramebuffer(e.FRAMEBUFFER,null),u=s,m=C),e.viewport(0,0,N,Y);let o=k(g);if(e.uniform1i(o.uSky,0),I){const c=w*M/I.z;e.uniform4f(o.uPool,I.x*M,I.y*M,c*1.65,c*.38)}e.uniform1f(o.uPoolOn,I?ne:0),e.drawArrays(e.TRIANGLES,0,3),e.enable(e.BLEND),e.blendFunc(e.ONE,e.ONE),k(ee),e.drawArrays(e.POINTS,0,5120);const a=I?S.findIndex(c=>c.screen.z<I.z):-1;for(let c=0;c<S.length;c++){const{point:r,row:d,worldRadius:V,alpha:T,cell:D,light:Q}=S[c];y.set([r[0],r[1],r[2],V,d.marked?-d.seed:d.seed,T,D,Q],c*8)}function f(c,r){c!==r&&(e.blendFunc(e.ONE,e.ONE_MINUS_SRC_ALPHA),o=k(se),e.uniform1f(o.uAperture,.085+K*.18),e.uniform3fv(o.uLight,je),e.uniform1i(o.uAtlas,0),e.uniform2f(o.uCells,pe,Se),A(P),e.bindVertexArray(te),e.bindBuffer(e.ARRAY_BUFFER,oe),e.bufferData(e.ARRAY_BUFFER,y.subarray(c*8,r*8),e.DYNAMIC_DRAW),e.drawArraysInstanced(e.TRIANGLE_STRIP,0,4,r-c))}f(0,a<0?S.length:a),e.bindVertexArray(Z),I&&(e.blendFunc(e.SRC_ALPHA,e.ONE_MINUS_SRC_ALPHA),o=k(O),e.uniform3f(o.uFoot,0,0,0),e.uniform1f(o.uPH,1.22),e.uniform1f(o.uA,ne),e.uniform1i(o.uTex,0),A(re),e.drawArrays(e.TRIANGLE_STRIP,0,4)),a>=0&&f(a,S.length),e.bindVertexArray(Z),e.blendFunc(e.DST_COLOR,e.ZERO),k(X),e.drawArrays(e.TRIANGLES,0,3)};const h=E(Te,Be),H=_(),L=p(e.createFramebuffer(),e.deleteFramebuffer);let B=0,x=0,u,m=0;const g=E(Te,Oe),se=E(Qe,He),ee=E(Xe,Ge),O=E(Ye,qe),X=E(Te,We),Z=p(e.createVertexArray(),e.deleteVertexArray),te=p(e.createVertexArray(),e.deleteVertexArray),oe=p(e.createBuffer(),e.deleteBuffer),y=new Float32Array(1280);e.bindVertexArray(te),e.bindBuffer(e.ARRAY_BUFFER,oe);for(const v of[0,1])e.enableVertexAttribArray(v),e.vertexAttribPointer(v,4,e.FLOAT,!1,32,v*16),e.vertexAttribDivisor(v,1);const P=_();e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAX_LEVEL,3);let j=!0;e.texImage2D(e.TEXTURE_2D,0,e.RGBA,ce*pe,ve*Se,0,e.RGBA,e.UNSIGNED_BYTE,null);const z=document.createElement("canvas");z.width=ce,z.height=ve;const U=z.getContext("2d"),ge=getComputedStyle(i).getPropertyValue("--dream-serifs"),q=v=>{U.font=`400 ${v}px ${ge}`};q(ye),U.fillStyle="#fff",U.textAlign="center",U.textBaseline="middle";const fe=Array(16).fill(""),W=v=>ke(v,w=>!!de(w)),re=_();return e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texImage2D(e.TEXTURE_2D,0,e.RGBA,e.RGBA,e.UNSIGNED_BYTE,et()),e.generateMipmap(e.TEXTURE_2D),{draw:me,write:G,inscription:W,dispose:F}}catch(h){throw F(),h}}function et(){const i=document.createElement("canvas");i.width=160,i.height=320;const e=i.getContext("2d");e.save(),e.scale(1,2);const l=e.createRadialGradient(80,78,8,80,78,79);l.addColorStop(0,"#96c5de58"),l.addColorStop(.55,"#8daaca24"),l.addColorStop(1,"#8393af00"),e.fillStyle=l,e.fillRect(0,0,160,160),e.restore();const p=e.createLinearGradient(0,0,0,320);p.addColorStop(0,"#9baac4"),p.addColorStop(.32,"#475667"),p.addColorStop(.68,"#62747c"),p.addColorStop(1,"#ccdfdb"),e.lineJoin="round",e.lineCap="round",e.strokeStyle=p,e.lineWidth=2.6,e.fillStyle="#030508";function F(E){const A=new Path2D(E);e.fill(A),e.stroke(A)}return F(`M55 183 L104 183 Q101 243 100 297 L100 306
        Q110 312 105 316 L84 316 L84 298 L80 222
        L72 264 L66 304 L65 313 L44 313 Q42 309 50 304 L52 288 Z`),F(`M65 56 Q62 67 56 71 C45 77 46 96 42 114
        L32 162 Q30 168 37 170 L37 180 Q40 186 45 180 L52 153
        Q50 187 39 206 Q68 216 86 212 L91 205 L92 213 L111 211
        Q106 177 108 148 L113 177 Q118 184 122 178 L122 168 Q129 167 126 159
        L118 102 C116 83 113 76 102 70 Q95 65 94 56 Z`),e.fillStyle="#080e17",F(`M60 61 C59 48 51 44 54 27 Q57 5 82 6 C100 7 109 21 106 39
        Q104 52 101 59 L106 66 Q103 82 80 94 Q61 85 55 69 Z`),e.strokeStyle="#7c9db5",F(`M102 57 Q86 70 60 61 C42 58 36 79 12 74
        L17 80 L9 84 C31 91 43 73 60 76 Q88 82 106 66 Z`),e.strokeStyle="#46596b99",e.stroke(new Path2D("M56 103 Q56 141 49 167 M105 99 Q104 130 111 165 M62 163 L51 204 M98 176 L102 205 M78 11 Q92 29 85 53")),i}var{sin:J,cos:$,atan2:Ae,hypot:ae}=Math,xe=(i,e,l)=>Math.max(e,Math.min(l,i)),be=1.12,tt=[0,be,0],we={yaw:0,pitch:.22,distance:9,zoom:1,focus:14,dx:0,dy:0,dz:0},ue=(i,e,l)=>{const p=xe((l-i)/(e-i),0,1);return p*p*(3-2*p)},_e=(i,e)=>i[0]*e[0]+i[1]*e[1]+i[2]*e[2],Le=(i,e)=>[i[0]-e[0],i[1]-e[1],i[2]-e[2]],ot=i=>.21*ue(0,7,i);function Ie(i,e){return[J(i)*$(e),J(e),$(i)*$(e)]}function De({yaw:i,pitch:e,distance:l,dx:p,dy:F,dz:E}){const[A,_,h]=Ie(i,e-ot(l));return[p-l*A,be+F-l*_,E-l*h]}var rt=[[-.42,.36,6.9],[.45,.64,8.6],[.04,.9,12],[-.65,.51,18],[.61,.1,22],[1.02,.72,14],[-1.27,.28,10],[.11,1.28,12],[-.95,1.23,16],[1.61,.52,9],[-1.92,.4,8],[2.47,.48,8],[-2.52,.68,11],[3.02,.35,11],[-.12,.36,34],[.15,.15,42],[-.38,.09,54],[.39,.5,65]],Fe=10;function Me(i,e){let l=(2166136261^Math.imul(e,1597334677))>>>0;for(let p=0;p<i.length;p++)l=Math.imul(l^i.charCodeAt(p),16777619);return l^=l>>>16,l=Math.imul(l,2146121005),l^=l>>>15,(l>>>0)/2**32}function nt(i){const[e,l,p]=rt[i.slot]??[Me(i.id,3)*Math.PI*2,-.18+Me(i.id,7)**.8*1.66,12+70*Me(i.id,5)**.68];return Ie(e,l).map((F,E)=>tt[E]+p*F)}function ct({stage:i,canvas:e,hits:l,onRead:p,onLoss:F}){const E=Je(e);if(!E)return null;const A=new AbortController,_=(t,n,s,o)=>t.addEventListener(n,s,{...o,signal:A.signal}),h=matchMedia("(prefers-reduced-motion: reduce)"),H=new Map,L=new Map,B=[],x={...we},u={...we};let m=0,g=0,se=1,ee=1,O=1;const X=new Map;let Z=0,te,oe=0,y=null,P,j=!1,z=0,U=0,ge,q,fe,W=!1,re,de=0;for(let t=0;t<16;t++){const n=document.createElement("button");n.type="button",n.hidden=!0,n.className="dream-hit",n.onclick=s=>{const o=n.dataset.memory;o&&!y&&(s.detail===0||!j&&fe===o)&&p(o)},n.onfocus=G,n.onblur=G,l.append(n),B.push(n)}function G(){!Z&&!A.signal.aborted&&!document.hidden&&(Z=requestAnimationFrame(S))}function me(){cancelAnimationFrame(Z),Z=0,te=void 0}function v(){re=null,m=i.clientWidth,g=i.clientHeight,se=Math.min(devicePixelRatio||1,1.5,Math.sqrt(125e4/Math.max(1,m*g))),e.width=Math.max(1,Math.round(m*se)),e.height=Math.max(1,Math.round(g*se)),ee=m<580?Math.max(m*.93,g*.51):Math.min(m*.64,g*.86),y&&m&&g&&K(y),G()}function w(){const{yaw:t,pitch:n}=x;return{eye:De(x),right:[$(t),0,-J(t)],up:[-J(t)*J(n),$(n),-$(t)*J(n)],front:Ie(t,n)}}function M(t,n,s=0){const o=Le(t,n.eye),a=_e(o,n.front);if(a+s<.35)return null;const f=_e(o,n.right),c=_e(o,n.up);return s&&(Math.abs(f)-s>(a+s)*(m/2+12)/O||Math.abs(c)-s>(a+s)*(g/2+12)/O)||a<.35?null:{x:m/2+O*f/a,y:g/2-O*c/a,z:a}}function C(t){const n=[],s=h.matches?0:1;function o(r){const d=oe+r.seed*19,[V,T,D]=r.position,Q=[V+.08*s*J(d*.19),T+.13*s*J(d*.23),D+.08*s*$(d*.15)],b=M(Q,t,r.radius+.3);if(!b)return;const Re=y===r.id,Pe=Re?1:ue(1.65,3.1,b.z/r.radius);if(!Pe)return;const ze=1-ue(.17,.46,ae(b.x/m-.5,b.y/g-.45)),ie=O*r.radius/b.z,Ue=ie*b.z/O;if(b.x<-ie*1.3||b.x>m+ie*1.3||b.y<-ie*1.3||b.y>g+ie*1.3||ie<2.3&&!Re)return;const Ce=Re?1/0:ie*(r.marked?1.3:1)*(1+ze),Ne=Pe*(1-z*.82)*(r.marked?1+U*.5:1);n.push({row:r,point:Q,screen:b,radius:ie,worldRadius:Ue,rank:Ce,gaze:ze,cell:-1,alpha:0,light:Re?1:Ne})}const a=!W||!re||oe>=de;if(a){for(const{center:r,items:d}of L.values())if(!(!M(r,t,11)&&ae(...Le(r,t.eye))>14))for(const V of d)o(V)}else for(const r of re)o(r);n.sort((r,d)=>d.rank-r.rank),W&&a&&(re=n.slice(0,192).map(r=>r.row),de=oe+.4);let f=0,c=0;for(const r of n){if(c===160||f>=.85)break;r.row.marked||(r.light*=1-ue(.35,.85,f)),f+=Math.min(.016,Math.PI*r.radius**2/(m*g)),c++}return n.length=c,n}function I(t){const n=[];for(const o of t){const{screen:a,row:f}=o,c=f.id===y,r=Ze+(f.radius-1)*16,d=Math.max(o.radius,r),V=Math.min(a.x,m-a.x),T=!(a.y<62+d&&V<92+d)&&V>=d+4&&Math.min(a.y,g-a.y)>=d+4,D=n.some(Q=>ae(a.x-Q.screen.x,a.y-Q.screen.y)<(d+Q.radius)*.98);if(!c&&(y||!T||D||n.length>=16||o.light<.2||a.z>34&&o.gaze<.65)){o.worldRadius=Math.min(8,o.radius*.45)*a.z/O;continue}o.radius=d,o.worldRadius=d*a.z/O,o.light=Math.max(.86,o.light),o.alpha=1,n.push(o)}const s=new Set;for(const o of n){const a=o.row.id,f=B.findIndex((c,r)=>!s.has(r)&&c.dataset.memory===a);f<0||(o.cell=f,s.add(f))}for(const o of n){o.cell<0&&(o.cell=B.findIndex((V,T)=>!s.has(T)),s.add(o.cell));const a=B[o.cell],{screen:f,radius:c,row:r}=o;a.dataset.memory!==r.id&&(a.dataset.memory=r.id),r.inscription??=E.inscription(r.caption),E.write(o.cell,r.inscription),a.getAttribute("aria-label")!==r.inscription&&a.setAttribute("aria-label",r.inscription),a.hidden!==!!y&&(a.hidden=!!y);const d=Math.round(Math.min(430,c*1.89));a.style.width!==d+"px"&&(a.style.width=a.style.height=d+"px"),a.style.transform=`translate(${Math.round(f.x-d/2)}px,${Math.round(f.y-d/2)}px)`}for(const[o,a]of B.entries())s.has(o)||!a.dataset.memory||(a.hidden=!0,delete a.dataset.memory);q&&z<.02&&(q.from===document.activeElement&&B.find(o=>o.dataset.memory===q.id&&!o.hidden)?.focus({preventScroll:!0}),q=null)}function S(t){if(Z=0,A.signal.aborted||document.hidden||!m||!g)return;if(W&&!h.matches&&t-te<32)return G();const n=Math.min(.05,(t-(te??t-16))/1e3);te=t,h.matches||(oe+=n);const s=h.matches?1:1-Math.exp(-n*(P&&j?24:7));W=!0;for(const T of Object.keys(x)){const D=u[T]-x[T];h.matches||Math.abs(D)<1e-5?x[T]=u[T]:(W=!1,x[T]+=D*s)}const o=y?1:0;z+=(o-z)*s,Math.abs(o-z)<.001?z=o:W=!1,U=h.matches?0:Math.max(0,U-n*.8);const a=Math.min(ee,m*.71,g*.76),f=(1-ue(0,8,x.distance))*(1-z);O=(ee+(a-ee)*f)*x.zoom;const c=w(),r=C(c);I(r),r.sort((T,D)=>D.screen.z-T.screen.z);const d=ue(.7,3.3,x.distance)*(1-z),V=d>.001?M([0,0,0],c):null;E.draw({basis:c,length:O,scale:se,time:oe,feet:V,visible:r,focus:x.focus,dim:z,presence:d}),!h.matches&&!(y&&W)?G():te=void 0}function R(t){W=!1,re=null,q=null,Object.assign(u,t),u.pitch=xe(u.pitch,-.65,1.5),u.distance=xe(u.distance,0,16),t.distance!=null&&t.focus==null&&(u.focus=u.distance+6),G()}function K(t){const n=H.get(t);if(!n)return;y||(ge=De(x));const s=ge,[o,a,f]=Le(n.position,s),c=ae(o,a,f),r=Ae(a,ae(o,f)),d=Ae(o,f),V=x.yaw+Ae(J(d-x.yaw),$(d-x.yaw));y=t;const T=.23*Math.min(m,g)*c/(ee*n.radius),D=Math.min(4,Math.sqrt(T)),Q=Math.atan(.18*g/(ee*D)),b=1-D/(T*$(Q));R({yaw:V,pitch:r-Q,distance:0,zoom:D,focus:c*(1-b)*$(Q),dx:s[0]+b*o,dy:s[1]-be+b*a,dz:s[2]+b*f})}function ne(){const[t,n]=X.values();return Math.max(1,ae(t.x-n.x,t.y-n.y))}function N(){const[t]=X.values();P={...t,yaw:u.yaw,pitch:u.pitch}}function Y(){j=!0;for(const t of X.keys())i.setPointerCapture(t);i.classList.add("dream-dragging")}_(i,"pointerdown",t=>{y||t.button!==0||X.size>=2||(X.set(t.pointerId,{x:t.clientX,y:t.clientY}),X.size===1?(fe=t.target.dataset.memory,j=!1,N()):(Y(),P={span:ne(),distance:u.distance}))}),_(i,"pointermove",t=>{const n=X.get(t.pointerId);if(!n||y)return;if(n.x=t.clientX,n.y=t.clientY,X.size===2){R({distance:P.distance-Math.log2(ne()/P.span)*we.distance});return}const s=n.x-P.x,o=n.y-P.y;if(!j){if(ae(s,o)<6)return;Y()}const a=xe(Math.PI/m,.0035,.009);R({yaw:P.yaw-s*a,pitch:P.pitch+o*.004})});const k=t=>{if(X.delete(t.pointerId)){if(X.size)return N();P=null,i.classList.remove("dream-dragging")}};_(window,"pointerup",k,{capture:!0}),_(window,"pointercancel",k,{capture:!0}),_(i,"pointerleave",t=>{i.hasPointerCapture(t.pointerId)||k(t)}),_(i,"lostpointercapture",t=>{t.target===i&&k(t)}),_(i,"wheel",t=>{if(!y)if(t.preventDefault(),Math.abs(t.deltaX)>Math.abs(t.deltaY))R({yaw:u.yaw+t.deltaX*.004});else{const n=t.deltaMode===0?t.deltaY:t.deltaY*32;R({distance:u.distance+xe(n*(t.ctrlKey?.07:.01),-2,2)})}},{passive:!1}),_(document,"visibilitychange",()=>document.hidden?me():G()),_(h,"change",G),_(e,"webglcontextlost",t=>{t.preventDefault(),A.abort(),le.disconnect(),me(),F()});const le=new ResizeObserver(v);return le.observe(i),v(),{copyCamera:()=>({...u}),restore(t,n){y=null,R(t),n&&(q={id:n,from:document.activeElement})},aim:K,pulse(){U=1,G()},key(t){if(y)return!1;if(t==="ArrowLeft")R({yaw:u.yaw-.14});else if(t==="ArrowRight")R({yaw:u.yaw+.14});else if(t==="ArrowUp")R({pitch:u.pitch+.12});else if(t==="ArrowDown")R({pitch:u.pitch-.12});else if(t==="+"||t==="=")R({distance:u.distance-.7});else if(t==="-")R({distance:u.distance+.7});else return!1;return!0},add(t,n){re=null,n&&(L.clear(),H.clear());for(const s of t){if(!s.caption||H.has(s.id))continue;const o=nt(s),a=o.map(r=>Math.floor(r/Fe)),f=a.join(",");L.has(f)||L.set(f,{center:a.map(r=>(r+.5)*Fe),items:[]});const c={...s,position:o,seed:.001+Me(s.id,1)*.998,radius:1+.38*Math.min(3.1,Math.log2(Math.max(1,s.count)))};L.get(f).items.push(c),H.set(c.id,c),y===c.id&&m&&g&&K(c.id)}G()},dispose(){A.abort(),me(),i.classList.remove("dream-dragging"),le.disconnect(),E.dispose(),l.replaceChildren()}}}export{ct as createDreamSpace};

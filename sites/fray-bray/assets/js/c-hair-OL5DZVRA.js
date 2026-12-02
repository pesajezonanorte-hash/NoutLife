import"./c-chunk-SST2J3QL.js";var lt=`#version 300 es
in vec2 a_base;      // x = position along the strand (0 root .. 1 tip), y = side of the ribbon (-1..1)
in vec3 a_root;
in vec3 a_normal;
in vec4 a_rand;      // x reveal threshold, y length, z tone, w phase
uniform mat4 u_viewProj;
uniform vec3 u_cam;
uniform float u_time, u_density, u_width;
uniform vec4 u_comb; // xyz comb point on the scalp, w strength
out float v_t;
out vec3 v_tan, v_pos;
out vec4 v_rand;
void main() {
  float t = a_base.x;
  float grow = smoothstep(a_rand.x, a_rand.x + 0.07, u_density);
  float len = mix(0.26, 0.6, a_rand.y) * (0.25 + 0.75 * grow);
  vec3 n = a_normal;
  // combed towards the right and back, with a slow breeze
  vec3 lean = normalize(vec3(0.62, -0.05, -0.3));
  float w = sin(u_time * 0.8 + a_root.x * 2.1 + a_rand.w * 6.2831) * 0.6 + sin(u_time * 1.6 + a_root.z * 3.3) * 0.25;
  vec3 wind = vec3(w * 0.16, 0.0, w * 0.05);
  vec3 dc = a_root - u_comb.xyz;
  float infl = u_comb.w * exp(-dot(dc, dc) * 9.0);
  vec3 comb = (dc - n * dot(dc, n));
  comb = comb / (length(comb) + 1e-4) * infl * 1.1;
  vec3 bend = lean * 0.6 + wind + comb;
  vec3 p = a_root + n * (len * t * 0.92) + bend * (len * t * t);
  vec3 tan = normalize(n * len * 0.92 + bend * (2.0 * len * t));
  vec3 side = normalize(cross(tan, normalize(u_cam - p)));
  float width = u_width * (1.0 - t * 0.82) * (0.65 + a_rand.z * 0.6);
  // hidden strands collapse to nothing
  width *= step(0.001, grow);
  p += side * a_base.y * width;
  v_t = t; v_tan = tan; v_pos = p; v_rand = a_rand;
  gl_Position = u_viewProj * vec4(p, 1.0);
}`,ht=`#version 300 es
precision highp float;
in float v_t;
in vec3 v_tan, v_pos;
in vec4 v_rand;
uniform vec3 u_cam, u_key, u_back;
out vec4 o;
void main() {
  vec3 T = normalize(v_tan);
  vec3 V = normalize(u_cam - v_pos);
  vec3 L = normalize(u_key);
  float tl = dot(T, L);
  float diff = sqrt(max(0.0, 1.0 - tl * tl));
  vec3 H = normalize(L + V);
  float th = dot(T, H);
  float spec = pow(sqrt(max(0.0, 1.0 - th * th)), 90.0);
  // second, warmer and wider highlight shifted along the strand (Marschner-ish TRT)
  vec3 H2 = normalize(L + V + T * 0.25);
  float th2 = dot(T, H2);
  float spec2 = pow(sqrt(max(0.0, 1.0 - th2 * th2)), 24.0);
  float back = pow(max(0.0, dot(-V, normalize(u_back))), 3.0);
  vec3 root = vec3(0.045, 0.03, 0.024);
  vec3 tip = mix(vec3(0.17, 0.105, 0.065), vec3(0.29, 0.18, 0.105), v_rand.z);
  vec3 base = mix(root, tip, smoothstep(0.05, 1.0, v_t));
  vec3 col = base * (0.22 + 0.78 * diff)
    + vec3(1.0, 0.86, 0.68) * spec * (0.18 + 0.42 * v_t)
    + vec3(0.85, 0.52, 0.28) * spec2 * 0.24 * v_t
    + vec3(1.0, 0.7, 0.45) * back * v_t * 0.38;
  o = vec4(col, 1.0);
}`,pt=`#version 300 es
in vec3 a_pos;
uniform mat4 u_viewProj;
out vec3 v_n, v_p;
uniform vec3 u_center;
void main() { v_n = normalize(a_pos - u_center); v_p = a_pos; gl_Position = u_viewProj * vec4(a_pos, 1.0); }`,bt=`#version 300 es
precision highp float;
in vec3 v_n, v_p;
uniform vec3 u_cam, u_key;
out vec4 o;
void main() {
  vec3 N = normalize(v_n);
  vec3 V = normalize(u_cam - v_p);
  float d = max(0.0, dot(N, normalize(u_key)));
  float rim = pow(1.0 - max(0.0, dot(N, V)), 3.0);
  vec3 col = vec3(0.16, 0.115, 0.095) * (0.35 + 0.65 * d) + vec3(0.55, 0.36, 0.24) * rim * 0.35;
  o = vec4(col, 1.0);
}`;function wt(t,o,e,i){let c=1/Math.tan(t/2),u=1/(e-i);return[c/o,0,0,0,0,c,0,0,0,0,(i+e)*u,-1,0,0,2*i*e*u,0]}function At(t,o,e=[0,1,0]){let i=Y(G(t,o)),c=Y(at(e,i)),u=at(i,c);return[c[0],u[0],i[0],0,c[1],u[1],i[1],0,c[2],u[2],i[2],0,-x(c,t),-x(u,t),-x(i,t),1]}function Rt(t,o){let e=new Array(16).fill(0);for(let i=0;i<4;i++)for(let c=0;c<4;c++)for(let u=0;u<4;u++)e[i*4+c]+=t[u*4+c]*o[i*4+u];return e}function gt(t){let o=new Array(16);o[0]=t[5]*t[10]*t[15]-t[5]*t[11]*t[14]-t[9]*t[6]*t[15]+t[9]*t[7]*t[14]+t[13]*t[6]*t[11]-t[13]*t[7]*t[10],o[4]=-t[4]*t[10]*t[15]+t[4]*t[11]*t[14]+t[8]*t[6]*t[15]-t[8]*t[7]*t[14]-t[12]*t[6]*t[11]+t[12]*t[7]*t[10],o[8]=t[4]*t[9]*t[15]-t[4]*t[11]*t[13]-t[8]*t[5]*t[15]+t[8]*t[7]*t[13]+t[12]*t[5]*t[11]-t[12]*t[7]*t[9],o[12]=-t[4]*t[9]*t[14]+t[4]*t[10]*t[13]+t[8]*t[5]*t[14]-t[8]*t[6]*t[13]-t[12]*t[5]*t[10]+t[12]*t[6]*t[9],o[1]=-t[1]*t[10]*t[15]+t[1]*t[11]*t[14]+t[9]*t[2]*t[15]-t[9]*t[3]*t[14]-t[13]*t[2]*t[11]+t[13]*t[3]*t[10],o[5]=t[0]*t[10]*t[15]-t[0]*t[11]*t[14]-t[8]*t[2]*t[15]+t[8]*t[3]*t[14]+t[12]*t[2]*t[11]-t[12]*t[3]*t[10],o[9]=-t[0]*t[9]*t[15]+t[0]*t[11]*t[13]+t[8]*t[1]*t[15]-t[8]*t[3]*t[13]-t[12]*t[1]*t[11]+t[12]*t[3]*t[9],o[13]=t[0]*t[9]*t[14]-t[0]*t[10]*t[13]-t[8]*t[1]*t[14]+t[8]*t[2]*t[13]+t[12]*t[1]*t[10]-t[12]*t[2]*t[9],o[2]=t[1]*t[6]*t[15]-t[1]*t[7]*t[14]-t[5]*t[2]*t[15]+t[5]*t[3]*t[14]+t[13]*t[2]*t[7]-t[13]*t[3]*t[6],o[6]=-t[0]*t[6]*t[15]+t[0]*t[7]*t[14]+t[4]*t[2]*t[15]-t[4]*t[3]*t[14]-t[12]*t[2]*t[7]+t[12]*t[3]*t[6],o[10]=t[0]*t[5]*t[15]-t[0]*t[7]*t[13]-t[4]*t[1]*t[15]+t[4]*t[3]*t[13]+t[12]*t[1]*t[7]-t[12]*t[3]*t[5],o[14]=-t[0]*t[5]*t[14]+t[0]*t[6]*t[13]+t[4]*t[1]*t[14]-t[4]*t[2]*t[13]-t[12]*t[1]*t[6]+t[12]*t[2]*t[5],o[3]=-t[1]*t[6]*t[11]+t[1]*t[7]*t[10]+t[5]*t[2]*t[11]-t[5]*t[3]*t[10]-t[9]*t[2]*t[7]+t[9]*t[3]*t[6],o[7]=t[0]*t[6]*t[11]-t[0]*t[7]*t[10]-t[4]*t[2]*t[11]+t[4]*t[3]*t[10]+t[8]*t[2]*t[7]-t[8]*t[3]*t[6],o[11]=-t[0]*t[5]*t[11]+t[0]*t[7]*t[9]+t[4]*t[1]*t[11]-t[4]*t[3]*t[9]-t[8]*t[1]*t[7]+t[8]*t[3]*t[5],o[15]=t[0]*t[5]*t[10]-t[0]*t[6]*t[9]-t[4]*t[1]*t[10]+t[4]*t[2]*t[9]+t[8]*t[1]*t[6]-t[8]*t[2]*t[5];let e=t[0]*o[0]+t[1]*o[4]+t[2]*o[8]+t[3]*o[12];return o.map(i=>i/e)}var G=(t,o)=>[t[0]-o[0],t[1]-o[1],t[2]-o[2]],x=(t,o)=>t[0]*o[0]+t[1]*o[1]+t[2]*o[2],at=(t,o)=>[t[1]*o[2]-t[2]*o[1],t[2]*o[0]-t[0]*o[2],t[0]*o[1]-t[1]*o[0]],Y=t=>{let o=Math.hypot(...t)||1;return[t[0]/o,t[1]/o,t[2]/o]};function it(t,o,e){let i=t.createProgram();for(let[c,u]of[[t.VERTEX_SHADER,o],[t.FRAGMENT_SHADER,e]]){let d=t.createShader(c);if(t.shaderSource(d,u),t.compileShader(d),!t.getShaderParameter(d,t.COMPILE_STATUS))throw new Error(t.getShaderInfoLog(d));t.attachShader(i,d)}if(t.linkProgram(i),!t.getProgramParameter(i,t.LINK_STATUS))throw new Error(t.getProgramInfoLog(i));return i}function yt(t,{density:o=1}={}){let e=t.getContext("webgl2",{antialias:!0,alpha:!0,premultipliedAlpha:!0,powerPreference:"high-performance"});if(!e)throw new Error("no webgl2");let i=matchMedia("(pointer: coarse)").matches,c=i?7e3:13e3,u=7,d=[0,-3.32,-.5],h=2.62,O=[],L=[];for(let n=0;n<=u;n++)O.push(n/u,-1,n/u,1);for(let n=0;n<u;n++){let r=n*2;L.push(r,r+1,r+2,r+1,r+3,r+2)}let q=new Float32Array(c*3),W=new Float32Array(c*3),K=new Float32Array(c*4),z=1,A=()=>(z=z*16807%2147483647,(z-1)/2147483646);for(let n=0;n<c;n++){let r;do{let v=A(),s=A(),_=Math.acos(1-v*(1-Math.cos(1))),b=s*Math.PI*2;r=[Math.sin(_)*Math.cos(b),Math.cos(_),Math.sin(_)*Math.sin(b)]}while(r[2]<-.35);q.set([d[0]+r[0]*h,d[1]+r[1]*h,d[2]+r[2]*h],n*3),W.set(r,n*3),K.set([A()*.93,A(),A(),A()],n*4)}let f=it(e,lt,ht),R=it(e,pt,bt),X=e.createVertexArray();e.bindVertexArray(X);let M=(n,r,v,s=0)=>{let _=e.createBuffer();e.bindBuffer(e.ARRAY_BUFFER,_),e.bufferData(e.ARRAY_BUFFER,n,e.STATIC_DRAW),e.enableVertexAttribArray(r),e.vertexAttribPointer(r,v,e.FLOAT,!1,0,0),e.vertexAttribDivisor(r,s)};M(new Float32Array(O),e.getAttribLocation(f,"a_base"),2),M(q,e.getAttribLocation(f,"a_root"),3,1),M(W,e.getAttribLocation(f,"a_normal"),3,1),M(K,e.getAttribLocation(f,"a_rand"),4,1);let ct=e.createBuffer();e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,ct),e.bufferData(e.ELEMENT_ARRAY_BUFFER,new Uint16Array(L),e.STATIC_DRAW);let J=[],I=[],k=40,E=96;for(let n=0;n<=k;n++){let r=n/k*1.35;for(let v=0;v<=E;v++){let s=v/E*Math.PI*2;J.push(d[0]+h*.995*Math.sin(r)*Math.cos(s),d[1]+h*.995*Math.cos(r),d[2]+h*.995*Math.sin(r)*Math.sin(s))}}for(let n=0;n<k;n++)for(let r=0;r<E;r++){let v=n*(E+1)+r,s=v+E+1;I.push(v,s,v+1,s,s+1,v+1)}let Q=e.createVertexArray();e.bindVertexArray(Q);let st=e.createBuffer();e.bindBuffer(e.ARRAY_BUFFER,st),e.bufferData(e.ARRAY_BUFFER,new Float32Array(J),e.STATIC_DRAW);let Z=e.getAttribLocation(R,"a_pos");e.enableVertexAttribArray(Z),e.vertexAttribPointer(Z,3,e.FLOAT,!1,0,0);let ut=e.createBuffer();e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,ut),e.bufferData(e.ELEMENT_ARRAY_BUFFER,new Uint16Array(I),e.STATIC_DRAW),e.bindVertexArray(null);let l=(n,r)=>e.getUniformLocation(n,r),p={vp:l(f,"u_viewProj"),cam:l(f,"u_cam"),time:l(f,"u_time"),density:l(f,"u_density"),width:l(f,"u_width"),comb:l(f,"u_comb"),key:l(f,"u_key"),back:l(f,"u_back")},P={vp:l(R,"u_viewProj"),cam:l(R,"u_cam"),key:l(R,"u_key"),center:l(R,"u_center")},a={density:o,target:o,comb:[0,0,0,0],combTarget:0,eye:[0,.05,3.3],viewProj:null,inv:null},$=[-.5,.9,.7],vt=[.2,.35,-1];function m(){let n=Math.min(window.devicePixelRatio||1,i?1.25:1.5),r=t.clientWidth||1,v=t.clientHeight||1;t.width=Math.round(r*n),t.height=Math.round(v*n),e.viewport(0,0,t.width,t.height);let s=r/v,_=s>1.15,b=s<1?3.4+(1-s)*3.4:3.3;a.eye=_?[-.5,.18,b]:[0,.32+(s<1?(1-s)*.5:0),b];let w=_?[-.98,-.3,0]:[0,.08+(s<1?(1-s)*.5:0),0],N=wt(34*Math.PI/180,s,.1,30),g=At(a.eye,w);a.viewProj=Rt(N,g),a.inv=gt(a.viewProj)}let tt=new ResizeObserver(m);tt.observe(t),m();function dt(n){let r=t.getBoundingClientRect(),v=(n.clientX-r.left)/r.width*2-1,s=-((n.clientY-r.top)/r.height)*2+1,_=a.inv,b=_t=>{let F=[v,s,_t,1],y=[0,1,2,3].map(S=>_[S]*F[0]+_[4+S]*F[1]+_[8+S]*F[2]+_[12+S]*F[3]);return[y[0]/y[3],y[1]/y[3],y[2]/y[3]]},w=b(-1),N=b(1),g=Y(G(N,w)),H=G(w,d),j=x(H,g),ft=x(H,H)-h*h,rt=j*j-ft;if(rt<0){a.combTarget=0;return}let C=-j-Math.sqrt(rt);a.comb[0]=w[0]+g[0]*C,a.comb[1]=w[1]+g[1]*C,a.comb[2]=w[2]+g[2]*C,a.combTarget=1}t.addEventListener("pointermove",dt),t.addEventListener("pointerleave",()=>{a.combTarget=0}),e.enable(e.DEPTH_TEST),e.clearColor(0,0,0,0);let T=0,B=!0,D=performance.now(),et=0;function ot(){e.clear(e.COLOR_BUFFER_BIT|e.DEPTH_BUFFER_BIT),e.useProgram(R),e.uniformMatrix4fv(P.vp,!1,a.viewProj),e.uniform3fv(P.cam,a.eye),e.uniform3fv(P.key,$),e.uniform3fv(P.center,d),e.bindVertexArray(Q),e.drawElements(e.TRIANGLES,I.length,e.UNSIGNED_SHORT,0),e.useProgram(f),e.uniformMatrix4fv(p.vp,!1,a.viewProj),e.uniform3fv(p.cam,a.eye),e.uniform3fv(p.key,$),e.uniform3fv(p.back,vt),e.uniform1f(p.time,et),e.uniform1f(p.density,a.density),e.uniform1f(p.width,(i?.0042:.0034)*(t.height<700?1.25:1)),e.uniform4fv(p.comb,a.comb),e.bindVertexArray(X),e.drawElementsInstanced(e.TRIANGLES,L.length,e.UNSIGNED_SHORT,0,c)}function nt(n){T=requestAnimationFrame(nt);let r=Math.max(0,Math.min(.05,(n-D)/1e3));D=n,et+=r,a.density+=(a.target-a.density)*Math.min(1,r*6),a.comb[3]+=(a.combTarget-a.comb[3])*Math.min(1,r*(a.combTarget?5:1.5)),ot()}let U=()=>{!T&&B&&!document.hidden&&(D=performance.now(),T=requestAnimationFrame(nt))},V=()=>{cancelAnimationFrame(T),T=0};return new IntersectionObserver(([n])=>{B=n.isIntersecting,B?U():V()}).observe(t),document.addEventListener("visibilitychange",()=>document.hidden?V():U()),ot(),U(),{setDensity(n){a.target=Math.max(0,Math.min(1,n))},jumpDensity(n){a.target=a.density=n},dispose(){V(),tt.disconnect()}}}export{yt as mountHair};

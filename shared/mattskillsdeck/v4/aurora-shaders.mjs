// Compile the same scalar projection for WebGL 2. The JS expression block
// remains the renderer for the standalone motion study and the CPU fallback.
import { ensembleAttributes } from './aurora-geometry.mjs'
export function vertexFor(source){
  const fields=ensembleAttributes.map((a,i)=>`layout(location=${i}) in ${a.length===1?'float':'vec'+a.length} attr${i};`).join('\n')
  const vars=ensembleAttributes.flatMap((a,i)=>a.map((name,j)=>`float n_${name}=attr${i}${a.length===1?'':'.'+'xyzw'[j]};`)).join('\n  ')
  const block=source.split('// BEGIN FLIGHT')[1].split('// END FLIGHT')[0].trim()
  const body=block.split('\n').map(line=>line.trim()).filter(s=>s&&!s.startsWith('//'))
    .map(s=>s.replace(/^(const|let) /,'float ').replace(/\bn\./g,'n_')
      .replace(/(?<![\w.])(\d+)(?![\w.])/g,'$1.0')+(/[{}]$/.test(s)?'':';')).join('\n  ')
  return `#version 300 es
precision highp float;
${fields}
uniform vec2 viewport, shift, morphState;
uniform vec4 dims, clockInfo;
uniform vec3 pointer;
uniform float scale;
out vec2 centre, motion;
out float diameter;
out vec4 ink;
float unit(float x){return clamp(x,0.,1.);}
float ease(float a,float b,float x){float t=unit((x-a)/(b-a));return t*t*(3.-2.*t);}
vec2 projectPoint(float tm,float spread,out float rad,out vec4 color){
  float stepX=dims.x,stepY=dims.y,R=dims.z,S=dims.w,dot=shift.x,offset=shift.y;
  float morph=unit(morphState.x+(tm-clockInfo.x)*morphState.y);
  float hold=clockInfo.z,mono=clockInfo.w,hx=pointer.x,hy=pointer.y,pressure=pointer.z;
  ${vars}
  ${body}
  rad=d;
  color=vec4(red,green,blue,alpha);
  return vec2(X,-Y);
}
uniform float velocity;
void main(){
  float radius,oldRadius;
  vec4 prev;
  float shutter=.007;
  vec2 past=projectPoint(clockInfo.x-shutter,unit(clockInfo.y-shutter*velocity),oldRadius,prev);
  vec2 pos=projectPoint(clockInfo.x,clockInfo.y,radius,ink);
  motion=(pos-past)*scale;
  centre=viewport*.5+pos*scale;
  float reach=radius*scale;
  diameter=2.*reach;
  ink.a/=1.+.12*length(motion)/(reach+.01);
  gl_Position=vec4(2.*centre/viewport-1.,0.,1.);
  gl_PointSize=ceil(diameter+max(abs(motion.x),abs(motion.y))+2.);
}`
}
export const fragmentForTeam=`#version 300 es
precision highp float;
in vec2 centre, motion;
in float diameter;
in vec4 ink;
out vec4 color;
void main(){
  vec2 d=gl_FragCoord.xy-centre;
  float u=clamp(dot(d,motion)/(.0001+dot(motion,motion)),-.5,.5);
  float delta=.5*diameter-length(d-u*motion);
  color=vec4(ink.rgb,ink.a*smoothstep(-.55,.55,delta));
}`

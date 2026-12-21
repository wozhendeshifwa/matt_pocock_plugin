/* B · One continuous point field. These identities are shapes, never status codes.
   A resting agent stays recognisable when colour and animation are removed. */
const identities=[
  ['Atlas','双轨','两层偏心曲面交替翻转'],
  ['Lyra','五叶','花瓣依次舒展'],
  ['Vega','折晶','叠起的方形晶面交替折转'],
  ['Helix','双螺旋','两股螺线绕轴交错'],
  ['Sol','经纬','经纬线绕倾斜的轴旋转'],
  ['Mira','无穷','两环在交点前后穿行'],
  ['Nova','弧扇','扇形曲面沿弧线逐层铺开'],
  ['Echo','和声','平行波面错相起伏'],
  ['Axis','方界','空心立方体绕竖轴摆动'],
  ['Iris','涡眼','七条渐开线向心旋转'],
  ['Flux','三叶结','一条绳沿三处交点翻转'],
  ['Halo','星环','薄环沿球体斜轴进动'],
  ['Kite','对翼','两片鞍面沿中轴开合'],
  ['Pulse','螺湾','螺线由内向外逐步放宽'],
  ['Prism','棱镜','三组折带沿三角轮廓追逐'],
  ['Tide','沙漏','上下两束直纹逆向扭转']
]
// The centre is a single pleated annulus in 3D. Its surface coordinates
// also label the strips that migrate to the individual agents.
function seedCore(multiplier=1){
  let seed=0x3b5271c
  function rand(){seed=Math.imul(1664525,seed)+1013904223>>>0;return seed/4294967296}
  const nodes=[],count=21600*multiplier
  for(let i=0;i<count;i++){
    const sigma=rand(),wisp=rand()**57,r=rand(),flow=rand()**17
    const u=(i/60+.1*rand())/(360*multiplier)*Math.PI*2-Math.PI*.5
    const v=(i%60+.5+.07*rand())*Math.PI/30
    nodes.push({u,v,sigma,wisp,r,flow,depth:rand(),jitter:rand()-.5})
  }
  return {nodes,count,stride:8,buffer:()=>new Float32Array(count*8)}
}
// Keep the three-way composition. Extra rows accommodate every recorded actor.
function dimensions(total){
  const columns=total<=3?total:Math.ceil(Math.sqrt(total))
  return [columns,Math.ceil(total/columns)]
}
function seedEnsemble(study,ids){
  const {PI,sin,cos,abs,min,sqrt,floor}=Math
  const TAU=2*PI
  const total=ids.length
  // One continuous piece of the original surface per destination. In the
  // workbench the centre piece has two seams, between the two lateral lobes.
  const cells=ids.map(()=>[])
  const order=ids.map((_,i)=>i)
  if(total===16){
    const az=i=>Math.atan2(floor(i/4)-1.5,i%4-1.5)
    order.sort((a,b)=>az(a)-az(b))
  }
  const partAt=(i,n)=>{
    const station=(i+.5)/study.count
    if(total===3){
      const a=(station*360+330)%360
      return a<120?2:a<180?1:a<300?0:1
    }
    return order[floor((station+.25+.013)%1*total)]
  }
  study.nodes.forEach((n,i)=>cells[partAt(i,n)].push(n))
  cells.forEach((bank,cell)=>{
    const id=ids[cell],count=bank.length
    const rows=total>9?30:60
    const columns=count/rows
    const [width,height]=dimensions(total)
    const line=floor(cell/width),onLine=min(width,total-line*width)
    const offX=cell%width-(onLine-1)/2
    const offY=line-(height-1)/2
    const skew=total>3?(offX+offY)*.04:abs(offX)*.06
    const shade=[.03,.69,-.87,-.4,.1,.55,-.62,.32,.45,-.2,.16,-.43,-.79,.41,-.36,.02][id]
    for(let j=0;j<count;j++){
      const n=bank[j]
      // A stratified cross section. Using the same ordering for every frame
      // keeps the surface fine and steady instead of re-sampling noisy dots.
      const i=floor(j/rows),k=j%rows
      const u=(i+(k+.5)/rows+.19*n.jitter)/columns
      const regular=(k+.5+.17*(n.sigma-.5))/rows
      const v=[2,3,8,9,11,13,14].includes(id)?((j*.61803398875+n.jitter*.018+1)%1):regular
      const a=TAU*u,b=TAU*v,c=cos(b),s=sin(b),w=2*v-1
      const p=(j+.5)/count,turn=TAU*p
      let x,y,z,dx=0,dy=0,dz=0,spin=0,pace=1,swivel=0,beat=a
      let opacity=.73,line=1,light=0
      switch(id){
        case 0:{
          const t=a+.091*s,twist=2*a+.39
          const shell=.157*cos(b+twist)*(.69+.31*cos(2*t-.57))
          x=(.825+shell)*cos(t)+.038*sin(3*t)
          y=(.65+shell*.95)*sin(t)+.044*sin(2*t+.43)-.18*cos(t)
          z=.29*cos(2*t)+.21*sin(b+twist)
          dx=.044*cos(2*a);dy=.068*cos(a-.3);dz=.1*s;beat=2*a+.64
          opacity=.48+.45*abs(cos(b+twist));line=1.03;pace=1.23;swivel=.225;spin=.11
          break
        }
        case 1:{
          const theta=a+.046*s,r=.746+.155*cos(5*a)+.087*cos(b+5*a)
          x=r*cos(theta-PI/2);y=r*sin(theta-PI/2);z=.25*sin(5*a)+.108*s
          dx=.076*x;dy=.076*y;dz=.08*c;spin=.047;beat=5*a;pace=1.95
          opacity=.49+.45*abs(c);break
        }
        case 2:{
          const t=turn,rot=.42*w+.13*sin(b)
          const radius=(.675+.084*c)/((cos(t)**6+sin(t)**6)**(1/6))
          x=radius*cos(t+rot);y=radius*sin(t+rot);z=.41*w+.074*sin(4*t)
          dx=.066*x;dy=.066*y;dz=.18*cos(t*4);beat=4*t;pace=1.31
          swivel=.25;spin=.115;opacity=.30+.47*abs(c)**4+.12*sin(4*t);break
        }
        case 3:{
          const t=p*2%1,phase=TAU*1.5*t+(p<.5?0:PI),extent=.405+.057*c
          x=extent*cos(phase);y=(t-.5)*1.65+.052*s;z=extent*sin(phase)
          swivel=.48;pace=1.25;beat=0;dx=.04*sin(phase);opacity=.55
          const xx=x;x=x*.927-y*.375;y=xx*.375+y*.927;break
        }
        case 4:{
          // Longitudes of a transparently layered globe.
          const longitude=b+.36,lat=PI*(u-.5)
          const r=.82-.092*(n.depth**4)
          x=r*cos(lat)*cos(longitude);y=r*sin(lat);z=r*cos(lat)*sin(longitude)
          const xx=x;x=xx*.94-y*.34;y=xx*.34+y*.94
          swivel=1.8;beat=2*lat;dx=x*.028;dy=y*.028;pace=.65
          opacity=.28+.48*cos(lat);line=1.08;break
        }
        case 5:{
          const t=a,rad=.82+.127*c
          x=rad*cos(t);y=.49*sin(2*t)+.121*s;z=.37*sin(t)+.06*c
          dx=.09*sin(2*t);dy=.13*sin(t);dz=.07*c
          swivel=.28;beat=t*2;pace=1.55
          opacity=.43+.5*abs(s);break
        }
        case 6:{
          const h=.14+.84*v,t=(u-.5)*4.56+.84
          const r=.5+.44*h+.092*sin(7*t)*v
          x=.092+.926*r*cos(t-2.47)*h
          y=.298+.92*r*sin(t-2.47)*h
          z=.17*sin(7*t)*v+.22*h
          dx=.092*x;dy=.087*(y-.4);beat=t*2;spin=.19;pace=1.63
          opacity=.43+.40*v;break
        }
        case 7:{
          const t=(i+.15*n.r)/columns
          x=1.8*t-.90;y=.55*w+.32*sin(TAU*t+.9*w);z=.28*sin(PI*w)
          dy=.19;dz=.075;beat=TAU*t+1.4*w;pace=2.45;swivel=.13
          opacity=.69+.19*sin(b*2);break
        }
        case 8:{
          const edge=floor(p*12),axis=edge%3,r=.60
          const m=(p*12-edge)*2-1
          const q=[m*r,((edge<6?-1:1)*r)+.043*c,((floor(edge/3)%2?-1:1)*r)+.043*s]
          const X=q[axis],Y=q[(axis+1)%3],Z=q[(axis+2)%3]
          x=.81*X-.586*Z;const d=.586*X+.81*Z
          y=.89*Y+.45*d;z=.89*d-.45*Y
          swivel=.395;pace=.84;line=1.08;opacity=.74;break
        }
        case 9:{
          const arm=floor(p*7),h=7*p-arm,phi=arm*TAU/7+2.17*h+.235*w
          const r=.18+.726*h
          x=r*cos(phi);y=r*sin(phi);z=.22*sin(PI*h)+.083*w
          dx=-.047*y;dy=.047*x;beat=TAU*h;spin=-.23;pace=1.8
          opacity=.35+.46*(1-h)+.21*abs(w);break
        }
        case 10:{
          const t=a,roll=.082*c
          x=(sin(t)+2*sin(2*t))*.282+roll*cos(t)
          y=(cos(t)-2*cos(2*t))*.282-.09+roll*sin(t)
          z=-.35*sin(3*t)+.10*s
          dx=.09*cos(a);dy=.09*sin(a);beat=3*a;pace=1.40;swivel=.31
          line=1.13;opacity=.47+.42*abs(c);break
        }
        case 11:{
          if(p<.58){
            const t=TAU*p/.58,lat=Math.asin(w),r=.45
            x=r*cos(t)*cos(lat);y=r*sin(lat);z=r*sin(t)*cos(lat)
          }else{
            const t=TAU*(p-.58)/.42,r=.71+.218*v
            x=r*cos(t);y=r*.26*sin(t);z=r*.83*sin(t)
            dy=.14*sin(t);dz=.12*cos(t)
          }
          const xx=x;x=.91*x+.414*y;y=.91*y-.414*xx
          beat=.2;pace=1.22;opacity=.59;line=1.12;spin=.04;break
        }
        case 12:{
          const h=p*2%1,side=p<.5?-1:1,t=PI*(h-.5)
          const span=.14+.78*cos(t)**.8
          x=side*span*(.15+.85*v);y=.76*sin(t)*(.31+.69*v)
          y-=.18*cos(2*t)*v
          z=.26*sin(t*2)+.12*c
          dx=.128*x;dy=.064*y;dz=.34*v;beat=h*1.8;pace=2.16
          opacity=.39+.45*v;break
        }
        case 13:{
          const t=TAU*2.34*p+.68
          const r=.10+.74*u+.085*c
          x=.028+r*cos(t);y=.072+r*sin(t);z=.23*s+.15*u
          dx=.046*cos(t);dy=.046*sin(t);beat=-t*.61
          spin=.13;pace=1.7;opacity=.39+.52*abs(c);break
        }
        case 14:{
          const edge=floor(p*3),h=3*p-edge,theta=edge*TAU/3-PI/2
          const X=1.0-.58*v*(1-h),Y=1.0-.19*v*h
          x=(1-h)*X*cos(theta)+h*Y*cos(theta+TAU/3)
          y=(1-h)*X*sin(theta)+h*Y*sin(theta+TAU/3)+.075
          z=.22*w+.12*sin(h*PI)
          dx=.092*cos(theta);dy=.092*sin(theta);beat=theta*2+2.1*h
          spin=-.06;pace=1.4;opacity=.53+.28*cos(3*b);break
        }
        default:{
          const h=(u-.5)*2,angle=b+.25
          x=.69*(.28*cos(angle)+h*sin(angle))
          y=.864*h;z=.65*(.28*sin(angle)-h*cos(angle))
          dx=.126*h*cos(angle);dz=.122*h*sin(angle)
          beat=h;pace=1.67;swivel=.39;opacity=.54+.24*abs(h);line=1.08
        }
      }
      const scatter=n.wisp**2*.105
      n.tx=x+sin(TAU*n.r)*scatter;n.ty=y+cos(TAU*n.r)*scatter;n.tz=z+sin(TAU*n.sigma)*scatter
      n.dx=dx;n.dy=dy;n.dz=dz;n.beat=beat
      n.turn=spin;n.pace=pace;n.swivel=swivel;n.shade=shade
      n.unitX=offX;n.unitY=offY;n.skew=skew;n.cell=cell
      n.inkAlpha=opacity;n.inkWidth=line;n.centerWeight=sqrt(21600/study.count)
    }
  })
  return cells.map(b=>b.length)
}

const ensembleAttributes=[
  ['u','v','sigma','wisp'],['r','flow','depth','jitter'],
  ['tx','ty','tz','cell'],['dx','dy','dz','beat'],
  ['turn','pace','swivel','shade'],['unitX','unitY','skew','inkWidth'],['inkAlpha','centerWeight'],
  ['prevX','prevY','prevVX','prevVY'],['prevR','prevG','prevB','prevA'],['prevSize','swirl']
]
function fieldMetrics(w,h,count){
  const [cols,rows]=dimensions(count)
  const sx=count<=3?Math.min(w*.303,h*1.44):w/cols
  const sy=h/rows
  const reach=count===1?Math.min(w*.396,h*.394):Math.min(sx*.415,sy*.418)
  const core=Math.min(w/1300,h/956)
  const px=count===1?Math.max(.5,reach/175):Math.min(.71,Math.max(.395,reach/120))
  return [sx,sy,reach,core,px,0]
}

// A common scalar transform is compiled into both the GPU and software paths.
// No new particles appear mid-flight. A continuous stream follows a curved
// centre line, then unfurls its own three-dimensional surface.
function flyPoint(out,k,n,tm,spread,stepX,stepY,R,S,dot,offset,hold,mono,hx,hy,pressure,morph){
  const {sin,cos,sqrt,min,max,abs}=Math
  const mix=(a,b,t)=>a+(b-a)*t
  const unit=x=>x<0?0:x>1?1:x
  function ease(a,b,x){
    const t=unit((x-a)/(b-a))
    return t*t*(3-2*t)
  }
  // BEGIN FLIGHT
  let red=0,green=0,blue=0,alpha=0,d=0,X=0,Y=0,e=1,lead=1
  if(spread<1){
    const phase=.165+.632*sin(.385*tm)
    const u=n.u+.083+.164*sin(2*phase-.3)
    const v=n.v+.295*sin(phase*2)+.156*sin(phase*3+u+.5)
    const f=3*u-2*phase+.48*sin(phase*2)
    const tube=201+99*cos(v)+47*cos(f+v)+9*sin(f+2*v)
    const theta=u+.53*sin(v)+.292*cos(v)+.08*cos(f+v)+.08
    const high=87*sin(v)+94*sin(f)+18*cos(f+v)
    const pitch=.16+.08*sin(phase*2+.6),bank=-.115+.10*sin(phase*2)
    const flatX=tube*cos(theta),flatY=tube*sin(theta)
    const depth=high*cos(pitch)+flatY*sin(pitch)
    const dust=ease(.27,.92,n.wisp)
    const q=u+2*phase+.51*sin(2*v+phase)+.56*sin(6.28*n.r)
    const z=mix(depth*cos(bank)-flatX*sin(bank),86*sin(q+v),dust)
    const view=(1+.032*sin(phase*2+.4))*2100/(2100-z)
    const orbit=302+138*n.depth
    const spreadOut=126*n.wisp*n.wisp
    const rawX=(flatX*cos(bank)+depth*sin(bank))*view+spreadOut*sin(n.r*6.283)
    const rawY=(flatY*cos(pitch)-high*sin(pitch))*view+spreadOut*cos(n.r*6.283)
    const xx=mix(rawX,orbit*cos(q)*(1.25+.138*sin(v)),dust)
    const yy=mix(rawY,orbit*sin(q)*(.80+.102*cos(v)),dust)
    const bandDir=phase+.38+.1*sin(phase*3)
    const light=(cos(bandDir)*xx+sin(bandDir)*yy+.28*z)/334+.076*cos(2*v+3*u)
    const amber=ease(.25,1.13,light)
    const cyan=ease(-.62,-1.14,light)
    red=.184+.827*ease(.153,.748,amber)-.161*cyan
    green=.401+.324*cyan-.21*ease(.0,.54,amber)+.535*ease(.6,1,amber)
    blue=1-.977*ease(.28,.958,amber)
    alpha=mix(.11+.89*ease(-99,99,z),.36+.64*n.r,dust)*(.76+.24*n.sigma)
    d=S*n.centerWeight*(1.55*(.85+.3*n.r+.37*n.flow)+.92*dust)
    X=S*xx
    Y=S*yy
    const delay=.191+.125*sin(n.v+3*n.u)+n.skew*.17+.025*n.flow+.165*n.wisp
    e=ease(delay*.37,.78+delay*.415,spread)
    lead=ease(.052,.93,spread)
  }
  const baseX=n.unitX*stepX,baseY=n.unitY*stepY+offset
  const wave=e*(1-e)*4
  const moving=1-ease(.5,.9,1-abs(n.cell-hold))
  const angle=tm*n.pace*moving
  const pulse=sin(angle+n.beat)
  const swivel=n.swivel*sin(angle)
  const roll=n.turn*sin(angle*.86)
  const cx=n.tx+pulse*n.dx,cy=n.ty+pulse*n.dy,cz=n.tz+pulse*n.dz
  const rx=cx*cos(swivel)+cz*sin(swivel),rz=cz*cos(swivel)-cx*sin(swivel)
  const near=1/(1-.093*rz)
  const ox=(rx*cos(roll)-cy*sin(roll))*near,oy=(cy*cos(roll)+rx*sin(roll))*near
  let X1=baseX+R*ox,Y1=baseY+R*oy
  if(e<1){
    const dist=sqrt(baseX*baseX+baseY*baseY)+.001
    const ux=baseX/dist,uy=baseY/dist
    const stream=n.v+3*n.u+e*5.79+.39*sin(n.v+3*n.u)
    const bend=sin(stream)*(.265+.055*n.flow)+.181*sin(4*n.u-e*4.6)
    const curl=wave*(.9+.1*wave)*R
    const air=sin(3.14159265*e*2)*wave
    const ax=.32*air*R*(n.unitX+.25*n.u)
    const tail=1-.436*wave
    const sourceX=X*tail,sourceY=Y*tail
    const relax=ease(.31,1,e)
    X1=baseX*e+mix(sourceX,R*ox,relax)+curl*(.23*cos(stream)-.5*bend*uy)+ax
    Y1=baseY*e+mix(sourceY,R*oy,relax)+curl*(bend*(.56+.44*abs(ux))+.13*ux)+.09*air*R*n.unitY
  }
  const ddx=X1-hx,ddy=Y1-hy
  const touch=pressure*ease(1.1,.005,(ddx*ddx+ddy*ddy)/(R*R+.001))*mix(1,moving,e)
  X=X1+touch*(.065*ddx-.126*ddy)
  Y=Y1+touch*(.065*ddy+.126*ddx)
  const edge=unit(.6+.66*rz+.12*n.sigma+.17*sin(3*ox+oy+angle*1.32))
  const hue=n.shade*(1-mono)
  const violet=max(0,hue),aqua=max(0,-hue)
  const warm=touch*(1-mono)*.25
  const band=.5+.5*cos(3.7*oy-3*ox+rz*2-angle)
  const shine=.078*band+.072*n.r
  const sr=.084+.34*violet-.085*aqua+shine
  const sg=.277-.10*violet+.315*aqua+shine
  const sb=1-.25*aqua-.081*band
  const paint=ease(.25,.948,e)
  red=unit(mix(red,sr+warm,paint))
  green=mix(green,sg,paint)
  blue=mix(blue,sb-warm*.3,paint)
  const weight=.77+.37*n.r+.19*n.flow
  const ink=n.inkAlpha*(.47+.51*edge+.11*n.sigma)
  alpha=unit(mix(alpha,ink,ease(.05,.91,e))*(1-.14*wave))
  d=mix(d,dot*weight*n.inkWidth*(.85+.23*edge),lead)
  if(morph<1){
    const lag=.048+.038*sin(2.1*n.prevX+1.5*n.prevY)
    const fwd=ease(lag,1-.43*lag,morph)
    const arc=4*fwd*(1-fwd)
    const rollIn=arc*n.swirl*(.19+.064*sin(2*n.prevY-n.prevX))
    const travel=morph*1.36*(1-morph)*(1-morph)*(1-morph)
    const xt=mix(R*(n.prevX+n.prevVX*travel),X,fwd)
    const yt=mix(R*(n.prevY+n.prevVY*travel),Y,fwd)
    X=xt*cos(rollIn)-yt*sin(rollIn)
    Y=yt*cos(rollIn)+xt*sin(rollIn)
    d=mix(n.prevSize*dot,d,fwd)
    red=mix(n.prevR,red,fwd)
    green=mix(n.prevG,green,fwd)
    blue=mix(n.prevB,blue,fwd)
    alpha=mix(n.prevA,alpha,fwd)*(1-.105*arc)
  }
  // END FLIGHT
  out[k]=X;out[k+1]=Y;out[k+3]=d;out[k+4]=alpha
  out[k+5]=red*255;out[k+6]=green*255;out[k+7]=blue*255
}
// Transport a detail view into the next one. Match by angle, then by radius
// within each angular slice. Preserve the last velocity, including a reversal.
function transitionIdentity(field,id,hand,direction,animate){
  const n=field.count,R=field.shape[2],dot=field.shape[4]
  if(field.ids.length!==1||!identities[id])return
  const moving=animate&&R>0
  let from,prior
  if(moving){
    from=field.buffer();prior=field.buffer()
    field.frame(field.now,from,hand)
    field.frame(field.now-.016,prior,hand)
  }
  field.ids[0]=id
  field.bins=seedEnsemble(field,[id])
  field.spread=1;field.velocity=0
  field.morph=1;field.morphRate=0
  if(!moving)return
  // Counting sort bounds setup work even for fast repeated arrow presses.
  const keys=new Uint16Array(n),bins=new Uint32Array(16384)
  const byAngle=(src)=>{
    const order=new Uint32Array(n)
    bins.fill(0)
    for(let i=0,k=0;i<n;i++,k+=8){
      const node=field.nodes[i]
      let x,y
      if(src){x=from[k]/R;y=from[k+1]/R}
      else {
        const angle=(field.now+.72)*node.pace
        const beat=Math.sin(angle+node.beat)
        const turn=node.swivel*Math.sin(angle),roll=node.turn*Math.sin(angle*.86)
        const u=(node.tx+beat*node.dx)*Math.cos(turn)+(node.tz+beat*node.dz)*Math.sin(turn)
        const v=node.ty+beat*node.dy
        x=u*Math.cos(roll)-v*Math.sin(roll)
        y=v*Math.cos(roll)+u*Math.sin(roll)
      }
      const a=Math.floor((Math.atan2(y,x)+Math.PI)*(128/Math.PI))&255
      const r=Math.min(63,Math.floor(Math.sqrt(x*x+y*y)*52))
      const index=64*a+r
      keys[i]=index;bins[index]++
    }
    let total=0
    for(let i=0;i<bins.length;i++){
      const count=bins[i];bins[i]=total;total+=count
    }
    for(let i=0;i<n;i++)order[bins[keys[i]]++]=i
    return order
  }
  const past=byAngle(true),next=byAngle(false)
  const vel=a=>Math.max(-2.2,Math.min(2.2,(from[a]-prior[a])/(.016*R)))
  for(let i=0;i<n;i++){
    const node=field.nodes[next[i]],p=past[i]*8
    node.prevX=from[p]/R;node.prevY=from[p+1]/R
    node.prevVX=vel(p);node.prevVY=vel(p+1)
    node.prevR=from[p+5]/255;node.prevG=from[p+6]/255;node.prevB=from[p+7]/255
    node.prevA=from[p+4];node.prevSize=from[p+3]/dot
    node.swirl=direction<0?-1:1
  }
  field.morph=0;field.morphRate=1/1.36
}
function createEnsembleStudy(study,ids,grid=false){
  const bins=seedEnsemble(study,ids)
  const {count,buffer,stride,nodes}=study
  const field={bins,nodes,count,buffer,stride,grid,ids,morph:1,morphRate:0,shape:[],hold:-1,mono:0,spread:0,velocity:0,
    resize(w,h){field.shape=fieldMetrics(w,h,ids.length)},
    frame(time,out,hand){
      const {spread,velocity,shape,hold,mono}=field
      const [sx,sy,r,scale,dot,y]=shape
      const e=Math.max(0,Math.min(1,spread+velocity*(time-field.now)))
      const hx=hand?.x||0,hy=hand?.y||0,power=hand?.power||0
      const progress=Math.max(0,Math.min(1,field.morph+(time-field.now)*field.morphRate))
      for(let i=0,k=0;i<count;i++,k+=stride)flyPoint(out,k,nodes[i],time,e,sx,sy,r,scale,dot,y,hold,mono,hx,hy,power,progress)
      return {e}
    },now:0
  }
  return field
}

export { transitionIdentity, identities, seedCore, createEnsembleStudy, ensembleAttributes }

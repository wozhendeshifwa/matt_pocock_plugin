/* Smooth reversible separation for the whole team and its shape catalogue. */
import { seedCore, createEnsembleStudy, transitionIdentity, ensembleAttributes, identities } from './aurora-geometry.mjs'
/* Software path for offline masters and machines without WebGL 2. */
function createAtlasRaster(study,ctx,live=false){
  const {count,frame,buffer,stride}=study
  const {sqrt,min,max,abs,floor}=Math
  let W,H,scale,image,pix
  let buf=buffer(),prev=buffer(),pastTime=-1
  function resize(w,h,k){
    W=w;H=h;scale=k
    image=ctx.createImageData(W,H)
    pix=image.data
    pastTime=-1
  }
  function draw(t,hand){
    const meta=frame(t,buf,hand)
    let shutter=1
    if(live&&pastTime>=0&&t>pastTime&&t-pastTime<.06){
      shutter=.009/(t-pastTime)
    }else frame(t-.009,prev,hand)
    pix.fill(255)
    for(let i=0,p=0;i<count;i++,p+=stride){
      const x=W*.5+buf[p]*scale,y=H*.5+buf[p+1]*scale,r=buf[p+3]*scale
      const ax=(buf[p]-prev[p])*scale*shutter,ay=(buf[p+1]-prev[p+1])*scale*shutter
      const dlen=ax*ax+ay*ay
      let a=buf[p+4]
      if(a<.0001)continue
      const R=buf[p+5],G=buf[p+6],B=buf[p+7]
      const ext=r+.55
      const left=max(0,floor(x-abs(ax)*.5-ext)),right=min(W,x+abs(ax)*.5+ext)
      const top=max(0,floor(y-abs(ay)*.5-ext)),bottom=min(H,y+abs(ay)*.5+ext)
      const inv=1/(.0001+dlen)
      a/=1+.12*sqrt(dlen)/(r+.01)
      for(let v=top;v<bottom;v++)for(let u=left;u<right;u++){
        const dx=u+.5-x,dy=v+.5-y,h=min(.5,max(-.5,(dx*ax+dy*ay)*inv))
        const d=sqrt((dx-h*ax)**2+(dy-h*ay)**2)
        if(d>=ext)continue
        let w=min(1,(ext-d)/1.1)
        w=a*w*w*(3-2*w)
        const o=4*(v*W+u)
        pix[o]+=(R-pix[o])*w
        pix[o+1]+=(G-pix[o+1])*w
        pix[o+2]+=(B-pix[o+2])*w
      }
    }
    ctx.putImageData(image,0,0)
    const tmp=prev;prev=buf;buf=tmp
    pastTime=t
    return meta
  }
  return {resize,draw}
}

export function createEnsembleMotion(root,ids,{grid=false,detail=false,onFrame=()=>{},onSize=()=>{}}={}){
  const study=createEnsembleStudy(seedCore(ids.length>9?2:1),ids,grid)
  function makeGPU(surface) {
    const vertex = MSD_AURORA_VERTEX
    const fragment = MSD_AURORA_FRAGMENT
    const gl = surface.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, stencil: false
    })
    if (!gl) return null
    const program = gl.createProgram()
    const buffers = []
    function attach(type, source) {
      const shader = gl.createShader(type)
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      const compiled = gl.getShaderParameter(shader, gl.COMPILE_STATUS)
      if (compiled) gl.attachShader(program, shader)
      gl.deleteShader(shader)
      return compiled
    }
    if (attach(gl.VERTEX_SHADER, vertex) && attach(gl.FRAGMENT_SHADER, fragment)) {
      gl.linkProgram(program)
    }
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program)
      return null
    }
    gl.useProgram(program)
    const firstChanging=ensembleAttributes.findIndex(group=>group.includes('tx'))
    const firstSnapshot=ensembleAttributes.findIndex(group=>group.includes('prevX'))
    const updates=[]
    ensembleAttributes.forEach((group,location)=>{
      // Additional snapshot inputs are used only in the single-shape study.
      if(!detail&&location>=firstSnapshot)return
      const buffer=gl.createBuffer()
      buffers.push(buffer)
      const data=new Float32Array(group.length*study.count)
      const dynamic=detail&&location>=firstChanging
      function upload(){
        const size=group.length
        for(let i=0;i<study.count;i++){
          const node=study.nodes[i]
          for(let k=0;k<size;k++)data[i*size+k]=node[group[k]]??0
        }
        gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
        gl.bufferData(gl.ARRAY_BUFFER,data,dynamic?gl.DYNAMIC_DRAW:gl.STATIC_DRAW)
      }
      upload()
      if(dynamic)updates.push(upload)
      gl.vertexAttribPointer(location,group.length,gl.FLOAT,false,0,0)
      gl.enableVertexAttribArray(location)
    })
    const uniform = key => gl.getUniformLocation(program, key)
    const viewport = uniform('viewport'), zoom = uniform('scale')
    const clockInfo=uniform('clockInfo'), pointer=uniform('pointer'), velocity=uniform('velocity')
    const dims=uniform('dims'), shift=uniform('shift'),morphState=uniform('morphState')
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.clearColor(1, 1, 1, 1)
    return {
      updateShape(){updates.forEach(upload=>upload())},
      resize(w, h, scale) {
        gl.viewport(0, 0, w, h)
        gl.uniform2f(viewport, w, h)
        gl.uniform1f(zoom, scale)
      },
      draw(t, p) {
        gl.clear(gl.COLOR_BUFFER_BIT)
        gl.uniform4f(clockInfo,t,study.spread,study.hold,study.mono)
        gl.uniform4f(dims,...study.shape.slice(0,4))
        gl.uniform2f(shift,...study.shape.slice(4))
        gl.uniform1f(velocity,study.velocity)
        gl.uniform2f(morphState,study.morph,study.morphRate)
        gl.uniform3f(pointer, p.x, p.y, p.power)
        gl.drawArrays(gl.POINTS, 0, study.count)
      },
      destroy() {
        gl.useProgram(null)
        buffers.forEach(buffer => gl.deleteBuffer(buffer))
        gl.deleteProgram(program)
        gl.getExtension('WEBGL_lose_context')?.loseContext()
      }
    }
  }

  const {min,max,exp}=Math
  const quiet=matchMedia('(prefers-reduced-motion: reduce)')
  const listeners=new AbortController()
  const listen={signal:listeners.signal,passive:true}
  const hand={x:0,y:0,power:0},aim={x:0,y:0,power:0}
  let canvas,renderer,software=false,disposed=false,visible=true,paused=false,enabled=true
  let t=0,request=0,previous=null,due=0,w=0,h=0
  let onscreen=true
  let goal=detail||grid?1:0,playing=false,playTime=0
  const still=()=>paused||quiet.matches
  const ready=()=>!disposed&&visible&&onscreen&&!document.hidden&&w&&h
  function render(){
    if(!ready())return
    study.now=t
    renderer.draw(t,hand)
    onFrame(study.spread,study.shape,playing,t,study.morph)
  }
  function layout(){
    w=root.clientWidth;h=root.clientHeight
    if(!w||!h||disposed)return
    const ratio=min(software?1.8:3,max(2,devicePixelRatio*1.65),Math.sqrt(1700000/(w*h)))
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio)
    study.resize(w,h)
    renderer.resize(canvas.width,canvas.height,ratio)
    onSize(study.shape)
    sync()
  }
  function mount(){
    let surface=document.createElement('canvas')
    if(!software){
      try{renderer=makeGPU(surface)}catch{renderer=null}
      if(!renderer){
        software=true;surface=document.createElement('canvas')
      }
    }
    if(software){
      const context=surface.getContext('2d',{alpha:false})
      if(!context){root.dataset.unavailable='true';return false}
      renderer=createAtlasRaster(study,context,true)
    }
    else surface.addEventListener('webglcontextlost',()=>{
      if(!disposed&&canvas===surface){software=true;if(!mount()){visible=false;canvas.remove()}}
    },{once:true,signal:listeners.signal})
    surface.setAttribute('aria-hidden','true')
    surface.dataset.render=software?'canvas':'webgl2'
    canvas?.remove();canvas=surface;root.prepend(canvas);layout();return true
  }
  function rest(){
    study.spread=goal
    study.morph=1;study.morphRate=0
    study.velocity=hand.power=aim.power=0
    playing=false
  }
  function tick(now){
    request=0
    if(!ready()||still())return
    request=requestAnimationFrame(tick)
    if(now+.25<due)return
    const changing=study.morph<1||goal!==study.spread||study.velocity!==0||playing||hand.power>.01||aim.power>.01
    const interval=1000/(software?(changing?27:15):(changing?60:30))
    due=due+interval<=now?now+interval:due+interval
    const dt=previous===null?0:min(.065,(now-previous)/1000)
    previous=now;t+=dt
    if(playing){
      playTime+=dt
      if(playTime>=.96)goal=1
      if((grid||detail)&&study.spread===1&&playTime>3.2)playing=false
      if(!grid&&!detail&&playTime>7.4){goal=0;playing=false}
    }
    // Keep the velocity when direction reverses. Limit acceleration and stop
    // at the endpoints where the pointwise cubic easing has zero derivative.
    if(goal!==study.spread||study.velocity){
      const target=goal?(grid?.438:.516):-.685
      const delta=dt*5.1
      study.velocity+=min(delta,max(-delta,target-study.velocity))
      study.spread=min(1,max(0,study.spread+dt*study.velocity))
      if(study.spread===goal)study.velocity=0
    }
    if(study.morph<1){
      study.morph=min(1,study.morph+dt*study.morphRate)
      if(study.morph===1)study.morphRate=0
    }
    const gain=1-exp(-dt*14)
    hand.x+=(aim.x-hand.x)*gain;hand.y+=(aim.y-hand.y)*gain
    hand.power+=(aim.power-hand.power)*gain;aim.power*=exp(-dt*3.3)
    render()
  }
  function sync(){
    if(request)cancelAnimationFrame(request)
    request=0;previous=null;due=0
    if(!ready())return
    render()
    if(!still())request=requestAnimationFrame(tick)
  }
  function move(event){
    if(still()||!ready())return
    const r=root.getBoundingClientRect()
    aim.x=event.clientX-r.x-r.width*.5;aim.y=event.clientY-r.y-r.height*.5
    if(hand.power<.01){hand.x=aim.x;hand.y=aim.y}
    aim.power=.88
  }
  const resizer=new ResizeObserver(layout)
  const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{onscreen=entries.at(-1).isIntersecting;sync()}):null
  root.parentElement.addEventListener('pointermove',move,listen)
  root.parentElement.addEventListener('pointerleave',()=>{aim.power=0},listen)
  document.addEventListener('visibilitychange',sync,listen)
  quiet.addEventListener('change',()=>{if(quiet.matches)rest();sync()},listen)
  window.addEventListener('resize',layout,listen)
  study.spread=goal
  if(!mount()){listeners.abort();return null}
  resizer.observe(root);observer?.observe(root)
  return {
    show(value){visible=value;sync()},
    setOpen(value){
      if(disposed)return
      playing=false;goal=value&&enabled?1:0
      if(still()){rest();render()}
      due=0
    },
    setHold(cell){study.hold=cell;render()},
    enable(value){
      enabled=value
      if(!enabled){goal=0;rest();render()}
    },
    mono(value){study.mono=value?1:0;render()},
    select(id,direction){
      if(disposed||!detail||!identities[id])return
      goal=1;playing=false
      transitionIdentity(study,id,hand,direction,!still())
      renderer.updateShape?.()
      sync()
    },
    pause(on,settle=true){
      if(disposed)return
      paused=on
      if(paused&&settle){
        if(playing){goal=grid||detail?1:Number(study.spread>.5)}
        rest()
      }
      sync()
    },
    replay(){
      if(disposed||still()||!enabled)return
      playing=true;goal=0
      playTime=study.spread>.08?-1.14:0
      due=0
    },
    destroy(){
      disposed=true
      if(request)cancelAnimationFrame(request)
      listeners.abort();resizer.disconnect();observer?.disconnect()
      renderer.destroy?.();canvas.remove()
    }
  }
}

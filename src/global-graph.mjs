import {ringLayout,narrowRing} from './subject-graph.mjs';
import {transitionGraph} from './graph-transition.mjs';
import {escapeHtml as esc} from './text.mjs';
import {subjectColorStyle} from './subject-colors.mjs';
import {zoomCamera} from './global-graph-layout.mjs';
let cached, savedCamera;

export function graphShell(neighborhood){
  const {depth}=neighborhood;
  return `<section class="graph-panel" aria-label="Knowledge graph"><div class="graph-heading"><h2>Connected subjects</h2></div><div class="graph-body"><p role="status">Arranging subjects within ${depth} ${depth===1?'hop':'hops'}…</p></div></section>`;
}

export function mountGraph(panel,{neighborhood,subject,label,url,previousGraph}){
  let abort;
  let worker,disposed=false,resize,stopTransition=()=>{},redraw;
  const body=panel.querySelector('.graph-body');
  load();
  async function load(){
    try{
      const {edges,depth}=neighborhood;
      // Circles are measured by their bounding squares wherever a layout needs boxes.
      const nodes=neighborhood.nodes.map(s=>{const {lines,radius}=label(s.name);return {...s,lines,radius,width:radius*2,height:radius*2};});
      const available=depth===1?Math.floor(body.clientWidth):0;
      const key=JSON.stringify([subject.id,depth,available,nodes.map(s=>s.id),edges]);
      let layout;
      if(cached?.key===key)layout=cached.layout;
      else if(depth===1){
        const focus=nodes.find(n=>n.id===subject.id),others=nodes.filter(n=>n.id!==subject.id);
        const radii=others.map(n=>n.radius);
        const circle=narrowRing(ringLayout(focus.radius,radii),focus.radius,radii,available);
        layout={width:circle.width,height:circle.height,nodes:[{...focus,x:circle.center[0],y:circle.center[1]},...others.map((n,i)=>({...n,x:circle.neighbors[i][0],y:circle.neighbors[i][1]}))]};cached={key,layout};savedCamera=null;
      }else{
        layout=await new Promise((resolve,reject)=>{
          worker=new Worker(new URL('./global-graph-worker.mjs',import.meta.url),{type:'module'});
          worker.onmessage=e=>{worker.terminate();e.data.error?reject(Error(e.data.error)):resolve(e.data.layout);};
          worker.onerror=()=>{worker.terminate();reject(Error('The graph layout could not be loaded.'));};
          worker.postMessage({nodes,edges});
        });cached={key,layout};savedCamera=null;
      }
      if(disposed)return;
      draw(layout,edges);
    }catch(e){if(!disposed)body.innerHTML=`<p role="alert">${esc(e.message)} Reload to try again.</p>`;}
  }
  function draw(layout,edges){
    abort?.abort();
    abort=new AbortController();
    const listen=(el,type,fn,options={})=>el.addEventListener(type,fn,{...options,signal:abort.signal});
    // Suggested connections belong only in the editorial review, never the public graph.
    edges=edges.filter(edge=>edge.status!=='suggested');
    const positions=new Map(layout.nodes.map(n=>[n.id,n]));
    body.innerHTML=`<svg class="subject-graph global-graph" tabindex="0" role="group" aria-label="Subject network within ${neighborhood.depth} ${neighborhood.depth===1?'hop':'hops'}" aria-description="Drag to move; pinch to zoom. Keyboard: arrows to move, plus or minus to zoom, 0 to fit. Select a subject to read."><g class="graph-camera"><g class="global-edges">${edges.map(e=>{const a=positions.get(e.source),b=positions.get(e.target);return `<line data-source="${esc(e.source)}" data-target="${esc(e.target)}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"><title>${esc(a.name)} — ${esc(e.type)} — ${esc(b.name)} (${esc(e.status)})</title></line>`;}).join('')}</g>${layout.nodes.map(n=>`<a data-node="${n.id}" href="${esc(url({subject:n.id,page:null}))}" aria-label="${esc(n.name)}" ${n.id===subject.id?'aria-current="true"':''} style="${subjectColorStyle(n)}"><title>${esc(n.name)}</title><circle cx="${n.x}" cy="${n.y}" r="${n.radius}"/><text x="${n.x}" y="${n.y}" text-anchor="middle">${n.lines.map((line,i)=>`<tspan x="${n.x}" y="${n.y-(n.lines.length-1)*8+4+i*16}">${esc(line)}</tspan>`).join('')}</text></a>`).join('')}</g></svg>`;
    const svg=body.querySelector('svg'),cameraGroup=svg.querySelector('.graph-camera');
    let camera=savedCamera?{...savedCamera}:null,minScale=0.01,fitted=false;
    const size=()=>({width:svg.clientWidth,height:svg.clientHeight});
    function paint(){savedCamera={...camera};cameraGroup.setAttribute('transform',`translate(${camera.x} ${camera.y}) scale(${camera.scale})`);}
    function fit(){fitted=true;const {width,height}=size();minScale=Math.min(width/layout.width,height/layout.height)*0.92;camera={scale:minScale,x:(width-layout.width*minScale)/2,y:(height-layout.height*minScale)/2};paint();}
    function zoom(factor,anchor){fitted=false;const {width,height}=size();camera=zoomCamera(camera,factor,anchor||{x:width/2,y:height/2},minScale*0.5,4);paint();}
    function center(id){fitted=false;const n=positions.get(id);if(!n)return;const {width,height}=size(),scale=Math.min(1.3,width/(n.width+70),height/(n.height+70));camera={scale,x:width/2-n.x*scale,y:height/2-n.y*scale};paint();}
    // A one-hop drawing is centred as a whole, so an uneven ring stays in view.
    function originalSize(){fitted=false;const {width,height}=size(),focus=neighborhood.depth===1?{x:layout.width/2,y:layout.height/2}:positions.get(subject.id);camera={scale:1,x:width/2-focus.x,y:height/2-focus.y};paint();}
    if(neighborhood.depth===1)svg.style.height=`${Math.min(900,Math.max(320,Math.ceil(layout.height)))}px`;
    function initial(){
      if(neighborhood.depth===1&&layout.height>svg.clientHeight+1){
        const {width,height}=size(),scale=Math.max(.88,Math.min(1,height/layout.height));
        camera={scale,x:(width-layout.width*scale)/2,y:(height-layout.height*scale)/2};paint();
      }else originalSize();
    }
    if(camera)paint();else initial();
    let previousSize=size();
    const initialWidth=Math.floor(body.clientWidth);
    resize=new ResizeObserver(()=>{const next=size();
      if(neighborhood.depth===1&&initialWidth!==Math.floor(body.clientWidth)){
        clearTimeout(redraw);
        redraw=setTimeout(()=>{
          if(disposed||initialWidth===Math.floor(body.clientWidth))return;
          stopTransition();resize.disconnect();previousGraph=null;savedCamera=null;load();
        },90);
        return;
      }
      minScale=Math.min(next.width/layout.width,next.height/layout.height)*0.92;if(fitted)fit();else{camera.x+=(next.width-previousSize.width)/2;camera.y+=(next.height-previousSize.height)/2;paint();}previousSize=next;});resize.observe(svg);
    stopTransition=transitionGraph(svg,previousGraph);
    const point=e=>{const r=svg.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};};
    // The default zoom suits the graph, so the mouse wheel scrolls the page instead of zooming.
    const pointers=new Map();let previous,dragged=false,start,suppressUntil=0;
    const gesture=()=>{const p=[...pointers.values()];return p.length>1?{x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2,d:Math.hypot(p[1].x-p[0].x,p[1].y-p[0].y)}:{...p[0],d:0};};
    listen(svg,'pointerdown',e=>{if(e.button!==0)return;pointers.set(e.pointerId,point(e));previous=gesture();if(pointers.size===1){dragged=false;start=point(e);}else dragged=true;});
    listen(svg,'pointermove',e=>{if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,point(e));const next=gesture();if(Math.hypot(next.x-start.x,next.y-start.y)>5)dragged=true;if(dragged){fitted=false;svg.setPointerCapture(e.pointerId);if(next.d&&previous.d)zoom(next.d/previous.d,previous);camera.x+=next.x-previous.x;camera.y+=next.y-previous.y;paint();}previous=next;});
    const end=e=>{if(dragged)suppressUntil=performance.now()+400;pointers.delete(e.pointerId);previous=pointers.size?gesture():null;};
    listen(svg,'pointerup',end);listen(svg,'pointercancel',end);listen(svg,'pointerleave',e=>{if(!svg.hasPointerCapture(e.pointerId))end(e);});
    listen(svg,'click',e=>{if(performance.now()<suppressUntil){e.preventDefault();e.stopPropagation();}},{capture:true});
    listen(svg,'keydown',e=>{if(['+','=','-','0','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();if(e.key==='0')fit();else if(['+','=','-'].includes(e.key))zoom(e.key==='-'?1/1.4:1.4);else{fitted=false;camera.x+=e.key==='ArrowLeft'?60:e.key==='ArrowRight'?-60:0;camera.y+=e.key==='ArrowUp'?60:e.key==='ArrowDown'?-60:0;paint();}}});
    listen(svg,'focusin',e=>{const a=e.target.closest('[data-node]');if(a&&a.matches(':focus-visible'))center(a.dataset.node);});
  }
  return ()=>{disposed=true;clearTimeout(redraw);stopTransition();worker?.terminate();abort?.abort();resize?.disconnect();};
}

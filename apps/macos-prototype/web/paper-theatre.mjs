// A finite, locally packaged Three.js scene. The scene never handles account or tool authority.
export async function mountPaperTheatre(container,{onSettled=()=>{},reducedMotion=matchMedia('(prefers-reduced-motion: reduce)'),duration=1800}={}){
 let disposed=false,renderer,scene,camera,raf=0,settled=false,observer,mediaListener,pointer,visibility,contextLost;
 const resources=new Set(),cleanup=[];
 const finish=()=>{if(!settled&&!disposed){settled=true;onSettled();}};
 const fallback=()=>{container.dataset.renderer='paper';finish();};
 function dispose(){if(disposed)return;disposed=true;cancelAnimationFrame(raf);observer?.disconnect();for(const fn of cleanup)fn();if(renderer){renderer.setAnimationLoop(null);renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();}for(const value of resources)value.dispose?.();}
 try{
  const THREE=await import('/vendor/three/three.module.mjs');if(disposed||!container.isConnected)return {dispose};
  scene=new THREE.Scene();
  camera=new THREE.PerspectiveCamera(35,1,.1,60);camera.position.set(5,3.7,7.5);camera.lookAt(0,1.1,0);
  renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.1;renderer.setClearColor(0xffffff,0);renderer.domElement.setAttribute('aria-hidden','true');container.append(renderer.domElement);container.dataset.renderer='three';
  const track=v=>(resources.add(v),v);
  const mat=(color,extra={})=>track(new THREE.MeshStandardMaterial({color,roughness:.86,metalness:0,...extra}));
  const paper=mat('#fffaf0'),kraft=mat('#d8bd92'),edge=mat('#b89a6e'),sage=mat('#b5c6a3'),blue=mat('#bed6da'),coral=mat('#e4b497');
  const world=new THREE.Group();scene.add(world);
  function mesh(geometry,material,parent=world){const m=new THREE.Mesh(track(geometry),material);m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;}
  const ambient=new THREE.HemisphereLight(0xfffbeb,0x8caa96,2.7);scene.add(ambient);
  const sun=new THREE.DirectionalLight(0xfff7e6,3.2);sun.position.set(-3,7,5);sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);sun.shadow.camera.left=-5;sun.shadow.camera.right=5;sun.shadow.camera.top=5;sun.shadow.camera.bottom=-4;sun.shadow.bias=-.001;sun.shadow.intensity=.20;sun.shadow.radius=3;scene.add(sun);
  const floor=mesh(new THREE.CylinderGeometry(3.25,3.25,.10,64),mat('#e4ead7'));floor.position.y=-.12;
  const shape=new THREE.Shape();shape.moveTo(-1.65,0);shape.lineTo(1.65,0);shape.lineTo(1.65,2.2);shape.absarc(0,2.2,1.65,0,Math.PI,false);shape.lineTo(-1.65,0);
  const arch=mesh(new THREE.ExtrudeGeometry(shape,{depth:.12,bevelEnabled:true,bevelSegments:2,steps:1,bevelSize:.035,bevelThickness:.035}),mat('#e8eddc'));arch.position.set(-.45,0,-1.2);arch.castShadow=false;
  const box=new THREE.Group();world.add(box);box.rotation.y=-.1;
  mesh(new THREE.BoxGeometry(1.95,.06,1.4),kraft,box).position.y=.06;
  for(const x of [-.95,.95]){const m=mesh(new THREE.BoxGeometry(.055,1.02,1.4),kraft,box);m.position.set(x,.55,0);}
  for(const z of [-.68,.68]){const m=mesh(new THREE.BoxGeometry(1.95,1.02,.055),kraft,box);m.position.set(0,.55,z);}
  const tape=mesh(new THREE.BoxGeometry(.22,1.03,.012),mat('#e8d5b2'),box);tape.position.set(.12,.56,.716);
  const label=mesh(new THREE.BoxGeometry(.76,.34,.014),paper,box);label.position.set(-.27,.46,.73);label.rotation.z=-.045;
  const stamp=mesh(new THREE.BoxGeometry(.36,.025,.017),edge,box);stamp.position.set(-.33,.50,.742);
  const left=new THREE.Group(),right=new THREE.Group();box.add(left,right);left.position.set(-.95,1.06,0);right.position.set(.95,1.06,0);
  const lf=mesh(new THREE.BoxGeometry(.97,.045,1.4),kraft,left);lf.position.x=.485;
  const rf=mesh(new THREE.BoxGeometry(.97,.045,1.4),kraft,right);rf.position.x=-.485;
  const buddy=mesh(new THREE.PlaneGeometry(2.4,2.4),track(new THREE.MeshBasicMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide})));buddy.visible=false;buddy.position.set(0,1.35,-.06);buddy.rotation.y=.53;buddy.castShadow=false;
  const texture=new THREE.TextureLoader().load('/design/assets/tormie/wave.png',()=>{if(!disposed){texture.colorSpace=THREE.SRGBColorSpace;buddy.visible=true;buddy.material.map=texture;buddy.material.needsUpdate=true;draw();}},undefined,()=>{});resources.add(texture);
  const sheets=[];
  for(let i=0;i<3;i++){const sheet=new THREE.Group();world.add(sheet);mesh(new THREE.BoxGeometry(.82,.025,1.04),paper,sheet);for(let j=0;j<3;j++){const line=mesh(new THREE.BoxGeometry(j===2?.31:.55,.008,.022),sage,sheet);line.position.set(-.07,.018,-.23+j*.16);}sheet.position.set(-1.65+i*.13,.04+i*.045,.85+i*.08);sheet.rotation.y=-.38+i*.14;sheet.rotation.z=.025; sheets.push(sheet);}
  const pot=mesh(new THREE.CylinderGeometry(.28,.22,.43,18),coral);pot.position.set(1.9,.2,-.48);
  for(let i=0;i<5;i++){const leaf=mesh(new THREE.SphereGeometry(.18,12,8),sage);leaf.scale.set(.7,2.2,.25);leaf.position.set(1.9+Math.sin(i*2)*.23,.72+i*.065,-.48+Math.cos(i*2)*.17);leaf.rotation.z=Math.sin(i*2)*.6;}
  const lampbase=mesh(new THREE.CylinderGeometry(.35,.4,.06,24),blue);lampbase.position.set(-2.4,.02,-.2);
  const stem=mesh(new THREE.CylinderGeometry(.035,.035,1.9,12),blue);stem.position.set(-2.36,.96,-.21);stem.rotation.z=-.18;
  const shade=mesh(new THREE.ConeGeometry(.48,.44,32,1,true),blue);shade.position.set(-2.16,1.94,-.21);shade.rotation.z=-.25;
  const ribbon=mesh(new THREE.TorusGeometry(.43,.012,6,36,Math.PI*1.6),mat('#89a078'));ribbon.rotation.x=-Math.PI/2;ribbon.position.set(1.45,.03,1.05);
  const start=performance.now(),ease=t=>1-Math.pow(1-t,3);
  function resize(){if(disposed)return;const r=container.getBoundingClientRect();renderer.setSize(Math.max(1,r.width),Math.max(1,r.height),false);camera.aspect=r.width/Math.max(1,r.height);camera.updateProjectionMatrix();draw();}
  function draw(){if(!disposed&&renderer)renderer.render(scene,camera);}
  function pose(t){const p=ease(Math.min(1,t));left.rotation.z=p*2.65;right.rotation.z=-p*2.65;buddy.position.y=.8+p*.95;buddy.scale.setScalar(.86+p*.14);sheets.forEach((s,i)=>{s.position.y=.04+i*.045+Math.sin(p*Math.PI)*(.3+i*.12);s.rotation.y=-.38+i*.14+(1-p)*.25;});world.rotation.y=-.12;draw();}
  function frame(now){if(disposed)return;const t=reducedMotion.matches?1:Math.min(1,(now-start)/duration);pose(t);if(t>=1)finish();else if(!document.hidden)raf=requestAnimationFrame(frame);}
  observer=new ResizeObserver(resize);observer.observe(container);
  pointer=e=>{if(!settled||disposed||reducedMotion.matches)return;const r=container.getBoundingClientRect();world.rotation.y=-.12+((e.clientX-r.left)/r.width-.5)*.12;draw();};container.addEventListener('pointermove',pointer);cleanup.push(()=>container.removeEventListener('pointermove',pointer));
  visibility=()=>{cancelAnimationFrame(raf);if(!document.hidden&&!disposed&&!settled)raf=requestAnimationFrame(frame);};document.addEventListener('visibilitychange',visibility);cleanup.push(()=>document.removeEventListener('visibilitychange',visibility));
  mediaListener=()=>{if(reducedMotion.matches){cancelAnimationFrame(raf);pose(1);finish();}};reducedMotion.addEventListener('change',mediaListener);cleanup.push(()=>reducedMotion.removeEventListener('change',mediaListener));
  contextLost=e=>{e.preventDefault();cancelAnimationFrame(raf);container.dataset.renderer='paper';finish();};renderer.domElement.addEventListener('webglcontextlost',contextLost);cleanup.push(()=>renderer.domElement.removeEventListener('webglcontextlost',contextLost));
  resize();frame(performance.now());
 }catch{renderer?.dispose();renderer?.domElement.remove();fallback();}
 return {dispose};
}

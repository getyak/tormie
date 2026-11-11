import * as THREE from 'three';
import { createCompanion } from './scene.js';

/** Scroll-driven folded sheets behind the readable, persistent DOM objects. */
export function mountPaperWorld(host) {
  let renderer, raf = 0, disposed = false, visible = true, progress = 0, last = 0, changed = 0;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, .1, 70);
  const group = new THREE.Group();scene.add(group);
  const {companion,eyes,arms}=createCompanion();scene.add(companion);
  const material = new THREE.MeshStandardMaterial({color: '#f6f5e9',roughness:.8,metalness:0,side:THREE.DoubleSide,transparent:true,opacity:.82});
  const edgeMaterial = new THREE.LineBasicMaterial({color:'#a2b39a',transparent:true,opacity:.25});
  const geometry = new THREE.PlaneGeometry(1.15,1.55,10,10);
  const positions=geometry.attributes.position;
  for(let i=0;i<positions.count;i++) {const x=positions.getX(i),y=positions.getY(i);positions.setZ(i,Math.sin(x*2.5)*.12+Math.max(0,x+y-.65)*.55);}
  geometry.computeVertexNormals();
  const edges=new THREE.EdgesGeometry(geometry,25);
  const sheets=Array.from({length:18},(_,i)=>{
    const sheet=new THREE.Group();sheet.add(new THREE.Mesh(geometry,material));sheet.add(new THREE.LineSegments(edges,edgeMaterial));
    const angle=i*2.39996;sheet.userData={angle,radius:3.8+(i%4)*.75,phase:i*.8};sheet.rotation.set(.2+(i%3)*.3,angle,.15*i);group.add(sheet);return sheet;
  });
  scene.add(new THREE.HemisphereLight('#fffdf4','#778d75',2.3));
  const sun=new THREE.DirectionalLight('#fff7dc',3.4);sun.position.set(-4,8,9);scene.add(sun);
  const fill=new THREE.DirectionalLight('#cad9c3',1.5);fill.position.set(5,-1,5);scene.add(fill);
  try {
    renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.setClearColor(0,0);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.1;
    renderer.domElement.setAttribute('aria-hidden','true');host.append(renderer.domElement);
  } catch { geometry.dispose();edges.dispose();material.dispose();edgeMaterial.dispose();return {setProgress(){},setVisible(){},dispose(){}}; }
  function resize(){const r=host.getBoundingClientRect();if(!r.width||!r.height)return;renderer.setSize(r.width,r.height,false);camera.aspect=r.width/r.height;camera.updateProjectionMatrix();}
  const observer=new ResizeObserver(resize);observer.observe(host);
  function draw(now){
    raf=0;if(disposed||!visible||document.hidden)return;
    if(now-last>(now-changed<180?15:40)){
      last=now;const t=now*.00012, p=progress;
      const orbit=.2+Math.min(p,3)*.18;
      const departure=THREE.MathUtils.smoothstep(p,.8,1.85),mobile=innerWidth<800;
      const presence=1-departure;companion.visible=presence>.002;
      companion.scale.setScalar((mobile?.87:1.18)*presence);
      companion.position.set((mobile?.55:2.75)+departure*.9,(mobile?-.15:1.12)+Math.sin(now*.0013)*.065+departure*.6,1.15);
      companion.rotation.set(-.02+Math.sin(now*.0007)*.012,-.13+Math.sin(now*.0008)*.10,-.06+Math.sin(now*.0011)*.018);
      const blinkPhase=(now*.001)%5.8,blink=Math.exp(-Math.pow((blinkPhase-4.8)/.075,2));eyes.scale.y=1-blink*.94;
      arms[0].rotation.z=Math.sin(now*.0011)*.045;arms[1].rotation.z=-Math.sin(now*.0011)*.06;
      camera.position.set(Math.sin(orbit)*1.4,1.1-p*.15,15-Math.sin(p/7*Math.PI)*1.7);camera.lookAt(0,0,0);
      group.position.x=innerWidth<800?0:2.2;group.rotation.z=-.12+p*.085;
      material.opacity=.3*(1-Math.min(1,Math.max(0,(p-5)/2))*.75);edgeMaterial.opacity=material.opacity*.48;
      sheets.forEach((sheet,i)=>{
        const {angle,radius,phase}=sheet.userData;const a=angle+p*.21;
        sheet.position.set(Math.cos(a)*radius,Math.sin(a)*radius*.57+Math.sin(t+phase)*.1,-2-Math.sin(a)*1.8);
        sheet.rotation.x=.25+Math.sin(t+phase)*.08+p*.12;sheet.rotation.y=angle+p*.27;sheet.rotation.z=.15*i+p*.1;
      });
      renderer.render(scene,camera);
    }
    raf=requestAnimationFrame(draw);
  }
  function start(){if(!raf&&!disposed&&visible&&!document.hidden)raf=requestAnimationFrame(draw);}
  function visibility(){if(document.hidden){cancelAnimationFrame(raf);raf=0;}else start();}
  document.addEventListener('visibilitychange',visibility);
  renderer.domElement.addEventListener('webglcontextlost',event=>{event.preventDefault();host.dataset.fallback='true';cancelAnimationFrame(raf);raf=0;});
  resize();start();
  return {
    setProgress(value){progress=value;changed=performance.now();},
    setVisible(value){visible=Boolean(value);if(visible)start();else{cancelAnimationFrame(raf);raf=0;}},
    dispose(){if(disposed)return;disposed=true;cancelAnimationFrame(raf);observer.disconnect();document.removeEventListener('visibilitychange',visibility);geometry.dispose();edges.dispose();material.dispose();edgeMaterial.dispose();
      const geometries=new Set(),materials=new Set();companion.traverse(node=>{if(node.geometry)geometries.add(node.geometry);for(const item of (Array.isArray(node.material)?node.material:[node.material]))if(item)materials.add(item);});geometries.forEach(item=>item.dispose());materials.forEach(item=>item.dispose());renderer.dispose();renderer.domElement.remove();},
  };
}

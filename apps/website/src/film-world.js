import * as THREE from 'three';
import { createCompanion } from './scene.js';
import { mountMemoryField } from './memory-field.js';

/** The paper companion and faint DOM records behind the foreground story. */
export function mountPaperWorld(host) {
  const companionExit = 1.85;
  let renderer, raf = 0, disposed = false, visible = true, progress = 0, last = 0, changed = 0;
  const memory = mountMemoryField(host);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, .1, 70);
  const {companion,eyes,arms}=createCompanion();scene.add(companion);
  function disposeCompanion(){
    const geometries=new Set(),materials=new Set();
    companion.traverse(node=>{if(node.geometry)geometries.add(node.geometry);for(const item of (Array.isArray(node.material)?node.material:[node.material]))if(item)materials.add(item);});
    geometries.forEach(item=>item.dispose());materials.forEach(item=>item.dispose());
  }
  scene.add(new THREE.HemisphereLight('#fffdf4','#778d75',2.3));
  const sun=new THREE.DirectionalLight('#fff7dc',3.4);sun.position.set(-4,8,9);scene.add(sun);
  const fill=new THREE.DirectionalLight('#cad9c3',1.5);fill.position.set(5,-1,5);scene.add(fill);
  try {
    renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.setClearColor(0,0);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.1;
    renderer.domElement.setAttribute('aria-hidden','true');host.append(renderer.domElement);
  } catch { disposeCompanion();return {setProgress:value=>memory.setProgress(value),setVisible:value=>memory.setVisible(value),dispose:()=>memory.dispose()}; }
  function resize(){const r=host.getBoundingClientRect();if(!r.width||!r.height)return;renderer.setSize(r.width,r.height,false);camera.aspect=r.width/r.height;camera.updateProjectionMatrix();}
  const observer=new ResizeObserver(resize);observer.observe(host);
  function draw(now){
    raf=0;if(disposed||!visible||document.hidden)return;
    if(now-last>(now-changed<180?15:40)){
      last=now;const p=progress;
      const orbit=.2+Math.min(p,3)*.18;
      const departure=THREE.MathUtils.smoothstep(p,.8,companionExit),mobile=innerWidth<800;
      const presence=1-departure;companion.visible=presence>.002;
      companion.scale.setScalar((mobile?.87:1.18)*presence);
      companion.position.set((mobile?.55:2.75)+departure*.9,(mobile?.85:1.12)+Math.sin(now*.0013)*.065+departure*.6,1.15);
      companion.rotation.set(-.02+Math.sin(now*.0007)*.012,-.13+Math.sin(now*.0008)*.10,-.06+Math.sin(now*.0011)*.018);
      const blinkPhase=(now*.001)%5.8,blink=Math.exp(-Math.pow((blinkPhase-4.8)/.075,2));eyes.scale.y=1-blink*.94;
      arms[0].rotation.z=Math.sin(now*.0011)*.045;arms[1].rotation.z=-Math.sin(now*.0011)*.06;
      camera.position.set(Math.sin(orbit)*1.4,1.1-p*.15,15-Math.sin(p/7*Math.PI)*1.7);camera.lookAt(0,0,0);
      renderer.render(scene,camera);
    }
    raf=requestAnimationFrame(draw);
  }
  function start(){if(!raf&&!disposed&&visible&&progress<companionExit&&!document.hidden)raf=requestAnimationFrame(draw);}
  function visibility(){if(document.hidden){cancelAnimationFrame(raf);raf=0;}else start();}
  document.addEventListener('visibilitychange',visibility);
  renderer.domElement.addEventListener('webglcontextlost',event=>{event.preventDefault();host.dataset.fallback='true';cancelAnimationFrame(raf);raf=0;});
  resize();start();
  return {
    setProgress(value) {
      progress = value;
      memory.setProgress(value);
      changed = performance.now();
      if (value >= companionExit) {
        renderer.domElement.hidden = true;
        cancelAnimationFrame(raf);
        raf = 0;
      } else {
        renderer.domElement.hidden = false;
        start();
      }
    },
    setVisible(value){visible=Boolean(value);memory.setVisible(visible);if(visible)start();else{cancelAnimationFrame(raf);raf=0;}},
    dispose(){if(disposed)return;disposed=true;memory.dispose();cancelAnimationFrame(raf);observer.disconnect();document.removeEventListener('visibilitychange',visibility);disposeCompanion();renderer.dispose();renderer.domElement.remove();},
  };
}

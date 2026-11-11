import { clamp, sampleTrack } from './film-motion.mjs';
export const relayDuration=6.6;

const frame=(at,x,y,scale=1,opacity=1,ry=0,rz=0,rx=0)=>({at,x,y,scale,opacity,ry,rz,rx});
export function relayHeading(time,index){
  const ease=(a,b)=>{const x=clamp((time-a)/(b-a));return x*x*(3-2*x);};
  const incoming=index===0?1:ease(index-.27,index-.02),outgoing=index===5?1:1-ease(index+.38,index+.69);
  return {opacity:incoming*outgoing,y:(1-incoming)*25-(1-outgoing)*20};
}

/** One reversible camera path, independent of scroll direction or frame rate. */
export function sampleRelay(time,{width=1440,height=900}={}){
  const t=clamp(Number.isFinite(time)?time:0,0,relayDuration),mobile=width<800;
  const x=mobile?0:width*.18,y=mobile?Math.min(100,height*.1+15):15;
  const tracks={
    watch:[frame(0,x,y,1,1,-13,-7,6),frame(.38,x,y-10),frame(1.05,x-(mobile?100:260),y+75,.52,.3,-62,-14),frame(1.5,x-190,y+180,.35,0,-95,-20)],
    phone:[frame(.25,x+240,y+120,.65,0,78,9,10),frame(.95,x,y,1,1,-8,2),frame(1.45,x,y-7,1,1,-3,0),frame(2.05,x-(mobile?95:195),y+25,.67,.85,-22,-5),frame(2.5,x-(mobile?95:195),y+25,.67,.85,-22,-5),frame(3.15,x-350,y+140,.4,0,-85,-12)],
    transcript:[frame(1.45,x+220,y+150,.6,0,65,5),frame(2.05,x+(mobile?30:110),y+20,1,1,-4,1),frame(2.5,x+(mobile?30:110),y+15),frame(3.1,x-200,y+130,.55,0,-70,-8)],
    web:[frame(2.5,x+180,y+120,.4,0,76,8,12),frame(3.05,x,y+10,1,1,-6,1,2),frame(3.45,x,y,1,1,-2,0,0),frame(4.05,x-260,y+60,.65,0,-80,-5,7)],
    mac:[frame(3.35,x+220,y+120,.55,0,78,6,10),frame(4.05,x,y-15,1,1,-5,-1,2),frame(4.5,x,y-15,1,1,0,0,0),frame(5.15,x,y-100,.5,.2,18,-3,12),frame(6.6,x,y-100,.5,.15,18,-3,12)],
    photo:[frame(0,x+(mobile?100:230),y+70,.8,.7,12,12),frame(.55,x+180,y+100,.7,.5,20,15),frame(1.6,x+250,y+160,.4,0,45,20)],
  };
  for(let i=0;i<4;i++){
    if(mobile){
      const at=4.75+i*.4;
      tracks['card'+i]=[frame(at-.3,160,y+70,.7,0,60,8),frame(at,0,y+15,1,1,-3,i%2?1:-1),frame(at+.2,0,y+10,1,1),...(i===3?[frame(6.6,0,y+10,1,1)]:[frame(at+.6,-160,y-90,.65,0,-55,-8)])];
    }else{
      const spread=i%2?Math.min(200,width*.18):-Math.min(190,width*.18),row=i<2?-110:145;
      tracks['card'+i]=[frame(4.35+i*.12,x+spread*1.3,y+row+120,.5,0,40,(i%2?1:-1)*12),frame(5+i*.12,x+spread,y+row,1,1,(i%2?1:-1)*5,(i%2?1:-1)*3),frame(6.6,x+spread,y+row,1,1,0,(i%2?1:-1)*2)];
    }
  }
  const poses=Object.fromEntries(Object.entries(tracks).map(([key,frames])=>[key,sampleTrack(frames,t)]));
  if(mobile){
    const fit=Math.min(1,(height-330)/430,width/390);
    for(const [key,p] of Object.entries(poses)){if(!key.startsWith('card'))p.scale*=Math.max(.65,fit);}
  }
  return poses;
}

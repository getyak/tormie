// Offline illustration of the review states; this is not an HTML screenshot.
// node render-board.cjs <path-to-bundled-node-modules> [output.png]
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const runtimeRequire = createRequire(path.join(path.resolve(process.argv[2]), '_design_runtime.cjs'));
const { createCanvas, loadImage, GlobalFonts } = runtimeRequire('@napi-rs/canvas');
GlobalFonts.registerFromPath('/System/Library/Fonts/Supplemental/Arial.ttf', 'Preview Sans');
GlobalFonts.registerFromPath('/System/Library/Fonts/Supplemental/Arial Bold.ttf', 'Preview Sans');
const sharp = runtimeRequire('sharp');
const icons = JSON.parse(fs.readFileSync(path.join(__dirname, 'icons.json'), 'utf8'));
const palette = { paper:'#f5f4ef', ink:'#252a28', green:'#375a4b', sage:'#bedac5', muted:'#aab3ad', white:'#f7f9f7' };
const canvas=createCanvas(2640,2240),c=canvas.getContext('2d');c.scale(2,2);
function rounded(x,y,w,h,r,color){c.fillStyle=color;c.beginPath();c.roundRect(x,y,w,h,r);c.fill();}
function text(value,x,y,size=16,color=palette.ink,weight=400,align='left',family='Preview Sans'){c.fillStyle=color;c.font=`${Math.floor(weight/100)*100} ${size}px "${family}"`;c.textAlign=align;c.textBaseline='top';c.fillText(value,x,y);}
function lines(value,x,y,width,size=14,color='#59685d',weight=400,align='left',family='Preview Sans'){
 c.font=`${Math.floor(weight/100)*100} ${size}px "${family}"`;let output=[];
 for(const para of value.split('\n')){let line='';for(const word of para.split(' ')){let next=line?line+' '+word:word;if(line&&c.measureText(next).width>width){output.push(line);line=word;}else line=next;}output.push(line);}
 output.forEach((line,i)=>text(line,x,y+i*size*1.35,size,color,weight,align,family));return output.length*size*1.35;
}
const images=new Map();
async function icon(name,x,y,size,color){const key=name+color;let image=images.get(key);if(!image){const png=await sharp(Buffer.from(icons[name].replaceAll('currentColor',color))).resize(192,192).png().toBuffer();image=await loadImage(png);images.set(key,image);}c.drawImage(image,x,y,size,size);}
function pill(label,color='neutral'){rounded(12,190,174,44,22,color==='primary'?palette.sage:color==='stop'?'#4c211f':'#202522');text(label,99,203,16,color==='primary'?'#101d14':color==='stop'?'#ffb9b3':palette.white,550,'center','Preview Sans');}
async function watch(x,y,state){c.save();c.translate(x,y);c.scale(1.15,1.15);rounded(0,0,198,242,44,'#000');text('Tormie',14,22,13,palette.muted,550,'left','Preview Sans');text('9:41',184,22,13,palette.white,500,'right','Preview Sans');
 switch(state){
 case 'ready':rounded(55,57,88,88,44,palette.sage);await icon('mic',81.5,83.5,35,'#101d14');text('Record',99,154,18,palette.white,550,'center','Preview Sans');pill('Recents');break;
 case 'recording':text('Recording',99,57,14,palette.muted,500,'center','Preview Sans');text('00:12',99,81,38,palette.white,450,'center','Preview Sans');[7,15,25,12,32,21,12,27,18,8].forEach((h,i)=>rounded(61+i*8,141-h/2,4,h,2,palette.sage));pill('Finish','stop');await icon('square',65,206,11,'#ffb9b3');break;
 case 'saved':case 'offline':await icon('check',84,64,30,palette.sage);text('Saved on Watch',99,108,18,palette.white,600,'center','Preview Sans');text(state==='offline'?'Will sync with iPhone.':'12 seconds',99,136,13,palette.muted,400,'center','Preview Sans');pill('Record again','primary');break;
 case 'recents':for(const [i,label,scope]of [[0,'09:41 · Voice · 0:12','On Watch'],[1,'09:36 · Voice · 0:28','On iPhone']]){text(label,14,58+i*60,14,palette.white,500,'left','Preview Sans');text(scope,14,79+i*60,12,palette.muted,400,'left','Preview Sans');rounded(14,104+i*60,170,1,0,'#262d28');}pill('Record','primary');break;
 case 'reminder':await icon('bell',86,59,26,palette.sage);text('Time to revisit.',99,105,19,palette.white,600,'center','Preview Sans');text('A record you chose.',99,135,14,palette.muted,400,'center','Preview Sans');pill('Review','primary');break;
 case 'review':text('Nov 5 · version 1',14,58,12,palette.muted,400,'left','Preview Sans');lines('Leave a little space\nfor the unexpected.',14,85,172,18,palette.white,500,'left','Preview Sans');text('Your saved words',14,145,12,palette.muted,400,'left','Preview Sans');pill('Mark reviewed');break;
 case 'interrupted':await icon('mic-off',85,58,28,palette.muted);text('Recording stopped',99,106,18,palette.white,600,'center','Preview Sans');lines('12 seconds saved\non Watch.',99,134,174,14,palette.muted,400,'center','Preview Sans');pill('Record again','primary');break;
 }c.restore();}
(async()=>{
 rounded(0,0,1320,1120,0,palette.paper);
 text('Tormie',48,34,23,palette.ink,650);text('APPLE WATCH / VOICE & NOTIFICATIONS',1272,41,12,'#647267',500,'right');
 text('A THOUGHT, WITHIN REACH',48,103,11,palette.green,600);text('Say it. Keep moving.',48,129,57,palette.ink,600);
 text('One clear action, then back to your day.',48,202,19,'#58675d');

 const states=[['01','Ready','ready','Tap once. No hold, mode picker or countdown.'],['02','Recording','recording','Elapsed time, measured input and one Finish action.'],['03','Saved on Watch','saved','A local receipt. Keep the next thought within reach.'],['04','Recents','recents','Originals remain reachable, with an honest saved scope.'],['05','Reminder','reminder','Generic notification. Review validates the exact source.'],['06','Your saved words','review','Authenticated version. Scroll for source and snooze.'],['07','Phone out of range','offline','Save offline. Delayed sync is not a failed capture.'],['08','Interrupted','interrupted','Keep recovered audio. Restart only with a new tap.']];
 for(let i=0;i<states.length;i++){const [n,label,state,caption]=states[i];const x=48+(i%4)*312,y=i<4?260:695;text(n,x,y,14,'#748276');text(label,x+29,y,14,palette.ink,600);await watch(x+30,y+33,state);lines(caption,x+10,y+329,265,13);}
 rounded(48,641,1224,1,0,'#dce2d9');text('A gentle tap. A useful next step.',48,658,24,palette.ink,550);
 rounded(48,1087,1224,1,0,'#dce2d9');text('DESIGN PROPOSAL · GET-390 · ALL CONTENT SYNTHETIC · ORIGINAL AUDIO FIRST',48,1101,10,palette.green,550);text('Offline illustration · not a native or browser screenshot',1272,1101,10,'#637367',400,'right');
 const destination=process.argv[3]||path.join(__dirname,'overview.png');fs.writeFileSync(destination,canvas.toBuffer('image/png'));console.log(destination);
})().catch(error=>{console.error(error);process.exitCode=1;});

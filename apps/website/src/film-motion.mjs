export const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
export function sampleHeading(time,index) {
  const ease=(a,b)=>{const x=clamp((time-a)/(b-a));return x*x*(3-2*x);};
  const incoming=index===0?1:ease(index-.32,index-.02);
  const outgoing=index===6?1:1-ease(index+.35,index+.65);
  return {opacity:incoming*outgoing,y:(1-incoming)*35-(1-outgoing)*25};
}
const defaults = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, scale: 1, opacity: 1 };
/** Interpolate persistent objects, including between narrative beats. */
export function sampleTrack(frames, time) {
  let state = { ...defaults };
  const expanded = frames.map(frame => (state = { ...state, ...frame }));
  const right = expanded.findIndex(frame => frame.at >= time);
  if (right <= 0) return { ...(expanded[right === 0 ? 0 : expanded.length - 1]) };
  const a = expanded[right - 1], b = expanded[right];
  const raw = clamp((time - a.at) / (b.at - a.at));
  const mix = raw * raw * (3 - 2 * raw);
  return Object.fromEntries(Object.keys(defaults).map(key => [key, a[key] + (b[key] - a[key]) * mix]));
}
const frame = (at, x, y, scale = 1, opacity = 1, ry = 0, rz = 0, rx = 0, z = 0) => ({ at, x, y, scale, opacity, ry, rz, rx, z });
export function sampleFilm(time, { width = 1440, height = 900 } = {}) {
  const t = clamp(Number.isFinite(time) ? time : 0, 0, 7), mobile = width < 800;
  const ratio = mobile ? Math.min(width / 390, 1.15) : Math.min(width / 1440, 1.2);
  const tracks = mobile ? {
    import: [frame(0, 0, 90, 1, 1, -8, -3), frame(.9, 60, 230, .6, 0, 30, 12)],
    original: [frame(0, 300, 220, .7, 0, -40, 12), frame(.9, 0, 75, 1, 1, -5, -2), frame(1.6, -8, 60), frame(2.05, -100, -60, .3, .7, 9, -7), frame(2.85, -100, -60, .3, .7), frame(3.35, 20, 190, .3, .4, 30, 12), frame(4, 50, 250, .2, 0)],
    prior0: [frame(0, 20, 70, .45, 0, -25, 12), frame(1, 150, 80, .65, .3, -35, 10), frame(2.05, 20, 155, 1, 1, -5, 2), frame(2.3, 20, 155), frame(2.7, -340, 80, .8, 0, 25, -10), frame(3.35, -30, 150, .3, .4, 30, -12), frame(4, -60, 240, .2, 0)],
    prior1: [frame(0, -15, 100, .45, 0, 25, -12), frame(1, -150, 160, .65, .3, 35, -10), frame(2.25, 340, 155, .8, 0, -25, 8), frame(2.7, 10, 155, 1, 1, -5, -2), frame(2.9, 10, 155), frame(3.35, 60, 150, .3, .4, 30, 12), frame(4, 90, 240, .2, 0)],
    packet: [frame(2.5, 0, 140, .45, 0, 75, -10), frame(2.98, 0, 110, .65, 0, 35, -6), frame(3.3, 0, 70, 1, 1, -3, -2), frame(3.8, -30, 180, .55, .5, 15, -8), frame(4.4, -90, 220, .38, 0), frame(5, -105, -100, .38, 1, -12, -9), frame(5.65, -90, -100, .38), frame(6.4, -30, 200, .15, 0)],
    reply: [frame(3.35, 30, 240, .7, 0, -20, 5, 12), frame(4.1, 0, 85, 1, 1, -3, -1), frame(4.65, 0, 70), frame(5.25, -160, -50, .55, 0, 25, -10)],
    captions: [frame(4.5, 320, 160, .7, 0, -35, 7), frame(5.15, 8, 85, 1, 1, -3, 1), frame(5.65, 8, 80), frame(6.4, -210, -10, .35, 0, 30, -12)],
    gallery: [frame(5.7, 60, 240, .4, 0, -35, 7, 18), frame(6.25, 20, 120, .76, 1, -12, 3, 5), frame(6.8, 0, 20, 1, 1), frame(7, 0, 20)],
  } : {
    import: [frame(0, 290, 60, 1, 1, -14, -5, 8), frame(.9, 350, 220, .6, 0, 35, 12, 20)],
    original: [frame(0, 720, 250, .65, 0, -35, 14, 12), frame(.85, 300, 20, 1.08, 1, -7, -3, 4), frame(1.4, 270, 10), frame(2.2, -5, 10, .92, 1, 8, -5), frame(2.75, -5, 10), frame(3.3, 260, 140, .4, .85, 30, -12, 15), frame(4.3, 380, 220, .25, 0, 60, -20)],
    prior0: [frame(0, 280, 20, .6, 0, -35, -12, 15), frame(.9, 520, -120, .7, .3, -25, 12), frame(2.1, 390, -140, .95, 1, -6, 4), frame(2.75, 390, -140), frame(3.3, 190, 110, .42, .85, -25, 12), frame(4.2, -70, 220, .25, 0)],
    prior1: [frame(0, 310, 100, .6, 0, 25, 10, 15), frame(.9, 500, 200, .7, .3, 30, -12), frame(2.1, 390, 160, .95, 1, -6, -4), frame(2.75, 390, 160), frame(3.3, 340, 110, .42, .85, 25, -12), frame(4.2, 550, 220, .25, 0)],
    packet: [frame(2.55, 290, 80, .45, 0, 78, -12), frame(2.98, 290, 60, .65, 0, 35, -6), frame(3.3, 280, 25, 1, 1, -5, -2), frame(3.8, 140, 110, .75, .6, -12, -7), frame(4.4, -120, 170, .38, 0), frame(5.1, -40, 30, .57, 1, 10, -7), frame(5.65, -40, 30, .57), frame(6.4, 80, 210, .15, 0, 50, -20)],
    reply: [frame(3.3, 330, 230, .75, 0, -20, 7, 15), frame(4.1, 290, 10, 1, 1, -4, 0), frame(4.65, 250, 10), frame(5.25, -100, -180, .55, 0, 30, -15, 15)],
    captions: [frame(4.45, 760, 80, .75, 0, -35, 8, 8), frame(5.1, 350, 15, 1, 1, -5, 1), frame(5.65, 350, 15), frame(6.4, -300, -40, .35, 0, 35, -15, 10)],
    gallery: [frame(5.6, 400, 250, .4, 0, -35, 8, 18), frame(6.2, 280, 50, .78, 1, -12, 3, 6), frame(6.8, 240, 0, 1, 1), frame(7, 240, 0)],
  };
  const poses = Object.fromEntries(Object.entries(tracks).map(([name, points]) => {
    const pose = sampleTrack(points, t);pose.x *= ratio;pose.y *= ratio * Math.min(1, height / (mobile ? 844 : 800));return [name, pose];
  }));
  for(let i=0;i<3;i++) {
    const spread = (i - 1) * (mobile ? 90 : 175);
    poses[`print${i}`] = sampleTrack([frame(3.65, (mobile ? 0 : 290) + spread, 200, .35, 0, (i-1)*15, (i-1)*12),frame(4.45, (mobile ? 0 : 280) + spread, 235, mobile ? .68 : 1, 1, (i-1)*-7, (i-1)*8),frame(5.25, (mobile ? 0 : 230) + spread, 250, .6, .75, -15, (i-1)*5),frame(6.1, (mobile ? 0 : 170) + spread, 80, .8, .75, 0, 0),frame(6.65, (mobile ? 0 : 170) + spread, 65, .85, 0)],t);
    poses[`print${i}`].x *= ratio;poses[`print${i}`].y *= ratio*Math.min(1,height/(mobile?844:800));
  }
  if(mobile&&height<=740)poses.captions.y+=35;
  return poses;
}

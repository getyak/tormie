import { clamp, sampleTrack } from './film-motion.mjs';

const kinds = ['voice', 'text', 'photo', 'video', 'place'];
const times = [0, 1.15, 2.35, 3.3, 4.4, 5.4, 7];
const focus = ['voice', 'text', 'text', 'place', 'text', 'photo', 'photo'];

export function memoryChapter(time) {
  return Math.min(6, Math.round(clamp(Number.isFinite(time) ? time : 0, 0, 7)));
}

/** Shared scroll time gives the background the same reversible rhythm as the film. */
export function sampleMemoryField(time, { width = 1440, height = 900 } = {}) {
  const t = clamp(Number.isFinite(time) ? time : 0, 0, 7), mobile = width < 800;
  // Each chapter reshuffles the perimeter, leaving the title and foreground clear.
  // Tuples contain normalized center x/y, scale, opacity and paper angle.
  const tracks = mobile ? {
    voice: [[.08,.48,1,.62,-7],[.03,.53,.9,.35,-3],[.04,.47,.85,.32,4],[.12,.58,.72,.24,1],[.06,.47,.85,.30,-4],[.02,.53,.8,.28,-6],[.02,.53,.75,.20,-3]],
    text: [[.91,.36,.95,.48,7],[.88,.37,1.07,.72,2],[.92,.40,1,.62,-3],[.95,.38,.8,.25,5],[.9,.39,1,.57,-3],[.94,.35,.8,.24,4],[.95,.38,.75,.18,2]],
    photo: [[.08,.78,1,.60,-7],[.03,.76,.9,.40,-3],[.1,.80,.95,.42,5],[.07,.79,.8,.30,3],[.02,.81,.9,.38,-4],[.14,.79,1.1,.76,-3],[.07,.80,.9,.42,-5]],
    video: [[.94,.81,.95,.52,8],[.97,.82,.86,.35,3],[.92,.83,.95,.42,-4],[.96,.82,.8,.24,-2],[.96,.82,.85,.32,5],[.93,.83,1,.52,4],[.97,.82,.85,.24,2]],
    place: [[.52,.87,1,.45,-3],[.43,.87,.9,.35,3],[.51,.86,.95,.47,-2],[.53,.86,1.06,.68,1],[.48,.87,.9,.34,-3],[.52,.87,.9,.50,2],[.50,.87,.85,.30,0]],
  } : {
    voice: [[.13,.18,1,.66,-8],[.10,.16,.9,.42,-3],[.15,.16,.95,.40,3],[.23,.16,.8,.30,1],[.13,.15,.9,.32,-4],[.08,.18,.85,.28,-6],[.10,.17,.8,.22,-3]],
    text: [[.87,.18,1,.54,7],[.84,.22,1.08,.76,2],[.88,.17,1,.64,-3],[.83,.16,.8,.32,5],[.88,.21,1.03,.66,-3],[.91,.18,.85,.30,4],[.90,.17,.8,.24,2]],
    photo: [[.045,.75,1,.64,-7],[.07,.78,.92,.46,-3],[.10,.73,1,.50,5],[.19,.78,.85,.32,3],[.07,.78,.95,.46,-4],[.07,.72,1.15,.82,-3],[.07,.76,1,.48,-5]],
    video: [[.96,.75,1,.56,8],[.97,.79,.9,.38,3],[.95,.76,1,.48,-4],[.90,.80,.85,.30,-2],[.97,.78,.9,.36,5],[.96,.75,1.05,.58,4],[.98,.80,.9,.28,2]],
    place: [[.48,.85,1,.50,-3],[.42,.85,.95,.42,3],[.55,.85,1,.54,-2],[.50,.82,1.1,.75,1],[.43,.85,.9,.40,-3],[.48,.86,.95,.56,2],[.42,.85,.9,.32,0]],
  };
  const poses = Object.fromEntries(kinds.map(kind => [kind, sampleTrack(tracks[kind].map(([x,y,scale,opacity,rz],index) => ({ at:times[index], x:x*width, y:y*height, scale, opacity, rz })), t)]));
  poses.place.y=Math.min(poses.place.y,height-(mobile?110:130));
  return { poses, focus: focus[memoryChapter(t)], chapter: memoryChapter(t) };
}

// One input packet every 40 ms. All rate conversion stays in the audio graph.
// Use the actual hardware rate (including 44.1 kHz and Bluetooth devices).
export class LiveAudio extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = false;
    this.samples = new Int16Array(960);
    this.pos = this.sum = this.weight = 0;
    this.inPeak = this.outPeak = 0;
    this.queue = new Float32Array(12000);
    this.head = this.count = this.phase = 0;
    this.primed = false;
    this.port.onmessage = ({data}) => {
      if (data === 'interrupt') {
        this.head = this.count = this.phase = this.outPeak = 0;
        this.primed = false;
        return;
      }
      if (typeof data === 'boolean') {
        this.enabled = data;
        this.pos = this.sum = this.weight = this.inPeak = 0;
        return;
      }
      const pcm = new Int16Array(data);
      // Drop old sound after a stalled renderer. Do not play stale words.
      if (this.count + pcm.length > this.queue.length) {
        this.head = this.count = this.phase = 0;
        this.primed = false;
      }
      for (const sample of pcm) {
        this.queue[(this.head+this.count++)%this.queue.length] = sample/32768;
      }
      if (this.count >= 1200) this.primed = true;
    };
  }
  process(inputs,outputs) {
    const mic = inputs[0][0], speaker = outputs[0][0];
    const step = 24000 / sampleRate;
    for (let i=0;i<speaker.length;i++) {
      if (this.primed) {
        const next = (this.head+1)%this.queue.length;
        const value = this.queue[this.head]*(1-this.phase)+this.queue[next]*this.phase;
        speaker[i] = value;
        this.outPeak = Math.max(this.outPeak, Math.abs(value));
        this.phase += step;
        const move = Math.floor(this.phase);
        this.head = (this.head+move)%this.queue.length;
        this.phase -= move;
        this.count -= move;
        if (this.count < 2) this.primed = false;
      }
      const value = this.enabled ? mic?.[i] || 0 : 0;
      let left = step;
      while (left > 0) {
        const portion = Math.min(left,1-this.weight);
        this.sum += value*portion;
        this.weight += portion;
        left -= portion;
        if (this.weight < 1) break;
        this.inPeak = Math.max(this.inPeak, Math.abs(this.sum));
        this.samples[this.pos++] = Math.round(Math.max(-1,Math.min(1,this.sum))*32767);
        this.sum = this.weight = 0;
        if (this.pos === this.samples.length) {
          const pcm = this.enabled && mic ? this.samples.buffer : null;
          this.port.postMessage({pcm,input:this.inPeak,output:this.outPeak},pcm?[pcm]:[]);
          if (pcm) this.samples = new Int16Array(960);
          this.pos = this.inPeak = this.outPeak = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('live-audio',LiveAudio);

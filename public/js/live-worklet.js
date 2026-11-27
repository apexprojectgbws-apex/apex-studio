// APEX live voice: AudioWorklet that hands microphone audio to the page in small blocks.
// It only copies samples; all the listening logic lives in live.js.
class ApexCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(1024);
    this.filled = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length) {
      let read = 0;
      while (read < channel.length) {
        const take = Math.min(channel.length - read, this.block.length - this.filled);
        this.block.set(channel.subarray(read, read + take), this.filled);
        this.filled += take;
        read += take;
        if (this.filled === this.block.length) {
          this.port.postMessage(this.block.slice(0));
          this.filled = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('apex-capture', ApexCapture);

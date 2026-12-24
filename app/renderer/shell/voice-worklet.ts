// AudioContext が 16kHz、入力がモノラル。音のスレッドで符号付き16ビットにする
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

class VoiceProcessor extends AudioWorkletProcessor {
  process(inputs: Float32Array[][]): boolean {
    const mono = inputs[0]?.[0];
    if (mono) {
      const samples = Int16Array.from(mono, (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32768))));
      this.port.postMessage(samples, [samples.buffer]);
    }
    return true;
  }
}
registerProcessor("octree-voice", VoiceProcessor);

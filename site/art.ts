// アプリの準備の画面と同じ、雪山の湖。1ドットごとに、色の番号を返す
import { lake } from "../app/renderer/shell/scenes/lake";
import { dither, fbm, noise, random, type Draw } from "../app/renderer/shell/scenes/paint";

export type Shot = Uint8Array<ArrayBuffer>;
export interface Ask {
  W: number;
  H: number;
  t: number;
}

export function createArt(): (ask: Ask) => Shot {
  let size = "",
    tone = new Float32Array(),
    grain: Float32Array = tone,
    draw: Draw = () => {};
  return ({ W, H, t }) => {
    if (size !== `${W}x${H}`) {
      size = `${W}x${H}`;
      tone = new Float32Array(W * H);
      grain = dither(W, H);
      draw = lake.paint({ W, H, rand: random(38), noise, fbm });
    }
    draw(t, tone);
    return Uint8Array.from(tone, (v, i) => v + grain[i]!);
  };
}

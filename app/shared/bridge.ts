import type { OctreeEvent } from "./events";
import type { OpReply } from "./ops";
import type { VoiceBridge } from "./voice";

// preload が window.octree に置くもの
export interface OctreeBridge {
  call(op: string, input: unknown): Promise<OpReply>;
  // 受け取りをやめる関数を返す
  on(listener: (event: OctreeEvent) => void): () => void;
  // クリップボードに写す。読むことはできない
  copy(text: string): Promise<void>;
  voice: VoiceBridge;
}

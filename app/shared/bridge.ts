import type { OctreeEvent } from "./events";
import type { OpReply } from "./ops";

// preload が window.octree に置くもの
export interface OctreeBridge {
  call(op: string, input: unknown): Promise<OpReply>;
  // 受け取りをやめる関数を返す
  on(listener: (event: OctreeEvent) => void): () => void;
}

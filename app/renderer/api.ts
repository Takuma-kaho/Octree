import type { OctreeBridge } from "@shared/bridge";
import type { ErrorCode } from "@shared/codes";
import type { OctreeEvent } from "@shared/events";
import type { OpInput, OpName, OpOutput } from "@shared/ops";

declare global {
  interface Window {
    octree: OctreeBridge;
  }
}

export class OpError extends Error {
  constructor(
    readonly op: OpName,
    readonly code: ErrorCode,
    readonly hint: string
  ) {
    super(`${op}: ${code}`);
  }
}

// 画面から裏を呼ぶ道はここだけ。操作の定義から、引数と答えの型が決まる
export const api = {
  async call<N extends OpName>(op: N, input: OpInput<N>): Promise<OpOutput<N>> {
    const reply = await window.octree.call(op, input);
    if (!reply.ok) throw new OpError(op, reply.error.code, reply.error.hint);
    return reply.value as OpOutput<N>;
  },
  on: <T extends OctreeEvent["type"]>(
    type: T,
    listener: (event: Extract<OctreeEvent, { type: T }>) => void
  ): (() => void) =>
    window.octree.on((event) => {
      if (event.type === type) listener(event as Extract<OctreeEvent, { type: T }>);
    })
};

import { afterEach } from "vitest";
import type { OctreeEvent } from "@shared/events";
import type { DemoImmediateOp as ImmediateOp } from "../../app/main/ops/registry";
import type { OpInput, OpOutput } from "@shared/ops";
import { createBackend } from "../../app/main/ops/entry";
export function fixture() {
  let now = 1800000000000;
  const events: OctreeEvent[] = [];
  const backend = createBackend({ clock: () => now, emit: (event) => events.push(event) });
  afterEach(() => backend.close());
  function call<N extends ImmediateOp>(name: N, input: OpInput<N>): OpOutput<N> {
    const result = backend.call(name, input);
    if (!result.ok) throw Error(name + " " + result.error.code + " " + result.error.hint);
    return result.value as OpOutput<N>;
  }
  return {
    ...backend,
    invoke: backend.call,
    events,
    call,
    advance: (ms: number) => {
      now += ms;
      backend.tick();
    }
  };
}

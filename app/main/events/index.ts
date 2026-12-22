import type { OctreeEvent } from "@shared/events";

// 窓が閉じても、確定した操作を失敗として再試行させない。
export function publish(events: OctreeEvent[], emit?: (event: OctreeEvent) => void) {
  if (!emit) return;
  for (const event of events) {
    try {
      emit(event);
    } catch {
      continue;
    }
  }
}

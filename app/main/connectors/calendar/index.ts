import type { Screen } from "..";
import { fail } from "../../ops/context";
import type { Connector } from "../types";

// Google カレンダー（段階6の実装計画 3章）
export function calendar(screen: Screen): Connector {
  void screen;
  const later = () => Promise.resolve().then(() => fail("not_connected"));
  return {
    connect: later,
    scopes: later,
    fetch: later,
    search: later,
    read: later,
    lookup: later,
    send: later
  };
}

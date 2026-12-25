import type { Screen } from "..";
import { fail } from "../../ops/context";
import type { Connector } from "../types";

// 中身はこのあと作る
export function linear(screen: Screen, base = "https://api.linear.app/graphql", clock = Date.now): Connector {
  void [screen, base, clock];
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

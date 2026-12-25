import type { Screen } from "..";
import { fail } from "../../ops/context";
import type { Connector } from "../types";

export function x(screen: Screen, base = "https://api.x.com", clock = Date.now): Connector {
  void [screen, base, clock];
  const none = () => Promise.resolve().then(() => fail("not_connected"));
  return { connect: none, scopes: none, fetch: none, search: none, read: none, lookup: none, send: none };
}

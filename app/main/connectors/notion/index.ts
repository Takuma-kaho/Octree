import { fail } from "../../ops/context";
import type { Connector } from "../types";

export function notion(base = "https://api.notion.com", clock = Date.now): Connector {
  void [base, clock];
  const none = () => Promise.resolve().then(() => fail("not_connected"));
  return { connect: none, scopes: none, fetch: none, search: none, read: none, lookup: none, send: none };
}

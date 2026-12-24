import { fail } from "../../ops/context";
import type { Connector } from "../types";

const later = () => Promise.resolve().then(() => fail("not_connected"));
export function github(): Connector {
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

import { expect, it, vi } from "vitest";
import { serveRenderer } from "../../app/main/protocol";
const { handle } = vi.hoisted(() => ({
  handle: vi.fn<(scheme: string, handler: (request: Request) => Promise<Response>) => void>()
}));
vi.mock("electron", () => ({
  protocol: { handle },
  net: { fetch: () => Promise.resolve(new Response("index")) }
}));
it("スクリプトは同じ出どころでも同梱のassetsだけに限る", async () => {
  serveRenderer("/renderer");
  const response = await handle.mock.calls[0]![1](new Request("app://octree/"));
  expect(response.headers.get("content-security-policy")?.split("; ")).toContain(
    "script-src app://octree/assets/"
  );
});

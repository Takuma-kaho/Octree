import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer, get } from "node:http";
import { expect, it, onTestFinished, vi } from "vitest";
import { browserLogin } from "../../app/main/connectors/browser-login";

function fixture() {
  const opened = Promise.withResolvers<URL>();
  const flow = browserLogin({ language: () => "ja", open: (url) => opened.resolve(new URL(url)) });
  onTestFinished(flow.cancel);
  const config = {
    name: "Calendar",
    authorize: "http://127.0.0.1/authorize",
    token: "http://127.0.0.1/token",
    client_id: "client",
    client_secret: "secret",
    scopes: ["read"]
  };
  return { flow, opened: opened.promise, config };
}
it("戻り先、方式、使い捨ての印を確認し、交換中の再利用も断る", async () => {
  const { flow, opened, config } = fixture();
  const exchange = Promise.withResolvers<URLSearchParams>(),
    release = Promise.withResolvers<void>();
  const server = createServer((req, res) => {
    let data = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      data += chunk;
    });
    req.on("end", () => {
      exchange.resolve(new URLSearchParams(data));
      res.end(JSON.stringify({ access_token: "access" }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    release.resolve();
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error();
  const done = flow.login({ ...config, token: "http://127.0.0.1:" + addr.port + "/token" }, async (t) => {
    await release.promise;
    return t.access_token;
  });
  const url = await opened,
    p = url.searchParams;
  expect(url.href).not.toContain("secret");
  expect(p.get("code_challenge_method")).toBe("S256");
  const back = p.get("redirect_uri") + "?code=ok&state=",
    target = back + p.get("state");
  expect((await fetch(back + "wrong")).status).toBe(400);
  expect((await fetch(target + "&state=again")).status).toBe(400);
  expect((await fetch(target, { method: "POST" })).status).toBe(400);
  const status = await new Promise<number | undefined>((resolve, reject) => {
    get(target, { headers: { Host: "wrong.invalid" } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", reject);
  });
  expect(status).toBe(400);
  const first = fetch(target);
  const fields = await exchange.promise;
  expect(createHash("sha256").update(fields.get("code_verifier")!).digest("base64url")).toBe(
    p.get("code_challenge")
  );
  expect((await fetch(target)).status).toBe(400);
  release.resolve();
  expect(await done).toBe("access");
  const res = await first;
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.text()).toContain("Calendar をつなぎました");
});
it("待ち直しとキャンセルで前の許可を取り消す", async () => {
  const { flow, opened, config } = fixture();
  const start = () =>
    expect(flow.login(config, () => Promise.resolve())).rejects.toMatchObject({ code: "timeout" });
  const first = start();
  await opened;
  const second = start();
  await first;
  flow.cancel();
  await second;
});
it("10分で期限切れになる", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const { flow, opened, config } = fixture();
    const done = expect(flow.login(config, () => Promise.resolve())).rejects.toMatchObject({
      code: "timeout"
    });
    await opened;
    vi.advanceTimersByTime(600000);
    await done;
  } finally {
    vi.useRealTimers();
  }
});

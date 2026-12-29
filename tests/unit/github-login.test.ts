import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { githubLogin } from "../../app/main/connectors/github/login";
import { github } from "../../app/main/connectors/github";
import { githubDialogs } from "../../app/main/git/dialogs";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "octree-gh-"));
  vi.stubEnv("PATH", dir);
  vi.stubEnv("GH_CONFIG_DIR", dir);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
function fake(script: string, program = "gh") {
  writeFileSync(join(dir, program), "#!/bin/sh\n" + script, { mode: 0o700 });
}
const waiting = `
if [ "$2" = token ]; then exit 1; fi
[ "$2" = login ] && [ "$GH_BROWSER" = /usr/bin/true ] && [ "$BROWSER" = /usr/bin/true ] || exit 1
case "$*" in *"--scopes repo"*) ;; *) exit 1;; esac
echo "First copy your one-time code: ABCD-1234" >&2
echo "Open https://github.com/login/device" >&2
`;
it("handles missing gh and an existing session", async () => {
  const login = githubLogin();
  expect((await login.start()).state).toBe("unavailable");
  fake("echo fake");
  expect((await login.start()).state).toBe("signed_in");
  await login.finished();
});
it("reuses the pending code and waits for completion", async () => {
  fake(waiting + "/bin/sleep 0.1");
  const login = githubLogin();
  const first = login.start();
  expect(login.start()).toBe(first);
  expect(await first).toEqual({
    state: "waiting",
    code: "ABCD-1234",
    url: "https://github.com/login/device"
  });
  await login.finished();
});
it("terminates a pending process on stop or timeout", async () => {
  fake(waiting + "/bin/sleep 30");
  const login = githubLogin();
  await login.start();
  login.stop();
  await expect(login.finished()).rejects.toMatchObject({ code: "auth_expired" });
  const timed = githubLogin(500);
  await timed.start();
  await expect(timed.finished()).rejects.toMatchObject({ code: "timeout" });
});
it("uses the selected gh account without retaining its token", async () => {
  fake(`case "$*" in
 "api user --hostname github.com") echo '{"login":"alice"}';;
 "auth token --hostname github.com") echo initial;;
 "auth token --hostname github.com --user alice") echo selected;;
 *) exit 1;;
 esac`);
  const auth: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    auth.push(req.headers.authorization);
    res.end("[]");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    const api = github("http://127.0.0.1:" + addr.port);
    const account = await api.connect({});
    expect(account.credential).toEqual({});
    await api.scopes(account);
    expect(auth).toEqual(["Bearer initial", "Bearer selected"]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
it("uses the configured token for clone without gh", async () => {
  fake(
    `[ "$GIT_CONFIG_VALUE_2" = false ] && [ "$GIT_CONFIG_VALUE_0" = "Authorization: Basic ${Buffer.from("x-access-token:fake").toString("base64")}" ]`,
    "git"
  );
  await githubDialogs(() => Promise.resolve("fake")).cloneRepo("https://github.com/org/repo", dir);
});

it("Git がなくても、新しいフォルダを作れる", async () => {
  vi.resetModules();
  const { githubDialogs } = await import("../../app/main/git/dialogs");
  await githubDialogs().createFolder(join(dir, "Notes"));
  expect(readdirSync(join(dir, "Notes"))).toEqual([]);
  await expect(githubDialogs().cloneRepo("https://example.org/a/b", join(dir, "b"))).rejects.toMatchObject({
    code: "not_connected"
  });
});

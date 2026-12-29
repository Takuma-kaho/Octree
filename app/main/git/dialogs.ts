import { mkdir } from "node:fs/promises";
import { githubApi } from "../connectors/github/api";
import { z } from "zod";
import type { Dialogs } from "../files/storage";
import { fail, Failure } from "../ops/context";
import { command } from "./command";

async function login() {
  const token = await command("gh", ["auth", "token", "--hostname", "github.com"]);
  return token || fail("not_connected", "Run gh auth login and try again.");
}
const repository = z.object({
  name: z.string(),
  html_url: z.string(),
  private: z.boolean(),
  updated_at: z.string()
});
export function githubDialogs(
  configured?: () => Promise<string | null | undefined>
): Pick<Dialogs, "createFolder" | "cloneRepo" | "listRepos"> {
  return {
    async createFolder(path) {
      try {
        await command("git", ["init", "--", path]);
      } catch (error) {
        // Git がなくても、ふつうのフォルダとして始められる
        if (!(error instanceof Failure) || error.code !== "not_connected") throw error;
        await mkdir(path, { recursive: true });
      }
    },
    async cloneRepo(url, path) {
      url = url.replace(/^git@github\.com:/i, "https://github.com/");
      const env: NodeJS.ProcessEnv = {};
      if (/^https:\/\/github\.com\//i.test(url)) {
        // 鍵を引数・保存先の設定・認証ヘルパーに残さない。
        const basic = Buffer.from("x-access-token:" + ((await configured?.()) || (await login()))).toString(
          "base64"
        );
        env.GIT_CONFIG_COUNT = "3";
        env.GIT_CONFIG_KEY_2 = "http.followRedirects";
        env.GIT_CONFIG_VALUE_2 = "false";
        env.GIT_CONFIG_KEY_0 = "http.https://github.com/.extraheader";
        env.GIT_CONFIG_VALUE_0 = "Authorization: Basic " + basic;
        env.GIT_CONFIG_KEY_1 = "credential.helper";
        env.GIT_CONFIG_VALUE_1 = "";
      }
      await command("git", ["clone", "--", url, path], undefined, env, 180000);
    },
    async listRepos() {
      const token = await configured?.();
      async function fromCli() {
        const output = await command(
          "gh",
          [
            "api",
            "--hostname",
            "github.com",
            "--paginate",
            "--slurp",
            "user/repos?sort=updated&per_page=100"
          ],
          undefined,
          { GH_TOKEN: await login() }
        );
        return z.array(z.array(repository)).parse(JSON.parse(output)).flat();
      }
      const rows = token
        ? await (
            await githubApi("https://api.github.com", { account: "", credential: { token } })
          ).list<unknown>("/user/repos?sort=updated")
        : await fromCli();
      return z
        .array(repository)
        .parse(rows)
        .filter((r) => /^https:\/\/github\.com\//i.test(r.html_url))
        .map((r) => ({
          name: r.name,
          url: r.html_url,
          private: r.private,
          updated_at: Date.parse(r.updated_at)
        }));
    }
  };
}
export const liveDialogs = githubDialogs();

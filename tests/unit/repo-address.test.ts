import { expect, it } from "vitest";
import { repoAddress } from "../../app/main/ops/projects";

it.each([
  "http://github.com/user/app",
  "ssh://git@github.com/user/app.git",
  "file:///tmp/app",
  "git@github.com/user/app",
  "https://name:password@github.com/user/app",
  "https://name@github.com/user/app",
  "https://github.com/",
  "https://github.com/user/../app",
  "https://github.com/user/.git",
  "https://github.com/user",
  "https://github.com/user/app/tree/main",
  "https://github.com/user/app?token=abc",
  "git@host:repo#v1",
  "git@host:/absolute",
  "git@host:repo\n",
  "git@host:repo;command"
])("取り込みに使えない住所を断る（%s）", (url) => {
  expect(repoAddress(url)).toBeNull();
});
it("末尾の名前と、GitHub のときだけ所有者を含む印を取り出す", () => {
  expect(repoAddress("https://GITHUB.com/team/My_App.git")).toEqual({
    name: "My_App",
    github_repo: "team/My_App"
  });
  expect(repoAddress("git@git.example.org:team/lib/app.git")).toEqual({ name: "app", github_repo: null });
});

import type { GithubLogin } from "../types";

export function githubLogin(): GithubLogin {
  return {
    start: () => Promise.resolve({ state: "unavailable", code: null, url: null }),
    finished: () => Promise.resolve(),
    stop: () => {}
  };
}

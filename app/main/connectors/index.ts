import type { Outside } from "./types";
import { github } from "./github";
import { githubLogin } from "./github/login";
import { gmail } from "./gmail";
import { slack } from "./slack";

export const openOutside = (): Outside => ({
  connectors: { gmail: gmail(), slack: slack(), github: github() },
  login: githubLogin()
});

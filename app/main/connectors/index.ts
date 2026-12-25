import type { Language } from "@shared/model/settings";
import type { Outside } from "./types";
import { calendar } from "./calendar";
import { github } from "./github";
import { githubLogin } from "./github/login";
import { gmail } from "./gmail";
import { linear } from "./linear";
import { slack } from "./slack";

// 許可のページをいつものブラウザで開くのと、待っているページの言語
export interface Screen {
  open(url: string): void;
  language(): Language;
}
export const openOutside = (screen: Screen): Outside => ({
  connectors: {
    gmail: gmail(),
    slack: slack(),
    github: github(),
    google_calendar: calendar(screen),
    linear: linear(screen)
  },
  login: githubLogin()
});

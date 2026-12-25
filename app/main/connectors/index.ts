import type { Language } from "@shared/model/settings";
import type { Outside } from "./types";
import { calendar } from "./calendar";
import { github } from "./github";
import { githubLogin } from "./github/login";
import { gmail } from "./gmail";
import { linear } from "./linear";
import { notion } from "./notion";
import { slack } from "./slack";
import { x } from "./x";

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
    linear: linear(screen),
    x: x(screen),
    notion: notion()
  },
  login: githubLogin()
});

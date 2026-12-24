import type { Source } from "@shared/codes";
import type { ItemSummary } from "@shared/model/item";
import { APP_LOGO, ENGINE_KEYS, SOURCES } from "../data/labels";
import { logo } from "./brand";
import { esc, oneOf } from "./dom";

export const appIcon =
  '<svg class="ak-ic" viewBox="0 0 16 16"><path d="M6 3v3M10 3v3M4.5 6h7v2.5a3.5 3.5 0 0 1-7 0Z"/><path d="M8 12v2"/></svg>';

export const sourceMark = (key: Source): string =>
  `<span class="src src-${key}" role="img" aria-label="${esc(SOURCES[key].name)}">${logo(key)}</span>`;

// 外からの依頼は、保存用の source と画面に出すアプリが異なる
export function itemSource({ source, app, sender }: ItemSummary) {
  const name = app?.name ?? SOURCES[source].name;
  return {
    name,
    who: app?.name ?? (sender || name),
    key: app ? `app-${app.kind}${app.kind === "other" ? "-" + name : ""}` : source,
    engine: app ? undefined : oneOf(ENGINE_KEYS, source),
    get mark() {
      if (!app) return sourceMark(source);
      const key = APP_LOGO[app.kind];
      return `<span class="src src-${app.kind}" role="img" aria-label="${esc(name)}">${key ? logo(key) : appIcon}</span>`;
    }
  };
}

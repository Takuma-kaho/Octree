// はじめて開いたとき：この1枚だけ。上から、エージェント・つなぐアプリ・通知
// - 練習（tour.ts）のあとに出る。どれも飛ばせる。あとから設定で変えられる
// - 設定の画面には移らない。入れるのもサインインも、このカードの中か、つなぐ小窓だけで終わる
// - 文での説明は置かない。状態（Ready・Sign in・Connected）だけを見せる
import type { Service } from "@shared/codes";
import { SOURCES } from "../data/labels";
import { once, store } from "../store";
import type { EngineInfo } from "@shared/model/world";
import { OPENCODE_LOGIN } from "../data/labels";
import { ic, av, engineName, matrix } from "../shell/agent-ui";
import { copyText, esc, near, need, oneOf } from "../shell/dom";
import { failed } from "../shell/failure";
import { onKeys } from "../shell/front";
import { keepFocus } from "../shell/paint";
import { sourceMark } from "../shell/item-source";
import { appMark } from "../shell/app-mark";
import { mountScenery } from "../shell/scenery";
import { lake } from "../shell/scenes/lake";
import { prefs } from "../shell/prefs";

const OK = ic('<path d="M3.5 8.5l3 3 6-7"/>'),
  PLUS = ic('<path d="M8 3.5v9M3.5 8h9"/>'),
  UP = ic('<path d="M4 10l4-4 4 4"/>'),
  COPY = ic('<path d="M5.5 5.5h7v7h-7zM10.5 5.5v-2h-7v7h2"/>');
// 入れ終わったかを調べる間隔。ターミナルから戻ったときは、すぐ調べる
const RECHECK_MS = 15_000;
const APPS: Service[] = ["gmail", "slack", "github", "x"];

// onConnect(src)：アプリをつなぐ小窓を開く。onDone：Inbox へ
export interface WelcomeOptions {
  root: HTMLElement;
  onConnect: (src: Service) => void;
  onDone: () => void;
}
export interface Welcome {
  open: () => void;
  close: () => void;
  refresh: () => void;
  isOpen: () => boolean;
}
export function initWelcome({ root, onConnect, onDone }: WelcomeOptions): Welcome {
  // signedIn：この画面でサインインしたエンジン。busy：ブラウザを待っているエンジン
  // adding：まだ入っていないものも並べる。picked：コマンドを出しているエンジン。copied：写したばかり
  const st: {
    signedIn: Set<string>;
    busy: string | null;
    adding: boolean;
    picked: string | null;
    copied: boolean;
  } = { signedIn: new Set(), busy: null, adding: false, picked: null, copied: false };
  let watching: ReturnType<typeof setInterval> | undefined;
  const host = document.createElement("div");
  host.className = "wl-scene";
  const scene = mountScenery(host, lake);
  const ready = '<span class="wl-ok">' + OK + "Ready</span>";
  const before = new Set(store.data.connectors.map((c) => c.id));
  const linked = (src: Service): boolean =>
    store.data.connectors.some((c) => c.service === src && !before.has(c.id));

  const missing = (g: EngineInfo): boolean => g.checked_at !== null && g.state === "not_installed";
  const signedOut = (g: EngineInfo): boolean =>
    // 見本のデータでは、どのエンジンもサインイン済み。はじめて開いたときの流れを見せるため、
    // Codex だけは、この画面で押すまで「Sign in」にしておく
    g.state === "signed_out" || (!store.data.live && g.engine === "codex" && !st.signedIn.has(g.id));
  // ターミナルで打つもの。OpenCode のサインインは、相手を選ぶ画面がターミナルに出る
  const commandOf = (g: EngineInfo): string | null =>
    missing(g) ? g.install_command : g.engine === "opencode" && signedOut(g) ? OPENCODE_LOGIN : null;
  const picked = (): EngineInfo | undefined =>
    store.data.engines.find((g) => g.id === st.picked && commandOf(g) !== null);
  function agentRow(g: EngineInfo): string {
    const command = commandOf(g);
    const open = command !== null && st.picked === g.id;
    const action = missing(g) ? "Install" : "Sign in";
    const end =
      g.checked_at === null
        ? matrix()
        : g.state === "error"
          ? '<span class="v">That didn’t work. Try again.</span>'
          : st.busy === g.id
            ? '<span class="v">Waiting for your browser</span>'
            : open
              ? `<button type="button" class="st-ib" data-wl-pick="${esc(g.id)}" aria-expanded="true" aria-label="${action}">${UP}</button>`
              : command !== null
                ? `<button type="button" class="st-btn is-sm" data-wl-pick="${esc(g.id)}" aria-expanded="false">${action}</button>`
                : signedOut(g)
                  ? `<button type="button" class="st-btn is-sm" data-wl-in="${esc(g.id)}">Sign in</button>`
                  : ready;
    return `<div class="wl-row">${av(g.engine)}<b>${engineName(g.engine)}</b>${g.version ? `<span class="v">v${esc(g.version)}</span>` : ""}<span class="grow"></span>${end}</div>${open ? `<div class="wl-how"><span>Run this in Terminal</span><div class="st-code"><span class="st-mono" translate="no">${esc(command)}</span><button type="button" class="st-ib" data-wl-copy aria-label="Copy">${st.copied ? OK : COPY}</button></div></div>` : ""}`;
  }
  function render(): void {
    const engines = store.data.engines,
      found = engines.filter((g) => !missing(g));
    const eng =
      found.map(agentRow).join("") +
      (st.adding
        ? engines.filter(missing).map(agentRow).join("")
        : found.length
          ? ""
          : `<button type="button" class="wl-row is-add" data-wl-add>${PLUS}Add an agent</button>`);
    const apps = APPS.map(
      (s) =>
        `<button type="button" class="wl-app" data-wl-app="${s}"${linked(s) ? " disabled" : ""}>${sourceMark(s)}<b>${esc(SOURCES[s].name)}</b>${linked(s) ? OK : PLUS}</button>`
    ).join("");
    const down = root.querySelector<HTMLElement>(".wl-list")?.scrollTop || 0;
    const html = `<div class="wl-list"><div class="wl-mark">${appMark(44)}</div>
      <h2>Agents</h2><div class="wl-card">${eng}</div>
      <h2>Apps</h2><div class="wl-apps">${apps}</div>
      <h2>Notifications</h2><div class="wl-card"><div class="wl-row"><span>When something lands in To decide.</span><span class="grow"></span>${prefs().notify === "off" ? '<button type="button" class="st-btn is-sm" data-wl-notify>Turn on</button>' : `<span class="wl-ok">${OK}On</span>`}</div></div></div>
      <button type="button" class="wl-go" data-wl-go>Open Inbox <kbd>↵</kbd></button>`;
    // フォーカスが消えると、次の Enter が Inbox へ進んでしまう
    keepFocus(root, () => {
      need(root, ".wl-in").innerHTML = html;
    });
    need(root, ".wl-list").scrollTop = down;
    watch();
  }
  // コマンドを出しているあいだだけ、入ったか・サインインしたかを調べる
  const check = (): void =>
    void once("engines", () => store.call("check_engines", {})).then(
      () => {},
      () => {} // 次の番で、もう一度調べる
    );
  function watch(): void {
    const on = !root.hidden && !!picked();
    if (on === (watching !== undefined)) return;
    clearInterval(watching);
    watching = on ? setInterval(check, RECHECK_MS) : undefined;
  }
  window.addEventListener("focus", () => watching !== undefined && check());
  root.addEventListener("click", (e) => {
    const at = (s: string): HTMLElement | null => near(e, s);
    if (at("[data-wl-add]")) {
      st.adding = true;
      st.picked = store.data.engines.find(missing)?.id ?? null;
      return render();
    }
    const pick = at("[data-wl-pick]")?.dataset.wlPick;
    if (pick) {
      st.picked = st.picked === pick ? null : pick;
      st.copied = false;
      return render();
    }
    if (at("[data-wl-copy]")) {
      const g = picked(),
        command = g && commandOf(g);
      if (!command) return;
      return void copyText(command).then(
        () => {
          st.copied = true;
          render();
          setTimeout(() => {
            st.copied = false;
            if (!root.hidden) render();
          }, 1500);
        },
        failed(engineName(g.engine))
      );
    }
    const s = at("[data-wl-in]");
    if (s) {
      const g = store.data.engines.find((x) => x.id === s.dataset.wlIn);
      if (!g || st.busy) return;
      st.busy = g.id;
      render();
      return void setTimeout(
        () => {
          store
            .call("sign_in_engine", { engine_id: g.id })
            .then(() => st.signedIn.add(g.id), failed(engineName(g.engine)))
            .finally(() => {
              st.busy = null;
              render();
            });
        },
        store.data.live ? 0 : 1300
      );
    }
    // オンにすると、裏が Mac の許可を聞く
    if (at("[data-wl-notify]"))
      return void store
        .call("set_setting", { changes: { notify: "all" } })
        .then(() => render(), failed("Notifications"));
    const a = at("[data-wl-app]");
    const app = oneOf(APPS, a?.dataset.wlApp);
    if (app) return onConnect(app);
    if (at("[data-wl-go]")) close();
  });
  onKeys("welcome", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    close();
  });
  function open(): void {
    root.innerHTML = '<div class="wl-in"></div>';
    root.prepend(host);
    root.hidden = false;
    need(document, "#app").classList.add("is-welcome");
    render();
    scene.show(prefs().scenery);
  }
  function close(): void {
    if (root.hidden) return;
    scene.show(false);
    root.hidden = true;
    need(document, "#app").classList.remove("is-welcome");
    watch();
    onDone();
  }
  return {
    open,
    close,
    refresh: () => {
      if (!root.hidden) render();
    },
    isOpen: () => !root.hidden
  };
}

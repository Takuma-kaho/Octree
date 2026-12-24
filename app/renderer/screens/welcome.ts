// はじめて開いたとき：この1枚だけ。上から、見つかったエンジン・つなぐアプリ・作業するフォルダ・通知
// - 練習（tour.ts）のあとに出る。どれも飛ばせる。あとから設定で変えられる
// - 文での説明は置かない。状態（Ready・Sign in・Connected）だけを見せる
import type { Service } from "@shared/codes";
import { SOURCES } from "../data/labels";
import { once, store } from "../store";
import { ic, av, engineName, matrix } from "../shell/agent-ui";
import { esc, near, need, oneOf } from "../shell/dom";
import { failed } from "../shell/failure";
import { folderHtml } from "../shell/folder-path";
import { onKeys } from "../shell/front";
import { keepFocus } from "../shell/paint";
import { sourceMark } from "../shell/sidebar-nav";
import { appMark } from "../shell/app-mark";
import { mountScenery } from "../shell/scenery";
import { lake } from "../shell/scenes/lake";
import { prefs } from "../shell/prefs";

const OK = ic('<path d="M3.5 8.5l3 3 6-7"/>'),
  PLUS = ic('<path d="M8 3.5v9M3.5 8h9"/>'),
  FOLDER = ic(
    '<path d="M2.5 4.8a1.2 1.2 0 0 1 1.2-1.2h2.6l1.4 1.5h4.6a1.2 1.2 0 0 1 1.2 1.2v5.4a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2Z"/>'
  );
const APPS: Service[] = ["gmail", "slack", "github", "x"];

// onConnect(src)：アプリをつなぐ小窓を開く。onDone(folders)：Inbox へ。選んだフォルダは、1つずつプロジェクトになる
export interface WelcomeOptions {
  root: HTMLElement;
  onConnect: (src: Service) => void;
  onDone: (folders: string[]) => void;
}
export interface Welcome {
  open: () => void;
  close: () => void;
  refresh: () => void;
  isOpen: () => boolean;
}
export function initWelcome({ root, onConnect, onDone }: WelcomeOptions): Welcome {
  // signedIn：この画面でサインインしたエンジン。busy：ブラウザを待っているエンジン
  const st: { signedIn: Set<string>; busy: string | null; folders: string[] } = {
    signedIn: new Set(),
    busy: null,
    folders: []
  };
  const host = document.createElement("div");
  host.className = "wl-scene";
  const scene = mountScenery(host, lake);
  const ready = '<span class="wl-ok">' + OK + "Ready</span>";
  const before = new Set(store.data.connectors.map((c) => c.id));
  const linked = (src: Service): boolean =>
    store.data.connectors.some((c) => c.service === src && !before.has(c.id));

  // end：足したフォルダが見えるように、下まで送る
  function render(end = false): void {
    // 見本のデータでは、どのエンジンもサインイン済み。はじめて開いたときの流れを見せるため、
    // Codex だけは、この画面で押すまで「Sign in」にしておく
    const eng = store.data.engines
      .filter((g) => g.checked_at === null || g.state !== "not_installed")
      .map((g) => {
        const out =
          g.state === "signed_out" || (!store.data.live && g.engine === "codex" && !st.signedIn.has(g.id));
        return `<div class="wl-row">${av(g.engine)}<b>${engineName(g.engine)}</b>${g.version ? `<span class="v">v${esc(g.version)}</span>` : ""}<span class="grow"></span>${g.checked_at === null ? matrix() : g.state === "error" ? '<span class="v">That didn’t work. Try again.</span>' : st.busy === g.id ? '<span class="v">Waiting for your browser</span>' : out ? `<button type="button" class="st-btn is-sm" data-wl-in="${esc(g.id)}">Sign in</button>` : ready}</div>`;
      })
      .join("");
    const apps = APPS.map(
      (s) =>
        `<button type="button" class="wl-app" data-wl-app="${s}"${linked(s) ? " disabled" : ""}>${sourceMark(s)}<b>${esc(SOURCES[s].name)}</b>${linked(s) ? OK : PLUS}</button>`
    ).join("");
    const down = root.querySelector<HTMLElement>(".wl-list")?.scrollTop || 0;
    const html = `<div class="wl-list"><div class="wl-mark">${appMark(44)}</div>
      <h2>Agents</h2><div class="wl-card">${eng}</div>
      <h2>Apps</h2><div class="wl-apps">${apps}</div>
      <h2>Folders</h2><div class="wl-card">${st.folders.map((f, i) => `<div class="wl-row">${FOLDER}${folderHtml(f)}<span class="grow"></span><button type="button" class="st-ib" data-wl-rm="${i}" aria-label="Remove">${ic('<path d="M5 5l6 6M11 5l-6 6"/>')}</button></div>`).join("")}<button type="button" class="wl-row is-add" data-wl-folder>${PLUS}Add folder</button></div>
      <h2>Notifications</h2><div class="wl-card"><div class="wl-row"><span>When something lands in To decide.</span><span class="grow"></span>${prefs().notify === "off" ? '<button type="button" class="st-btn is-sm" data-wl-notify>Turn on</button>' : `<span class="wl-ok">${OK}On</span>`}</div></div></div>
      <button type="button" class="wl-go" data-wl-go>Open Inbox <kbd>↵</kbd></button>`;
    // フォーカスが消えると、次の Enter が Inbox へ進んでしまう
    keepFocus(root, () => {
      need(root, ".wl-in").innerHTML = html;
    });
    need(root, ".wl-list").scrollTop = end ? 1e4 : down;
  }
  root.addEventListener("click", (e) => {
    const at = (s: string): HTMLElement | null => near(e, s);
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
    if (at("[data-wl-folder]"))
      return void once("folder", () => store.call("choose_folder", {})).then((out) => {
        // 選ばずにやめたか、もう足してあるものなら、何もしない
        if (!out?.path || st.folders.includes(out.path)) return;
        st.folders.push(out.path);
        render(true);
      }, failed("Folders"));
    const r = at("[data-wl-rm]");
    if (r) {
      st.folders.splice(Number(r.dataset.wlRm), 1);
      return render();
    }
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
    onDone(st.folders);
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

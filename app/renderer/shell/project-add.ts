// プロジェクトを足す小窓（画面レイアウト P09）。選ぶのは「どこから始めるか」だけ
// 名前・色・アイコンは自動で決め、あとで変えられる（shell/project-edit）
import { folderName } from "@shared/model/folder-name";
import type { Repo } from "@shared/model/world";
import { OpError } from "../api";
import { once, store } from "../store";
import { ic, matrix } from "./agent-ui";
import { logo } from "./brand";
import { esc, hits, inputAt, near } from "./dom";
import { failText } from "./failure";
import { onKeys } from "./front";
import { paint, repaint, whenTyped } from "./paint";
import { agoLabel, prefs } from "./prefs";
import { closes, dialogHtml, IC, step, tell } from "./project-edit";
import { NEW_LOOK } from "./project-mark";
import { hold, press, wrote, type Hold } from "./send";
import { onePress } from "./press";
import { tries } from "./tries";

const LINK = ic(
    '<path d="M6.5 9.5l3-3M7 5l1.2-1.2a2.7 2.7 0 0 1 3.9 3.9L11 9M9 11l-1.2 1.2a2.7 2.7 0 0 1-3.9-3.9L5 7"/>'
  ),
  FWD = ic('<path d="M6 3.5 10.5 8 6 12.5"/>');
const KEY = "project:new";
const isGitUrl = (url: string): boolean => /^(https:\/\/[^/\s]+\/|git@[^:\s]+:)\S+$/.test(url);

type Page = "start" | "new" | "github" | "url";
const TITLE: Record<Page, string> = {
  start: "New project",
  new: "Create new",
  github: "From GitHub",
  url: "Git URL"
};
// できたフォルダ。プロジェクトを残せなかったら、次に押したときに、このフォルダを使う
interface Made {
  from: string;
  path: string;
  name: string;
  // 残すように頼んだ。答えが届かなくても、できているかもしれない
  asked?: boolean;
  // 残したあとで、待っているあいだに名前を直していた。続きは、できたものの名前を変える。
  // そのあとで全部を打ちかえたら（held.rewritten）、次に作るのは別のもの
  id?: string;
  held?: Hold;
}
interface Adding {
  page: Page;
  name: string;
  url: string;
  query: string;
  // null は、取りに行っているところ
  repos: Repo[] | null;
  // 一覧を取れなかった理由。unlinked・expired か、そのまま出す文
  trouble: string | null;
  error: string;
  // 今回だけの保存先。null なら、設定の場所
  to: string | null;
  made: Made | null;
}

export interface ProjectAddOptions {
  app: HTMLElement;
  // できた（もうあった）プロジェクトの行を、一瞬見せる
  onAdded: (id: string) => void;
  // 設定の Apps へ
  onLinkGitHub: () => void;
}
export type PickProject = (done: (id?: string) => void) => void;
export function initProjectAdd({ app, onAdded, onLinkGitHub }: ProjectAddOptions): {
  open: () => void;
  pick: PickProject;
} {
  const layer = document.createElement("div");
  layer.className = "pe-layer";
  app.append(layer);
  let st: Adding | null = null;
  // いま作っているもの（ページか、リポジトリの住所）。小窓を閉じても、終わるまでは次を受けない
  let busy: string | null = null;

  // ---------- 描く ----------
  const option = (attrs: string, icon: string, name: string, desc: string, end = FWD): string =>
    `<button type="button" class="pe-op" ${attrs}><span class="bx">${icon}</span><span class="tx">${name}<small>${desc}</small></span>${end}</button>`;
  // もう使っている名前なら、裏と同じように番号を付けて見せる
  const baseOf = ({ to }: Adding): string => (to ?? prefs().project_folder).replace(/[/\\]$/, "");
  function pathFor(cur: Adding): string {
    const { page, made } = cur,
      url = cur.url.trim(),
      root = baseOf(cur);
    if (made?.from === "new" && !made.held?.rewritten) return made.path;
    const name =
      page === "new"
        ? cur.name.trim() && folderName(cur.name)
        : isGitUrl(url) &&
          (url
            .replace(/\/$/, "")
            .replace(/\.git$/, "")
            .split(/[/:]/)
            .pop() ??
            "");
    if (!name) return `${root}/…`;
    const used = new Set(store.data.projects.flatMap((p) => p.folders.map((f) => f.path))),
      base = `${root}/${name}`;
    let path = base;
    for (let n = 2; used.has(path); n++) path = `${base}-${n}`;
    return path;
  }
  // 保存先と、今回だけ変えるボタン
  const place = (path: string): string =>
    `<div class="pe-to"><p class="pe-path st-mono" translate="no">${esc(path)}</p><button type="button" class="st-btn is-sm is-ghost" data-pe-to${busy ? " disabled" : ""}>Change</button></div>`;
  const foot = (cur: Adding, hint: string, button: string, off: boolean): string =>
    `<p class="${cur.error ? "st-err" : "pe-hint"}"${cur.error ? ' role="alert"' : ""}>${cur.error || hint}</p>${busy && cur.page !== "github" ? matrix() : ""}<button type="button" class="st-btn is-pri" data-pe-go${off || busy ? " disabled" : ""}>${button}</button>`;
  function reposHtml({ repos, trouble, query }: Adding): string {
    if (trouble) {
      const [text, act, button] =
        trouble === "unlinked"
          ? ["GitHub isn’t connected yet", "data-pe-link", "Connect GitHub"]
          : trouble === "expired"
            ? ["GitHub is disconnected", "data-pe-link", "Reconnect"]
            : [trouble, "data-pe-again", "Try again"];
      return `<div class="pe-none"><p>${text}</p><button type="button" class="st-btn is-pri" ${act}>${button}</button></div>`;
    }
    if (!repos) return `<div class="pe-none">${matrix()}</div>`;
    const L = repos.filter((r) => r.name.toLowerCase().includes(query.trim().toLowerCase()));
    return L.length
      ? L.map((r) =>
          option(
            `data-pe-repo="${esc(r.url)}" data-key="${esc(r.url)}"${busy ? " disabled" : ""}`,
            logo("github"),
            `<b translate="no">${esc(r.name)}</b>`,
            `${r.private ? "Private" : "Public"} · Updated ${agoLabel(r.updated_at)}`,
            busy === r.url ? matrix() : ""
          )
        ).join("")
      : '<div class="pe-none">No repositories found</div>';
  }
  const field = (name: string, attrs: string, label: string, hint = label): string =>
    `<input class="st-inp" data-pe-field="${name}" ${attrs} aria-label="${label}" placeholder="${hint}" autocomplete="off" spellcheck="false">`;
  function pageHtml(cur: Adding): string {
    if (cur.page === "start")
      return `<div class="pe-ls">${option('data-pe-from="folder"', IC.folder, "Folder on this Mac", "Choose one you already have")}${option('data-pe-from="new"', IC.plus, "Create new", "Start from an empty folder")}${option('data-pe-from="github"', logo("github"), "From GitHub", "Choose one of your repositories")}${option('data-pe-from="url"', LINK, "Git URL", "Paste a URL to copy it here")}</div>${cur.error ? `<p class="st-err" role="alert">${cur.error}</p>` : ""}`;
    if (cur.page === "new")
      return `<div class="st-dlg-b">${field("name", "", "Project name")}${place(pathFor(cur))}<div class="pe-foot">${foot(cur, cur.name.trim() ? "" : "Enter a name", "Create", !cur.name.trim())}</div></div>`;
    if (cur.page === "url")
      return `<div class="st-dlg-b">${field("url", "", "Git URL", "https://…")}${place(pathFor(cur))}<div class="pe-foot">${foot(cur, "", "Copy to this Mac", !isGitUrl(cur.url.trim()))}</div></div>`;
    return `${cur.trouble ? "" : `<div class="pe-find">${field("query", "", "Search repositories")}</div>`}<div class="pe-ls">${reposHtml(cur)}</div>${cur.error ? `<p class="st-err" role="alert">${cur.error}</p>` : ""}${cur.trouble ? "" : `<div class="pe-end">${place(baseOf(cur))}</div>`}`;
  }
  // 書いている欄は、そのまま残る（欄の文は HTML に入れない）
  function draw(fresh = false): void {
    if (!st) return;
    const { page } = st;
    const shown = layer.childElementCount > 0;
    (fresh ? paint : repaint)(
      layer,
      dialogHtml(TITLE[page], pageHtml(st), { still: shown, back: page !== "start" })
    );
    if (!layer.contains(document.activeElement) || fresh)
      layer.querySelector<HTMLElement>("input, .pe-op:enabled, .pe-none button")?.focus();
  }
  // ページを移ると、書いたものは残さない
  function go(page: Page): void {
    st?.made?.held?.end();
    st = { page, name: "", url: "", query: "", repos: null, trouble: null, error: "", to: null, made: null };
    draw(true);
    if (page === "github") void loadRepos();
  }
  let finish: ((id?: string) => void) | undefined;
  function open(): void {
    // 前に開いたときの番号は、もう使わない
    tries.forget(KEY);
    layer.replaceChildren();
    go("start");
  }
  function close(id?: string): void {
    if (!st) return;
    st.made?.held?.end();
    st = null;
    // 続けて押した2回目を、後ろの画面に届かせない
    onePress()();
    layer.replaceChildren();
    const done = finish;
    finish = undefined;
    if (done) done(id);
    else if (id) onAdded(id);
  }

  // ---------- 足す ----------
  async function loadRepos(): Promise<void> {
    const cur = st;
    if (!cur) return;
    Object.assign(cur, { repos: null, trouble: null });
    draw();
    try {
      cur.repos = (await store.call("list_repos", {})).repos;
    } catch (error) {
      const code = error instanceof OpError ? error.code : undefined;
      cur.trouble =
        code === "not_connected"
          ? "unlinked"
          : code === "auth_expired"
            ? "expired"
            : error instanceof OpError &&
                error.code === "not_found" &&
                (error.op === "create_folder" || error.op === "clone_repo")
              ? "That folder is gone. Choose another place to save in."
              : failText(error, { at: "GitHub" });
    }
    if (st === cur) whenTyped(draw);
  }

  // from：どこから（ページか住所）。folder：場所を選ぶ・作る・取り込む。やめたら null
  // 待っているあいだに閉じたり、ほかのページへ移ったりしていたら、知らせだけを出す
  async function add(
    from: string,
    folder: () => Promise<{ path: string; name: string } | null>
  ): Promise<void> {
    const cur = st;
    if (!cur) return;
    cur.made?.held?.end();
    if (cur.made?.held?.rewritten) cur.made = null;
    const { page, url } = cur,
      here = (): boolean => st === cur,
      typed = cur.name.trim(),
      held = hold({ key: KEY, read: () => ({ text: cur.name, refs: [] }), write: () => {} });
    busy = from;
    cur.error = "";
    draw();
    try {
      if (cur.made?.from !== from) {
        const got = await folder();
        if (!got) return;
        cur.made = { ...got, from };
      }
      const { made } = cur,
        name = page === "new" ? typed : made.name;
      // 前に頼んだときの答えが届いていなければ、もうできているかを裏に聞く
      const all =
          made.asked && !made.id ? (await store.call("list_projects", {})).projects : store.data.projects,
        same = all.filter((p) => p.folders.some((f) => f.path === made.path)),
        old = same.find((p) => !p.archived) ?? same[0];
      if (made.asked && old) made.id = old.id;
      let id = made.id ?? old?.id;
      if (made.id) await store.call("update_project", { project_id: made.id, changes: { name } });
      else if (old?.archived) await store.call("restore_project", { project_id: old.id });
      else if (!old) {
        made.asked = true;
        const out = await press(KEY, { secret: true }).send("create_project", () => ({
          name,
          ...NEW_LOOK,
          folders: [made.path]
        }));
        id = out?.project.id;
      }
      if (old && !made.id)
        tell(old.name, old.archived ? "Brought back from the archive" : "This folder is already a project");
      else if (!here()) tell(`Added ${name}`);
      // 待っているあいだに打ちかえていたら、次に作るのは別のもの。直しただけなら、できたものの続き
      const other = held.rewritten || cur.url !== url;
      if (other || cur.name.trim() === typed) cur.made = null;
      else if (id) made.id = id;
      if (!here() || other || cur.made) return;
      close(id);
    } catch (error) {
      const refusedFor = error instanceof OpError && error.code === "invalid_request" ? error.op : null;
      const text =
        refusedFor === "clone_repo"
          ? "Use an https:// or git@ URL without a name or password"
          : refusedFor === "create_folder"
            ? "Couldn’t create the folder"
            : failText(error, { at: from === "new" || page === "start" ? undefined : "Git" });
      if (here()) cur.error = text;
      else tell(typed || cur.made?.name || "New project", text);
    } finally {
      // もうできているあいだは、名前を打ちかえるかを見続ける（名前を変えるのに失敗したときも）
      if (cur.made?.id && here()) cur.made.held = held;
      else held.end();
      busy = null;
      whenTyped(draw);
    }
  }
  const start = (from: string, folder: Parameters<typeof add>[1]): void =>
    void once("project", () => add(from, folder));
  const pick = (): void =>
    start("folder", async () => {
      const { path } = await store.call("choose_folder", {});
      return path === null ? null : { path, name: path.split(/[/\\]/).filter(Boolean).pop() ?? path };
    });
  const parent = (): { parent?: string } => (st?.to ? { parent: st.to } : {});
  // 今回だけ、別の場所にする
  async function changePlace(): Promise<void> {
    const cur = st;
    if (!cur) return;
    try {
      const out = await once("folder", () => store.call("choose_folder", { near: baseOf(cur) }));
      if (!out?.short || st !== cur) return;
      // もう作ってあったものは使わず、選んだ場所に作る
      cur.made?.held?.end();
      Object.assign(cur, { to: out.short, made: null, error: "" });
    } catch (error) {
      cur.error = failText(error);
    }
    if (st === cur) whenTyped(draw);
  }
  // 鍵の入った住所かもしれないので、番号は窓に残さない
  const clone = (url: string): void =>
    start(url, () => press(KEY, { secret: true }).send("clone_repo", () => ({ url, ...parent() })));
  function create(): void {
    const name = st?.name.trim();
    if (!name) return;
    start("new", async () => {
      const out = await press(KEY, { secret: true }).send("create_folder", () => ({ name, ...parent() }));
      return out && { path: out.path, name };
    });
  }
  function submit(): void {
    const url = st?.url.trim() ?? "";
    if (st?.page === "new") create();
    else if (st?.page === "url" && isGitUrl(url)) clone(url);
  }

  // ---------- 操作 ----------
  layer.addEventListener("click", (e) => {
    if (!st) return;
    if (closes(e)) return close();
    const b = near(e, "button");
    if (!b) return;
    const { peFrom: from, peRepo: repo } = b.dataset;
    if (from === "folder") pick();
    else if (from === "new" || from === "github" || from === "url") go(from);
    else if (repo !== undefined) clone(repo);
    else if (b.hasAttribute("data-pe-back")) go("start");
    else if (b.hasAttribute("data-pe-to")) void changePlace();
    else if (b.hasAttribute("data-pe-go")) submit();
    else if (b.hasAttribute("data-pe-again")) void loadRepos();
    else if (b.hasAttribute("data-pe-link")) {
      close();
      onLinkGitHub();
    }
  });
  layer.addEventListener("input", (e) => {
    const t = inputAt(e, "[data-pe-field]");
    if (!t || !st) return;
    if (t.dataset.peField === "name") {
      st.name = t.value;
      wrote(KEY, { text: t.value, refs: [] });
    } else if (t.dataset.peField === "url") st.url = t.value;
    else st.query = t.value;
    st.error = "";
    draw();
  });
  onKeys("project", (e) => {
    if (!st) return;
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown" || e.key === "ArrowUp")
      step(layer, ".pe-op:enabled", e.key === "ArrowDown" ? 1 : -1);
    else if (e.key === "Enter" && hits(e, "input")) submit();
    else return;
    e.preventDefault();
  });
  return {
    open,
    pick(done) {
      finish = done;
      open();
    }
  };
}

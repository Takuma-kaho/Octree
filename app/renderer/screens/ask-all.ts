// まとめた案件の全員に伝える欄。返信・相談・新しいスレッドと同じ入力欄（shell/composer）を使う
// モデルは出さない。エンジンの違う案件が混ざるので、それぞれの、いまのエンジンのまま続ける
import type { BatchKind } from "@shared/codes";
import type { Attachment } from "@shared/model/item";
import { attachTo } from "../shell/attach";
import { composerHtml, fitInput, toAttachments, trayHtml, type FileRef } from "../shell/composer";
import { fieldAt, hits, inputAt, near } from "../shell/dom";
import { draftBox, draftOf, setDraft } from "../shell/drafts";
import { fillField, whenTyped } from "../shell/paint";
import { isSendKey } from "../shell/prefs";
import { isReading, readsOf } from "../shell/send";
import { dictate, type Dictation } from "../shell/voice";

export interface Said {
  body: string;
  attachments: Attachment[];
}
export interface AskAll {
  readonly kind: BatchKind | null;
  open: (kind: BatchKind | null) => void;
  html: () => string;
  // 描き直したあと。focus：欄にカーソルを置く
  drawn: (focus?: boolean) => void;
  click: (e: Event) => boolean;
  // この欄が受けるキーなら true
  key: (e: KeyboardEvent) => boolean;
  closeTray: () => boolean;
}
const FIELD = "[data-askall]";
// draw：一覧かまとめの画面を描き直す。quiet なら、変わったところだけ
// onSend：全員に送れたら true。送れなかったものがあれば、書いた文は残す
export function initAskAll({
  root,
  draw,
  onSend
}: {
  root: HTMLElement;
  draw: (quiet: boolean) => void;
  onSend: (kind: BatchKind, said: Said, putBack: () => void) => Promise<boolean>;
}): AskAll {
  let kind: BatchKind | null = null,
    tray = false,
    trayShown = false,
    sending = false,
    rec: Dictation | null = null;
  const field = (): HTMLTextAreaElement | null => root.querySelector<HTMLTextAreaElement>(FIELD);
  const key = (k = kind): string => `batch:${k}`;
  const files = (k = kind): FileRef[] =>
    draftOf(key(k)).refs.filter((r): r is FileRef => r.kind === "image" || r.kind === "file");
  const isEmpty = (): boolean => !draftOf(key()).text.trim() && !files().length && !isReading(key());

  function drawn(focus = false): void {
    const t = field();
    if (!t) return;
    fitInput(t);
    if (!focus) return;
    t.focus({ preventScroll: true });
    t.setSelectionRange(t.value.length, t.value.length);
  }
  const redraw = (): void => {
    draw(false);
    drawn(true);
  };
  function open(to: BatchKind | null): void {
    rec?.cancel();
    kind = to;
    tray = false;
  }
  function close(quiet = false): void {
    if (!kind) return;
    open(null);
    draw(quiet);
  }
  async function add(list: Iterable<File> | null | undefined): Promise<void> {
    const to = key();
    await attachTo(to, list, (more) => {
      setDraft(to, { refs: [...draftOf(to).refs, ...more] });
      whenTyped(() => to === key() && redraw());
    });
    setDraft(to, {});
  }
  async function send(): Promise<void> {
    const to = kind;
    if (!to || sending || isEmpty()) return;
    rec?.keep();
    sending = true;
    try {
      // 読んでいる途中のファイルを待つ。読めないものがあれば、送らずに欄を残す
      if ((await Promise.all(readsOf(key(to)))).includes(null)) return;
      const { text } = draftOf(key(to)),
        refs = files(to);
      const putBack = (): void => {
        const now = draftOf(key(to));
        setDraft(key(to), {
          text: [text, now.text].filter(Boolean).join("\n"),
          refs: [...refs, ...now.refs]
        });
      };
      // 1件ずつ送っているあいだに打った文字を、この欄に入れない
      field()?.blur();
      if (await onSend(to, { body: text.trim(), attachments: toAttachments(refs) }, putBack))
        draftBox(key(to), ({ text }) => fillField(field(), text)).write({ text: "", refs: [] });
    } finally {
      sending = false;
    }
  }
  const comp = (e: Event): HTMLElement | null => near(e, ".ibx-askwrap [data-ak-comp]");

  root.addEventListener("input", (e) => {
    const t = fieldAt(e, FIELD);
    if (!(t instanceof HTMLTextAreaElement) || !kind) return;
    setDraft(key(), { text: t.value });
    fitInput(t);
    const button = root.querySelector<HTMLButtonElement>(".ibx-askwrap [data-ak-send]");
    if (button) button.disabled = isEmpty();
    // 書きはじめたら、トレイは要らない
    if (tray)
      whenTyped(() => {
        tray = false;
        draw(true);
      });
  });
  root.addEventListener("change", (e) => {
    const t = inputAt(e, ".ibx-askwrap [data-ak-file]");
    if (t) void add(t.files);
  });
  root.addEventListener("paste", (e) => {
    const images = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
    if (!images.length || !hits(e, FIELD)) return;
    e.preventDefault();
    void add(images);
  });
  root.addEventListener("dragover", (e) => {
    const c = comp(e);
    if (!c) return;
    e.preventDefault();
    c.classList.add("is-drag");
  });
  root.addEventListener("dragleave", (e) => comp(e)?.classList.remove("is-drag"));
  root.addEventListener("drop", (e) => {
    if (!comp(e)) return;
    e.preventDefault();
    void add(e.dataTransfer?.files);
  });
  // 何も書いていなければ、外を押すと閉じる。押した行がずれないように、押し終わってから
  document.addEventListener("click", (e) => {
    if (!kind || near(e, '.ibx-askwrap, [data-group="ask"]')) return;
    if (tray) {
      tray = false;
      draw(true);
    }
    if (isEmpty() && !rec) close(true);
  });

  return {
    get kind() {
      return kind;
    },
    open,
    html() {
      const anim = tray && !trayShown;
      trayShown = tray;
      return composerHtml({
        cls: "itm-replywrap ibx-askwrap",
        input: "data-askall",
        text: draftOf(key()).text,
        placeholder: "Tell all of them…",
        aria: "Tell all of them…",
        refs: files(),
        rec: !!rec,
        tray: tray ? trayHtml({ anim }) : "",
        trayOn: tray,
        picker: null,
        modelOn: false,
        anim
      });
    },
    drawn,
    click(e) {
      if (!near(e, ".ibx-askwrap")) return false;
      const off = near(e, "[data-ak-unref]");
      if (near(e, "[data-ak-send]")) void send();
      else if (near(e, "[data-ak-attach]")) {
        tray = !tray;
        redraw();
      } else if (near(e, "[data-ak-addfile]")) {
        tray = false;
        redraw();
        root.querySelector<HTMLElement>(".ibx-askwrap [data-ak-file]")?.click();
      } else if (off) {
        setDraft(key(), { refs: files().filter((_, i) => i !== Number(off.dataset.akUnref)) });
        redraw();
      } else if (near(e, "[data-ak-mic]")) {
        if (rec) rec.stop();
        else {
          tray = false;
          rec = dictate({ place: "reply", item_id: null }, field, (reason) => {
            rec = null;
            whenTyped(() => {
              draw(reason === "typed");
              drawn(reason !== "typed");
            });
          });
          redraw();
        }
      }
      return true;
    },
    key(e) {
      if (!hits(e, FIELD)) return false;
      if (e.key === "Escape") {
        e.preventDefault();
        if (rec) rec.cancel();
        else close();
      } else if (isSendKey(e)) {
        e.preventDefault();
        void send();
      }
      return true;
    },
    closeTray() {
      if (!tray) return false;
      tray = false;
      redraw();
      return true;
    }
  };
}

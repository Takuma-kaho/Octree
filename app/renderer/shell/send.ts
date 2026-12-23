// 送る・残す・作るの、共通の部品（画面詳細設計 2-6）
// 押してから裏が受けるまでに、待つことがある（ファイルを読む、下書きを確かめる、操作の答え）。
// 待ったあとの「いまの画面」を見て決めると、あとから書いた文を送ったり、消したりする。
// だから、押したときのもの（欄、文、つけたもの、読んでいる途中のファイル、番号、見ていた場所）をここで全部決め、
// 待ったあとは、その控えだけを見る
import type { OpInput, OpName, OpOutput } from "@shared/ops";
import { store } from "../store";
import type { FileRef, Ref } from "./composer";
import { typed } from "./paint";
import { markOf, tries } from "./tries";

export interface Written {
  text: string;
  refs: Ref[];
}
// 書く場所。owner：ファイルを読んでいるあいだの持ち主（なければ key）
export interface Box {
  key: string;
  owner?: unknown;
  read: () => Written;
  // 送った分を除いた残りを、欄に戻す。画面に出ている欄も、同じときに直す
  // （ずれたままだと、次の1文字で、送った文が欄からよみがえる）。残りの扱いが違う小窓では、何もしない
  write: (rest: Written) => void;
  // 文も新しくつけたものもないが、送る中身がある（前からの画像だけを残した自動の作業など）
  filled?: () => boolean;
}

// ---------- 読んでいる途中のファイル ----------
type Reading = Promise<FileRef[] | null>;
const reading = new Map<unknown, Set<Reading>>();
export const isReading = (owner: unknown): boolean => reading.has(owner);
// つけた順に並ぶ
export const readsOf = (owner: unknown): Reading[] => [...(reading.get(owner) ?? [])];
// work：読めたもの。1つでも読めなければ null
export async function readFor(owner: unknown, work: Reading): Promise<void> {
  const mine = reading.get(owner) ?? new Set<Reading>();
  reading.set(owner, mine.add(work));
  await work.catch(() => null);
  mine.delete(work);
  if (!mine.size) reading.delete(owner);
}

// ---------- 押したときの控え ----------
interface Flight {
  text: string;
  // 送った文が欄から全部なくなった。いまある文は、同じ文字で始まっていても、書き直した別の文
  rewritten: boolean;
  // 書き直す直前の文。⌘Z でここまで戻ったら、書き直していなかったことになり（before）、
  // ⇧⌘Z でここから先へ進んだら、また書き直したことになる
  from?: string;
  before?: boolean;
}
const flying = new Map<string, Set<Flight>>();
// 全部を選んで打ちかえると、欄はいちども空にならない。文をくらべても、文頭を直したのと見分けられないので、
// 文が変わる直前に、全部が選ばれていたかを見る。どちらも、この入力のあいだだけ立てる
let whole = false;
let undoing: "undo" | "redo" | null = null; // ⌘Z・⇧⌘Z
let prior = ""; // 変わる直前の文
if (typeof document !== "undefined") {
  const look = (e: Event): void => {
    // 変換の途中は、変換中の文が選ばれていることがある。変換のはじまりだけを見る
    if (e instanceof InputEvent && e.isComposing) return;
    const t = e.target;
    const type = e instanceof InputEvent ? e.inputType : "";
    undoing = type === "historyUndo" ? "undo" : type === "historyRedo" ? "redo" : null;
    const field = t instanceof HTMLTextAreaElement || t instanceof HTMLInputElement ? t : null;
    prior = field?.value ?? "";
    whole = !undoing && !!prior && field?.selectionStart === 0 && field.selectionEnd === prior.length;
    if (whole || undoing)
      setTimeout(() => {
        whole = false;
        undoing = null;
      });
  };
  document.addEventListener("compositionstart", look, true);
  document.addEventListener("beforeinput", look, true);
}
// 欄の中身が変わるたびに呼ぶ。空にしたら（打ちかえたら）、次に送るものは別のもの（番号を終わりにする）
// left：同じ箱のほかの欄に、まだ書いたものが残っている
export function wrote(key: string, { text, refs }: Written, left = false): void {
  const mine = flying.get(key) ?? [];
  if (undoing && text) {
    tries.takeBack(key);
    // 同じ入力で2回呼ばれても、答えが変わらないようにする（1回の入力で、2つの場所から残す画面がある）
    for (const r of mine) {
      if (r.from === undefined) continue;
      if (!r.before && (text === r.from || text === r.text)) r.before = true;
      else if (r.before && undoing === "redo" && prior === r.from && text !== r.from) r.before = false;
      r.rewritten = !r.before || !r.text || !text.startsWith(r.text);
    }
    return;
  }
  // 戻したところから新しく書いたら、やり直すものはもうない
  if (!undoing) for (const r of mine) if (r.before) Object.assign(r, { before: false, from: undefined });
  if (left || (text && !whole)) return;
  const nothing = !refs.length && !reading.has(key);
  if (!refs.length) tries.setAside(key);
  // 画像だけを送ったときは、その画像も外したら
  for (const r of mine)
    if (r.text || nothing) Object.assign(r, { rewritten: true, before: false, from: r.from ?? prior });
}

const sameRef = (a: Ref, b: Ref): boolean => a === b || ("id" in a && "id" in b && a.id === b.id);
export interface Hold extends Written {
  readonly rewritten: boolean;
  // 控えたもの（と more）だけを、欄から消す
  clear: (more?: Ref[]) => void;
  end: () => void;
}
export function hold({ key, read, write }: Box): Hold {
  const now = read(),
    { text } = now,
    // 並びは、あとから足されることがある（自動の作業の箱）。押したときの分を写しておく
    refs = [...now.refs],
    record: Flight = { text, rewritten: false },
    all = flying.get(key) ?? new Set<Flight>();
  flying.set(key, all.add(record));
  return {
    text,
    refs,
    get rewritten() {
      return record.rewritten;
    },
    clear(more = []) {
      const now = read(),
        sent = [...refs, ...more];
      write({
        text:
          text && !record.rewritten && now.text.startsWith(text)
            ? now.text.slice(text.length).trimStart()
            : now.text,
        refs: now.refs.filter((r) => !sent.some((s) => sameRef(r, s)))
      });
    },
    end() {
      all.delete(record);
      if (!all.size && flying.get(key) === all) flying.delete(key);
    }
  };
}

export interface PressOptions {
  // 欄にあるものとは別の形で送るとき（なくなったピンを外したものなど）
  refs?: Ref[];
  // 押したときの場所に、まだいるか（shell/turn の here）
  stay?: () => boolean;
  // 送る中身に鍵がある
  secret?: boolean;
}
export interface Press {
  readonly text: string;
  readonly rewritten: boolean;
  // 送る。make には、押したときにあったものと、そのとき読んでいたファイルを渡す。
  // null：読めないファイルがあったか、中身がないので、送らなかった（欄は全部そのまま）
  send: <N extends OpName>(op: N, make: (refs: Ref[]) => OpInput<N>) => Promise<OpOutput<N> | null>;
  // 押したときの画面のまま、何も触っていないか。閉じる・移る・カーソルを動かすのは、このときだけ
  untouched: () => boolean;
}
// from：書いた欄。文字だけなら、欄のないもの（選択肢、例の問い、やり直し）の名前
export function press(from: Box | string, { refs, stay = () => true, secret }: PressOptions = {}): Press {
  const box = typeof from === "string" ? null : from,
    key = typeof from === "string" ? from : from.key,
    owner = box && "owner" in box ? box.owner : key;
  const held = box && hold(box),
    put = refs ?? held?.refs ?? [];
  const running = box ? readsOf(owner) : [],
    filled = !!box?.filled?.();
  // 前の番号を続けて使えるかは、送る中身がそろってから見る。どの番号と比べるかは、ここで決める
  const before = tries.last(key),
    fresh = `ui_${crypto.randomUUID()}`;
  const isEmpty = (w: Written): boolean => !w.text.trim() && !w.refs.length;
  return {
    text: held?.text ?? "",
    get rewritten() {
      return !!held?.rewritten;
    },
    async send(op, make) {
      try {
        const files = await Promise.all(running),
          read = files.flatMap((f) => f ?? []);
        if (files.includes(null)) return null;
        const all = [...put, ...read];
        if (held && !filled && isEmpty({ text: held.text, refs: all })) return null;
        const input = make(all),
          mark = markOf(op, input),
          again = before?.mark === mark,
          id = again ? before.id : fresh;
        // 待つあいだに書き直していたら、次に送る文は別のもの。この番号を残さない
        if (held?.rewritten) tries.setAside(key, { id, mark }, secret);
        else tries.keep(key, { id, mark }, secret);
        const out = await store.send(op, input, id, again);
        // 変換の途中の欄は、確定するまで触らない（触ると、送った文と確定した文が混ざる）
        await typed();
        tries.forget(key, id);
        held?.clear(read);
        return out;
      } finally {
        held?.end();
      }
    },
    untouched: () => stay() && (!box || (isEmpty(box.read()) && !isReading(owner)))
  };
}

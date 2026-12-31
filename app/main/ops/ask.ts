import type { askOps } from "@shared/ops/ask";
import type { Artifact } from "@shared/model/artifact";
import { all, id, insert, one, run, update, type Db } from "../db";
import { artifact, currentRun, pinFromRow } from "../db/items";
import { promote, answerFor } from "../demo/content";
import { POST_LOOKS } from "../demo/looks";
import { attach } from "./attachments";
import { fail, getItem, required, type Context } from "./context";
import { getTurn, notifyTurn } from "./messages";
import { available } from "./providers";
import { services, type Operations } from "./services";

function getArtifact(db: Db, key: string) {
  return artifact(
    required(
      one(
        db,
        `SELECT a.* FROM artifacts a JOIN items i ON i.id=a.item_id WHERE a.id=? AND i.deleted_at IS NULL`,
        key
      )
    )
  );
}
function pinList(ctx: Context, a: Artifact, chat: string | null) {
  const pins = all(
    ctx.db,
    "SELECT * FROM pins WHERE artifact_id=? AND chat_id IS ? ORDER BY n",
    a.id,
    chat
  ).map(pinFromRow);
  ctx.events.push({ type: "item.detail_changed", item_id: a.item_id });
  return { pins };
}
function choose(ctx: Context, a: Artifact, index: number) {
  if (a.content.kind !== "post" || index >= a.content.images.length)
    fail("invalid_request", "Choose an existing image.");
  a.content.chosen_image = index;
  update(ctx.db, "artifacts", a.id, { data: a.content });
  ctx.events.push({ type: "item.detail_changed", item_id: a.item_id });
  return { artifact: a };
}
function currentChat(db: Db, item: string) {
  const row = required(one(db, "SELECT ask_chat_id FROM items WHERE id=?", item));
  return row.ask_chat_id === null ? null : String(row.ask_chat_id);
}
// 開いているチャット。まだなければ作り、聞く前に付けたピンもそこに入れる
function openChat(db: Db, item_id: string, now: number): string {
  const open = currentChat(db, item_id);
  if (open) return open;
  const key = id("chat");
  insert(db, "ask_chats", { id: key, item_id, created_at: now });
  update(db, "items", item_id, { ask_chat_id: key });
  run(db, "UPDATE pins SET chat_id=? WHERE item_id=? AND chat_id IS NULL", key, item_id);
  return key;
}
export const askHandlers: Operations<keyof typeof askOps> = {
  ask(ctx, { item_id, question, attachments, choice, replace_turn_id }) {
    const { db, now } = ctx;
    getItem(db, item_id);
    const previous = replace_turn_id === null ? null : getTurn(db, replace_turn_id);
    if (previous && previous.item_id !== item_id) fail("not_found");
    const text = question.trim();
    const retained = previous && !attachments.length ? previous.turn.attachments : null;
    if (!text && !attachments.length && !retained?.length)
      fail("invalid_request", "Ask a question or attach something.");
    available(db, choice.engine, true, now, choice.model);
    const chat_id = previous?.turn.chat_id ?? openChat(db, item_id, now);
    const refs =
      retained ??
      attachments.map((a) => {
        if (a.kind === "chat") fail("invalid_request");
        if (a.kind === "pin")
          required(one(db, "SELECT 1 FROM pins WHERE id=? AND chat_id=?", a.pin_id, chat_id));
        return attach(db, item_id, a);
      });
    const key = previous?.turn.id ?? id("ask");
    const values = {
      question: text,
      refs,
      engine: choice.engine,
      model: choice.model,
      effort: choice.effort,
      speed: choice.speed,
      at: now,
      format: services(db).engine.stopAsk ? "markdown" : "demo_html",
      session_id: null,
      compaction: null,
      failure: null,
      state: "answering",
      answer: ""
    };
    if (previous) {
      run(db, "DELETE FROM demo_answers WHERE turn_id=?", key);
      update(db, "ask_turns", key, values);
    } else {
      const seq = one(db, "SELECT coalesce(max(seq),0)+1 n FROM ask_turns WHERE item_id=?", item_id)!.n;
      insert(db, "ask_turns", { id: key, item_id, chat_id, seq, ...values });
    }
    ctx.events.push({ type: "item.detail_changed", item_id });
    const result = notifyTurn(ctx, key);
    services(db).engine.ask(item_id, result.turn, { ...choice, permission: "ask" }, now, !!previous);
    return result;
  },
  stop_ask(ctx, { turn_id, shown_answer }) {
    const { db } = ctx;
    const { turn, item_id } = getTurn(db, turn_id);
    const engine = services(db).engine;
    if (engine.stopAsk) {
      if (turn.state !== "answering") return { turn };
      update(db, "ask_turns", turn_id, { state: "stopped", answer: engine.stopAsk(turn_id) });
      return notifyTurn(ctx, turn_id);
    }
    run(db, "DELETE FROM demo_answers WHERE turn_id=?", turn_id);
    // 画面から返された任意のHTMLを、デモの信頼済み回答として配信しない。
    const answer = answerFor(item_id, turn).startsWith(shown_answer)
      ? shown_answer
      : shown_answer.replaceAll("<", "&lt;");
    update(db, "ask_turns", turn_id, { state: "stopped", answer });
    return notifyTurn(ctx, turn_id);
  },
  resume_ask(ctx, { turn_id }) {
    const { db } = ctx;
    const { turn, item_id, effort, speed } = getTurn(db, turn_id);
    if (turn.state !== "stopped") return { turn };
    available(db, turn.engine, false);
    // すでに表示を始めた回答は、考え直さずに残りをすぐ返す。
    if (turn.answer && !services(db).engine.stopAsk) {
      update(db, "ask_turns", turn_id, { state: "done", answer: answerFor(item_id, turn) });
      return notifyTurn(ctx, turn_id);
    }
    update(db, "ask_turns", turn_id, { state: "answering", failure: null });
    const result = notifyTurn(ctx, turn_id);
    services(db).engine.ask(
      item_id,
      result.turn,
      { engine: turn.engine, model: turn.model, effort, speed, permission: "ask" },
      ctx.now
    );
    return result;
  },
  reset_ask({ db, events }, { item_id }) {
    getItem(db, item_id);
    // 履歴から新しい相談に戻るときは、聞く前に置いたピンも戻す。
    if (currentChat(db, item_id) === null)
      run(db, "DELETE FROM pins WHERE item_id=? AND chat_id IS NULL AND NOT sent", item_id);
    update(db, "items", item_id, { ask_chat_id: null });
    events.push({ type: "item.detail_changed", item_id });
    return {};
  },
  open_ask_chat({ db, events }, { item_id, chat_id }) {
    getItem(db, item_id);
    required(one(db, "SELECT 1 FROM ask_chats WHERE id=? AND item_id=?", chat_id, item_id));
    update(db, "items", item_id, { ask_chat_id: chat_id });
    events.push({ type: "item.detail_changed", item_id });
    return {};
  },
  use_as_reply({ db }, { turn_id }) {
    const { turn, item_id } = getTurn(db, turn_id);
    if (turn.format === "demo_html") return promote(item_id);
    if (turn.state !== "done") fail("not_found");
    return {
      body: turn.answer,
      target: one(db, "SELECT 1 FROM messages WHERE item_id=? AND kind='draft'", item_id) ? "draft" : "reply"
    };
  },
  add_pin(ctx, input) {
    const { db } = ctx;
    const a = getArtifact(db, input.artifact_id);
    if (
      input.page < 0 ||
      input.fx < 0 ||
      input.fy < 0 ||
      input.fx > 1 ||
      input.fy > 1 ||
      input.x < 0 ||
      input.x > 100 ||
      input.y < 0 ||
      input.y > 100
    )
      fail("invalid_request", "Choose a position on the page.");
    const chat_id = currentChat(db, a.item_id);
    const n = one(
      db,
      "SELECT coalesce(max(n),0)+1 n FROM pins WHERE artifact_id=? AND chat_id IS ?",
      a.id,
      chat_id
    )!.n;
    insert(db, "pins", {
      ...input,
      id: id("pin"),
      n,
      item_id: a.item_id,
      chat_id,
      sent: false,
      created_at: ctx.now
    });
    return pinList(ctx, a, chat_id);
  },
  remove_pin(ctx, { pin_id }) {
    const { db } = ctx;
    const pin = required(one(db, "SELECT * FROM pins WHERE id=?", pin_id));
    const chat_id = currentChat(db, String(pin.item_id));
    if (pin.chat_id !== chat_id) fail("not_found");
    if (pin.sent) fail("duplicate", "Start a new conversation to clear sent pins.");
    const a = getArtifact(db, String(pin.artifact_id));
    run(db, "DELETE FROM pins WHERE id=?", pin_id);
    // 送信済みの番号は相談の文中から参照されるため動かさない（データ構造4章）。
    let n = Number(
      one(
        db,
        "SELECT coalesce(max(n),0) n FROM pins WHERE sent AND artifact_id=? AND chat_id IS ?",
        a.id,
        chat_id
      )?.n
    );
    for (const row of all(
      db,
      "SELECT id FROM pins WHERE artifact_id=? AND chat_id IS ? AND NOT sent ORDER BY rowid",
      a.id,
      chat_id
    ))
      update(db, "pins", String(row.id), { n: ++n });
    return pinList(ctx, a, chat_id);
  },
  pick_variant(ctx, { artifact_id, index }) {
    return choose(ctx, getArtifact(ctx.db, artifact_id), index);
  },
  make_another(ctx, { artifact_id }) {
    const a = getArtifact(ctx.db, artifact_id);
    if (a.content.kind !== "post") fail("not_found");
    available(ctx.db, required(currentRun(ctx.db, a.item_id)).choice.engine);
    const n = a.content.images.length,
      name = POST_LOOKS[n];
    if (name) a.content.images.push({ name, src: "demo:" + n });
    return choose(ctx, a, a.content.images.length - 1);
  }
};

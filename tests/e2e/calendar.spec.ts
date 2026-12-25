import type { EventChange, EventInfo, ItemDetail } from "../../app/shared/model/item";
import { GOOGLE_API_URL, GOOGLE_CLIENT_URL } from "../../app/shared/model/connect";
import { called, edit, enterInbox, expect, openSettings, row, shape, test } from "./app";

const at = (h: number) => new Date(2026, 6, 9, 0, 60 * h).getTime();
const span = (a: number, b: number) => ({ start: at(a), end: at(b) });
const invite: EventInfo = {
  ...span(14, 15),
  all_day: false,
  place: "Google Meet",
  guests: 2,
  repeats: false,
  before: null,
  cancelled: false,
  day: [
    { ...span(8, 9), title: "朝礼", overlaps: false },
    { ...span(12, 13), title: "昼休み", overlaps: false },
    { ...span(16, 16.25), title: "週次レビュー", overlaps: false }
  ]
};
function seed(dir: string, e: EventInfo) {
  const draft = e.day.some((b) => b.overlaps);
  const actions = e.cancelled
    ? [["Mark done", "Marked done", ""]]
    : [
        [e.before ? "Still attend" : "Attend", "Accepted", "accepted"],
        ["Decline", "Declined", "declined"]
      ];
  if (draft) actions.unshift(["Ask for another time", "Sent to 佐藤 美咲", "tentative"]);
  else if (!e.cancelled) actions.push(["Maybe", "Answered maybe", "tentative"]);
  edit(
    dir,
    `BEGIN;
 UPDATE connectors SET service='google_calendar',feed='invites',connect_method='browser_login' WHERE id='con_01';
 UPDATE items SET source='google_calendar',title='新メニューの打ち合わせ',reason='decision_needed',prep='${draft ? "drafted" : "proposed"}',ai_line=NULL WHERE id='itm_D04';
 UPDATE messages SET body='${e.place ?? ""}' WHERE id='msg_D04_1';
 DELETE FROM artifacts WHERE item_id='itm_D04';
 ${draft ? "UPDATE messages SET send_label='Ask',body='同じ日の15時はいかがでしょうか？' WHERE id='msg_D04_2'" : "DELETE FROM messages WHERE id='msg_D04_2'"};
 INSERT OR REPLACE INTO conversations(item_id,connector_id,event,reply) VALUES ('itm_D04','con_01','${JSON.stringify(e)}','{"to":[{"name":"佐藤 美咲","address":"misaki@example.com"}],"cc":[],"meta":{"calendar":"main","event":"a"}}');
 UPDATE proposals SET question='新メニューの打ち合わせ' WHERE id='prp_D04';
 DELETE FROM options WHERE proposal_id='prp_D04';
 ${actions.map(([label, result, rsvp], i) => `INSERT INTO options(id,proposal_id,seq,label,next_kind,next_state,result_text,recommended,connector_id,rsvp) VALUES ('opt_cal_${i}','prp_D04',${i + 1},'${label}','${e.cancelled ? "other" : draft && !i ? "send_reply" : "comment"}','done','${result}',${i ? 0 : 1},'con_01',${rsvp ? "'" + rsvp + "'" : "NULL"});`).join("")}
 COMMIT;`
  );
}

for (const scene of ["invite", "clash", "moved", "cancel", "day"]) {
  test("予定のカード " + scene, async ({ page, dataDir }) => {
    await enterInbox(page);
    const event = { ...invite };
    if (scene === "clash")
      event.day = [{ ...span(13.5, 14.5), title: "歯医者", overlaps: true }, ...invite.day];
    if (scene === "moved") event.before = span(13, 13.5);
    if (scene === "cancel") event.cancelled = true;
    if (scene === "day") Object.assign(event, span(0, 24), { all_day: true, repeats: true, place: null });
    seed(dataDir, event);
    await page.reload();
    await row(page, "itm_D04").click();
    const card = page.locator(".itm-calendar");
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("7月9日（木）");
    if (scene === "day") {
      await expect(card).toContainText("終日 · くり返し");
      await expect(card.locator(".itm-allday")).toContainText("新メニュー");
    } else {
      await expect(card).not.toContainText("朝礼");
      await expect(card.locator('[role="img"]')).toHaveAttribute("aria-label", /週次レビュー/);
    }
    if (scene === "cancel") {
      await expect(card).toContainText("中止");
      await expect(card.locator(".invite")).toHaveCount(0);
    }
    if (scene === "moved") {
      await expect(card.locator("s")).toHaveText("13:00–13:30");
      await expect(page.locator(".itm-op").first()).toContainText("このまま出席する");
    }
    if (scene === "clash") {
      await expect(card).toContainText("重なっています");
      await expect(card.locator(".hit")).toHaveText("歯医者");
      await expect(page.locator(".itm-sendb")).toContainText("お願いする");
      // ひとことは、招待された全員に見える
      await expect(page.locator(".itm-draft .to")).toHaveText("宛先：佐藤 美咲 ほか2人");
    }
    if (scene === "invite") {
      await expect(page.locator(".itm-op .nm")).toHaveText(["出席する", "欠席する", "未定にする"]);
      await expect(page.locator(".itm-p").first()).toHaveText("Google Meet · ほか2人");
      await page.keyboard.press("r");
      await expect(page.locator("[data-replyin]")).toHaveAttribute(
        "placeholder",
        "佐藤 美咲 ほか2人 に返信…"
      );
      await page.keyboard.press("Escape");
      await page.locator(".itm-op.is-on").click();
      await expect(page.locator(".snd-toast, .snd-host").first()).toBeVisible();
    }
  });
}

test("Google の鍵とブラウザの許可、エラーと中断", async ({ app, page }) => {
  await enterInbox(page);
  await app.evaluate(({ ipcMain }) => {
    type Handler = (
      event: unknown,
      name: string,
      input: { method: string; service: string; fields: Record<string, string> }
    ) => unknown;
    const real = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get(
      "octree:call"
    )!;
    ipcMain.removeHandler("octree:call");
    let count = 0,
      stop: (() => void) | undefined;
    ipcMain.handle("octree:call", async (event, name: string, input: Parameters<Handler>[2]) => {
      if (name === "stop_github_login") {
        stop?.();
        stop = undefined;
        return { ok: true, value: {} };
      }
      if (name === "connect") {
        if (
          input.method !== "browser_login" ||
          input.service !== "google_calendar" ||
          input.fields.client_id !== "id" ||
          input.fields.client_secret !== "key"
        )
          throw Error("unexpected fields");
        if (!count++) return { ok: false, error: { code: "not_allowed", hint: "" } };
        if (stop) throw Error("still waiting");
        if (count <= 3) {
          await new Promise<void>((resolve) => {
            stop = resolve;
          });
          return { ok: false, error: { code: "timeout", hint: "" } };
        }
      }
      return real(event, name, input);
    });
  });
  await page.evaluate(() => {
    window.open = (url) => {
      document.body.dataset.opened = String(url);
      return null;
    };
  });
  await openSettings(page, "apps");
  async function start() {
    await page.locator(".st-md-add").click();
    await page.locator('[data-st-connect="google_calendar"]').click();
    await expect(page.locator(".st-step b")).toHaveText(["Google で自分用の鍵を作る", "2つを貼る"]);
    await page.locator("[data-st-keylink]").click();
    await expect(page.locator("body")).toHaveAttribute("data-opened", GOOGLE_CLIENT_URL);
    await page
      .locator('[data-st-key="0"]')
      .fill(JSON.stringify({ installed: { client_id: "id", client_secret: "key" } }));
    await page.locator("[data-st-keyok]").click();
  }
  await start();
  await expect(page.locator(".st-err")).toContainText("Google Calendar API をオンにしてください");
  await expect(page.locator('[data-st-key="1"]')).toHaveValue("key");
  await page.locator("[data-st-google-api]").click();
  await expect(page.locator("body")).toHaveAttribute("data-opened", GOOGLE_API_URL);
  await page.locator("[data-st-keyok]").click();
  await expect(page.locator(".st-dlg-f")).toContainText("ブラウザで待っています…");
  await page.locator("[data-st-calendar-stop]").click();
  await page.locator("[data-st-keyok]").click();
  await page.locator("[data-st-calendar-stop]").waitFor();
  await page.locator("[data-st-dlgclose]").click();
  await start();
  await expect(page.locator(".st-toast")).toContainText("Google カレンダー");
});

test("完了後のスレッドでも最後の招待だけに予定を出す", async ({ page, dataDir }) => {
  await enterInbox(page);
  seed(dataDir, {
    ...invite,
    before: span(-10, -9),
    day: [{ ...span(14, 15), title: "<b>Ask</b>", overlaps: true }]
  });
  edit(
    dataDir,
    `UPDATE items SET state='done',ai_line='Accepted' WHERE id='itm_D04';
 INSERT INTO messages(id,item_id,seq,author_kind,author_name,failed,kind,body,trust,at)
 SELECT 'msg_new',item_id,3,author_kind,author_name,0,kind,'Google Meet',trust,at+1 FROM messages WHERE id='msg_D04_1';`
  );
  await page.reload();
  await page.locator('.ibx-tab[data-tab="done"]').click();
  await row(page, "itm_D04").click();
  await expect(page.locator(".nt-you .itm-calendar")).toHaveCount(1);
  const last = page.locator(".nt-you.is-from").last();
  await expect(last.locator("s")).toContainText("7月8日（水）");
  await expect(last.locator(".hit")).toHaveText("<b>Ask</b>");
  await expect(last.locator(".hit b")).toHaveCount(0);
});

test("期限切れのカレンダーは鍵の小窓を開かずに許可を待つ", async ({ page, app, dataDir }) => {
  await enterInbox(page);
  edit(
    dataDir,
    "UPDATE connectors SET service='google_calendar',feed='invites',connect_method='browser_login',state='expired' WHERE id='con_01'"
  );
  await page.reload();
  await shape(app, { reconnect: { wait: 3000 } });
  await openSettings(page, "apps");
  await page.locator('[data-st-app="con_01"]').click();
  await page.locator("[data-st-reconnect]").click();
  await expect(page.locator(".st-dlg")).toHaveCount(0);
  await page.locator("[data-st-calendar-stop]").click();
  await expect.poll(() => called(app, "stop_github_login")).toBe(1);
});

const meeting = "佐藤さんと打ち合わせ";
const team = ["田中 健", "鈴木", "高橋", "山田"].map((name, i) => ({
  name,
  address: `team${i}@example.com`
}));
const block = (title: string, a: number, b: number) => ({ title, ...span(a, b), overlaps: false });
const lunch = block("昼休み", 12, 13),
  dentist = block("歯医者", 13.5, 14.5),
  review = block("週次レビュー", 16.5, 17);
const friday = [block("朝礼", 33, 33.5), block("昼休み", 36, 37)];
function plans(scene: string): EventChange[] {
  const base: EventChange = {
    action: "create",
    title: meeting,
    guests: [{ name: "佐藤 美咲", address: "misaki@example.com" }],
    notes: "",
    info: { ...invite, guests: 1, day: [lunch, dentist, review] }
  };
  if (scene === "own")
    return [
      {
        ...base,
        title: dentist.title,
        guests: [],
        info: { ...base.info, ...span(13.5, 14.5), guests: 0, place: null, day: [lunch, review] }
      }
    ];
  if (scene === "move")
    return [
      {
        ...base,
        title: "定例ミーティング",
        guests: team,
        action: "move",
        info: {
          ...invite,
          ...span(35, 35.5),
          guests: 4,
          place: "会議室 A",
          before: span(34, 34.5),
          day: friday
        }
      }
    ];
  if (scene === "drop")
    return (["delete", "delete_following"] as const).map((action) => ({
      ...base,
      action,
      title: review.title,
      guests: team.slice(0, 2),
      info: { ...invite, ...span(16, 17), repeats: true, day: [lunch, dentist] }
    }));
  return [15, 16, 34].map((h) => ({
    ...base,
    info: { ...base.info, ...span(h, h + 0.5), day: h === 34 ? friday : base.info.day }
  }));
}
for (const [scene, ask, skip] of [
  ["make", "来週のどこかで、佐藤さんと30分の打ち合わせを入れて。", "Don’t create"],
  ["own", "木曜の13時半に歯医者。1時間。", "Don’t create"],
  ["move", "金曜の定例を1時間うしろにずらして。", "Don’t change"],
  ["drop", "木曜の週次レビュー、なしにして。", "Keep it"],
  ["done", "金曜の定例を1時間うしろにずらして。", "Don’t change"]
] as const) {
  test("予定の案 " + scene, async ({ app, page, dataDir }) => {
    await enterInbox(page);
    const done = scene === "done",
      events = plans(done ? "move" : scene),
      first = events[0]!;
    const title = first.title + (first.action === "move" ? "を11時に" : scene === "drop" ? "を消す" : "");
    edit(
      dataDir,
      `BEGIN;
 UPDATE items SET origin='user',source='claude_code',agent_id='agt_01',sender_name=NULL,connector_id=NULL,title='${title}',reason='decision_needed',prep='proposed',priority_source='ai',ai_line=NULL WHERE id='itm_D04';
 UPDATE messages SET author_kind='user',body='${ask}' WHERE id='msg_D04_1';
 UPDATE messages SET kind='proposal',headline='${first.title}',body='',at=${Date.now() - 1000} WHERE id='msg_D04_2';
 DELETE FROM artifacts WHERE item_id='itm_D04';
 DELETE FROM options WHERE proposal_id='prp_D04';
 ${[...events, null].map((e, i) => `INSERT INTO options(id,proposal_id,seq,label,next_kind,next_state,result_text,recommended) VALUES ('opt_cal_${i}','prp_D04',${i + 1},'${e ? "Fallback" : skip}','other','done','Event moved',${i ? 0 : 1});`).join("")}
 ${
   done
     ? `UPDATE items SET state='done',ai_line='Event moved, 4 people told' WHERE id='itm_D04';
 UPDATE options SET event='${JSON.stringify(first)}' WHERE id='opt_cal_0';
 UPDATE proposals SET state='accepted' WHERE id='prp_D04';
 INSERT INTO decisions(id,item_id,proposal_id,option_id,kind,decided_by,commit_at,at) VALUES('dec_cal','itm_D04','prp_D04','opt_cal_0','approve','user',${Date.now()},${Date.now()});`
     : ""
 }
 COMMIT;`
    );
    // 裏が予定を読み取れるようになるまでは、画面へ渡す予定だけを補う。
    await app.evaluate(({ ipcMain }, events) => {
      type Handler = (
        e: unknown,
        name: string,
        input: unknown
      ) => Promise<{ ok: boolean; value: ItemDetail }>;
      const real = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get(
        "octree:call"
      )!;
      ipcMain.removeHandler("octree:call");
      ipcMain.handle("octree:call", async (e, name: string, input: unknown) => {
        const out = await real(e, name, input);
        if (name === "decide" && out.ok)
          Object.assign(out.value, { undo: { id: "undo_calendar", until: Date.now() + 10000 } });
        if (name === "get_item" && out.ok && out.value.item.id === "itm_D04") {
          out.value.change = events[0]!;
          out.value.proposal?.options.forEach((o, i) => (o.event = events[i] ?? null));
        }
        return out;
      });
    }, events);
    await page.reload();
    if (done) await page.locator('.ibx-tab[data-tab="done"]').click();
    await row(page, "itm_D04").click();
    const card = page.locator(".itm-plan"),
      names = page.locator(".itm-op .nm");
    await expect(card).toHaveCount(1);
    if (done) {
      await expect(page.locator(".nt-you p").last()).toHaveText("変えて4人に知らせる");
      await expect(card.locator(".invite")).toHaveText(first.title);
      await expect(page.locator(".nt-tag.is-done")).toContainText("予定を変えて、4人に知らせました");
      return;
    }
    await expect(page.locator(".itm-q")).toHaveCount(0);
    if (scene === "make") {
      await expect(names).toHaveText([
        "木曜 15:00 で招待を送る",
        "木曜 16:00 で招待を送る",
        "金曜 10:00 で招待を送る",
        "作らない"
      ]);
      await expect(card).toContainText("佐藤 美咲 misaki@example.com");
      const scroll = page.locator(".itm-scroll");
      const top = await scroll.evaluate((el) => el.scrollTop);
      await page.keyboard.press("ArrowDown");
      expect(await scroll.evaluate((el) => el.scrollTop)).toBe(top);
      await expect(card).toContainText("16:00–16:30");
    } else if (scene === "own") {
      await expect(names).toHaveText(["作る", "作らない"]);
      await expect(card).toContainText("自分だけの予定");
    } else if (scene === "move") {
      await expect(names).toHaveText(["変えて4人に知らせる", "変えない"]);
      await expect(card).toContainText("会議室 A · 田中 健 ほか3人");
      await expect(card.locator(".old")).toHaveText("前の時間");
      await card.locator("[data-full]").first().hover();
      await expect(page.locator(".fp-tip")).toContainText("田中 健, 鈴木, 高橋, 山田");
    } else {
      await expect(names).toHaveText([
        "この回だけ消して2人に知らせる",
        "これから先も全部消して知らせる",
        "残す"
      ]);
      await expect(card.locator(".old")).toHaveText(review.title);
      await expect(card).toContainText("くり返し");
    }
    if (scene !== "make") {
      await page.keyboard.press("Enter");
      await expect(page.locator(".itm-toast b")).toHaveText(
        scene === "own"
          ? "予定を作ります"
          : scene === "move"
            ? "4人に変更を知らせます"
            : "2人に中止を知らせます"
      );
      return;
    }
    await page.keyboard.press("3");
    await expect(card).toContainText("7月10日（金）");
    await names.last().click();
    await expect(card).toContainText("15:00–15:30");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(740, 490));
    await page.reload();
    await row(page, "itm_D04").click();
    await expect(card.locator(".invite")).toBeVisible();
    const bottom = () => card.locator(".invite").evaluate((el) => el.getBoundingClientRect().bottom);
    const dock = await page.locator(".itm-dock").evaluate((el) => el.getBoundingClientRect().top);
    expect(await bottom()).toBeLessThanOrEqual(dock);
    await page.keyboard.press("ArrowDown");
    await expect(card).toContainText("16:00–16:30");
    expect(await bottom()).toBeLessThanOrEqual(dock);
    await page.keyboard.press("Enter");
    await expect(page.locator(".itm-toast b")).toHaveText("佐藤 美咲 に招待を送ります");
  });
}

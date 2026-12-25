import type { EventInfo } from "../../app/shared/model/item";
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

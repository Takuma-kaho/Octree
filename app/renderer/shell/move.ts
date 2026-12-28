// 案件とスレッドを、別のプロジェクトへ移す（画面詳細設計 2-7）
// - エンジンが作業していないもの（メールなど）は、押したらすぐ移す
// - 作業があるものは、止まっているときだけ。作業するフォルダが変わるので、1枚はさむ
// - 移した先にフォルダがなければ、足すところから
import { beside } from "./folder-path";
import type { ItemDetail } from "@shared/model/item";
import { once, store } from "../store";
import { confirm } from "./confirm";
import { undoFailed, failed } from "./failure";
import { toast } from "./toast";

// いま移せない理由。移せるなら空
export function moveHold({ run, request }: ItemDetail): string {
  if (request) return "Answer the request to move it";
  return run?.state === "working" || run?.state === "queued" ? "Stop the work to move it" : "";
}
const nameOf = (id: string): string => (id === "none" ? "No project" : (store.project(id)?.name ?? ""));

async function move({ item }: ItemDetail, to: string): Promise<boolean> {
  const out = await once(`item:${item.id}`, () =>
    store.call("move_to_project", { item_id: item.id, project_id: to })
  );
  if (!out) return false;
  const undo_id = out.undo?.id;
  const undo = (): void =>
    void once(`undo:${undo_id}`, () => store.call("undo", { undo_id: undo_id ?? "" })).then(
      (done) => done && shown.close(),
      undoFailed(item.title)
    );
  const shown = toast(`Moved to ${nameOf(to)}`, "", {
    wrap: true,
    ...(undo_id !== undefined && {
      button: '<button type="button" data-undo><kbd>Z</kbd>Put back</button>',
      line: true,
      undo
    })
  });
  return true;
}
async function addFolder(to: string): Promise<boolean> {
  const old = store.project(to)?.folders.map((f) => f.path) ?? [];
  const path = (await once("folder", () => store.call("choose_folder", beside(old[0]))))?.path;
  if (!path) return false;
  await store.call("update_project", {
    project_id: to,
    changes: { folders: [...old.filter((p) => p !== path), path] }
  });
  return true;
}
export function moveTo(d: ItemDetail, to: string): void {
  if ((d.item.project_id ?? "none") === to || moveHold(d)) return;
  if (!d.run) return void move(d, to).catch(failed(d.item.title));
  const name = nameOf(to);
  if (to !== "none" && !store.project(to)?.folders.length)
    return confirm({
      title: `${name} has no folder`,
      act: "Add folder",
      calm: true,
      name,
      work: () => addFolder(to),
      next: () => moveTo(d, to)
    });
  confirm({
    title: `Move to ${name}?`,
    act: "Move it",
    calm: true,
    note:
      to === "none"
        ? "Your files stay here. New work uses the thread’s own folder."
        : "From your next message, it works in this project’s folder. The files so far stay where they are.",
    name: d.item.title,
    work: () => move(d, to)
  });
}

import { expect, it, onTestFinished } from "vitest";
import { createBackend } from "../../app/main/ops/entry";
import { projects } from "../../app/main/db/world";
import { run } from "../../app/main/db";
import { automaticProject, reindex } from "../../app/main/db/search";

it("名前、本人の依頼、フォルダとGitHubを照合し、僅差と一般語は選ばない", () => {
  const b = createBackend(),
    db = b.db;
  onTestFinished(() => b.close());
  const active = projects(db).slice(0, 2);
  const [a, c] = active;
  a!.folders = [{ id: "a", path: "/dev/bluebird", github_repo: "example/lighthouse" }];
  const choose = (s: string) => automaticProject(db, active, s)?.id;
  function add(id: string, project: string, body: string) {
    run(
      db,
      `INSERT INTO items(id,state,origin,source,title,reason,prep,priority,priority_source,unread,arrived_at,state_changed_at,project_id)
 VALUES(?,'done','user','codex','改修','decision_needed','none','medium','ai',0,1,1,?)`,
      id,
      project
    );
    run(
      db,
      `INSERT INTO messages(id,item_id,seq,author_kind,failed,kind,body,trust,at) VALUES(?,?,1,'user',0,'message',?,'user',1)`,
      id,
      id,
      body
    );
    reindex(db, id);
  }
  add("auto1", a!.id, "予約フォームのボタンを直して");
  expect(choose("予約フォームのボタンを大きくして")).toBe(a!.id);
  expect(choose("ボタンを直して")).toBeUndefined();
  expect(choose("確認して")).toBeUndefined();
  expect(choose("Bluebirdを確認")).toBe(a!.id);
  expect(choose("lighthouseを修正")).toBe(a!.id);
  expect(choose(c!.name + " 予約フォームのボタン")).toBe(c!.id);
  add("auto2", c!.id, "予約フォームを作成");
  expect(choose("予約フォームのボタンを大きくして")).toBeUndefined();
  db.exec(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<10000)
 INSERT INTO search_index(item_id,title,body) SELECT 'row'||x,'無関係の記録','別の依頼文です' FROM n`);
  const start = performance.now();
  expect(choose("予約フォームのボタンを大きくして")).toBeUndefined();
  process.stdout.write("1万件の自動選択（ms）" + (performance.now() - start) + "\n");
});

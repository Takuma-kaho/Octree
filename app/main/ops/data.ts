import { seed } from "../demo/seed";
import { exportData } from "../files/export";
import { services, type Operations } from "./services";

export const dataOps: Operations<
  "check_app_update" | "install_app_update" | "export_data" | "get_storage" | "delete_all"
> = {
  get_storage({ db }) {
    return services(db).storage.sizes();
  },
  // 探しに行くのは入口（entry.ts）。見つからなければ、いまの版が最新
  check_app_update({ db, latest }) {
    const { version } = services(db);
    return { version, latest: latest ?? version };
  },
  // 待って開き直すのは入口（entry.ts）
  install_app_update: () => ({}),
  export_data({ db, now, selectedPath: path }) {
    const { storage, version } = services(db);
    if (path) exportData(db, storage.root, path, now, version);
    return { path: path ?? null };
  },
  delete_all({ db, now, events }) {
    const { storage, language } = services(db);
    services(db).hub?.reset();
    services(db).servers?.reset();
    // 実行待ちを無効化し、相互参照している案件と自動の作業も同じ書き込みで消す。
    db.exec(`UPDATE runs SET state='stopped' WHERE state IN ('queued','working','waiting_user');
      PRAGMA defer_foreign_keys=ON;
      DELETE FROM demo_messages; DELETE FROM demo_answers; DELETE FROM demo_folders; DELETE FROM demo_matches;
      DELETE FROM demo_deliveries; DELETE FROM learning_counts; DELETE FROM effect_outbox;
      DELETE FROM run_events; DELETE FROM undo_changes; DELETE FROM op_receipts;
      DELETE FROM search_index; DELETE FROM logs; DELETE FROM sync_state;
      DELETE FROM settings; DELETE FROM rules; DELETE FROM pins; DELETE FROM ask_turns; DELETE FROM ask_chats;
      DELETE FROM artifacts; DELETE FROM outbound; DELETE FROM requests; DELETE FROM runs;
      DELETE FROM conversations; DELETE FROM decisions; DELETE FROM options; DELETE FROM proposals; DELETE FROM messages;
      DELETE FROM items; DELETE FROM automations; DELETE FROM policies; DELETE FROM client_apps;
      DELETE FROM mcp_servers; DELETE FROM agents; DELETE FROM connector_scopes;
      DELETE FROM connectors; DELETE FROM project_folders; DELETE FROM projects;`);
    storage.clear();
    seed(db, now, language);
    events.push({ type: "data.deleted" });
    return {};
  }
};

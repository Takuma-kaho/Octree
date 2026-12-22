// この版の値は固定し、後から増えた値は次の移行で扱う。
export const initial = `
CREATE TABLE projects(
 id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, icon TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('active','archived')), sort INTEGER NOT NULL
) STRICT;
CREATE INDEX project_order ON projects(state,sort);
CREATE TABLE project_folders(
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects, path TEXT NOT NULL, seq INTEGER NOT NULL,
 created_by_app INTEGER NOT NULL CHECK(created_by_app IN (0,1)), github_repo TEXT, UNIQUE(project_id,seq)
) STRICT;
CREATE TABLE connectors(
 id TEXT PRIMARY KEY, service TEXT NOT NULL CHECK(service IN ('gmail','slack','x','github','google_calendar','notion','linear','discord')), account_label TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('connected','paused','expired','disconnected','error')),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), feed TEXT NOT NULL CHECK(feed IN ('reply','mentions','mine','invites','assigned','all','off')), agents_allowed INTEGER NOT NULL CHECK(agents_allowed IN (0,1)), checked_at INTEGER, connect_method TEXT CHECK(connect_method IN ('cli_login','browser_login','app_password','api_key')),
 secret_ref TEXT, notice_dismissed_at INTEGER
) STRICT;
CREATE INDEX service_index ON connectors(service);
CREATE TABLE connector_scopes(
 connector_id TEXT REFERENCES connectors, scope TEXT, selected INTEGER NOT NULL CHECK(selected IN (0,1)), PRIMARY KEY(connector_id,scope)
) STRICT;
CREATE TABLE agents(
 id TEXT PRIMARY KEY, engine TEXT NOT NULL CHECK(engine IN ('claude_code','codex','opencode')) UNIQUE, version TEXT, latest_version TEXT, state TEXT NOT NULL CHECK(state IN ('available','update_available','signed_out','not_installed','error')),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), account TEXT, plan_label TEXT, hidden_models TEXT CHECK(hidden_models IS NULL OR json_valid(hidden_models)), default_permission TEXT NOT NULL CHECK(default_permission IN ('ask','edits','auto','full')) DEFAULT 'auto',
 models TEXT CHECK(models IS NULL OR json_valid(models)), efforts TEXT CHECK(efforts IS NULL OR json_valid(efforts)), usage TEXT CHECK(usage IS NULL OR json_valid(usage)), install_command TEXT, checked_at INTEGER
) STRICT;
CREATE TABLE mcp_servers(
 id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT, command TEXT CHECK(command IS NULL OR json_valid(command)), local INTEGER NOT NULL CHECK(local IN (0,1)), state TEXT NOT NULL CHECK(state IN ('signed_in','needs_sign_in','local','off')),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), found_in TEXT CHECK(found_in IS NULL OR json_valid(found_in)), secret_ref TEXT
) STRICT;
CREATE TABLE client_apps(
 id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('claude_code','cursor','claude_desktop','other')), name TEXT NOT NULL, token_hash TEXT UNIQUE, level TEXT NOT NULL CHECK(level IN ('view','suggest','work')),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), key_expires_at INTEGER, connected_at INTEGER, last_used_at INTEGER, deleted_at INTEGER
) STRICT;
CREATE TABLE policies(
 id TEXT PRIMARY KEY, op TEXT NOT NULL CHECK(op IN ('send','reply','decide')), kind TEXT CHECK(kind IN ('send_reply','post','comment','merge','continue_work','create_artifact','answer_request','other')),
 connector_id TEXT REFERENCES connectors, target TEXT CHECK(target IS NULL OR json_valid(target)), project_id TEXT REFERENCES projects, level TEXT NOT NULL CHECK(level IN ('human_first','grace','direct')),
 covers_untrusted INTEGER NOT NULL CHECK(covers_untrusted IN (0,1)), state TEXT NOT NULL CHECK(state IN ('active','paused','deleted')), created_at INTEGER NOT NULL,
 CHECK(target IS NULL OR connector_id IS NOT NULL)
) STRICT;
CREATE INDEX matching_policy ON policies(op,connector_id,state);
CREATE TABLE automations(
 id TEXT PRIMARY KEY, text TEXT NOT NULL, trigger TEXT NOT NULL CHECK(trigger IN ('schedule','similar')), repeat TEXT NOT NULL CHECK(repeat IN ('daily','weekdays','weekly','monthly','hourly','similar')), days TEXT CHECK(days IS NULL OR json_valid(days)), date TEXT CHECK(date='last' OR (CAST(date AS INTEGER) BETWEEN 1 AND 28 AND date=CAST(CAST(date AS INTEGER) AS TEXT))),
 every INTEGER CHECK(every IN (1,2,3,6,12)), time TEXT CHECK(time GLOB '[0-9]:[03]0' OR (time GLOB '[0-2][0-9]:[03]0' AND time<'24:00')),
 match TEXT CHECK(match IS NULL OR json_valid(match)), mode TEXT NOT NULL CHECK(mode IN ('ask_first','act_and_notify','background')), engine TEXT NOT NULL CHECK(engine IN ('claude_code','codex','opencode')), model TEXT NOT NULL, effort TEXT NOT NULL CHECK(effort IN ('low','medium','high','max','xhigh')), speed TEXT NOT NULL CHECK(speed IN ('standard','fast')),
 permission TEXT NOT NULL CHECK(permission IN ('ask','edits','auto','full')), files TEXT CHECK(files IS NULL OR json_valid(files)), project_id TEXT REFERENCES projects, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), last_run_at INTEGER,
 next_run_at INTEGER, first_item_id TEXT REFERENCES items
) STRICT;
CREATE INDEX next_automation ON automations(enabled,next_run_at);
CREATE TABLE items(
 id TEXT PRIMARY KEY, state TEXT NOT NULL CHECK(state IN ('needs_decision','in_progress','done','hidden')), origin TEXT NOT NULL CHECK(origin IN ('connector','agent','user','other_app')), source TEXT NOT NULL CHECK(source IN ('gmail','slack','x','github','google_calendar','notion','linear','discord','claude_code','codex','opencode')),
 connector_id TEXT REFERENCES connectors, agent_id TEXT REFERENCES agents, client_app_id TEXT REFERENCES client_apps,
 automation_id TEXT REFERENCES automations, parent_item_id TEXT REFERENCES items, external_id TEXT,
 sender_name TEXT, title TEXT NOT NULL, ai_line TEXT, reason TEXT NOT NULL CHECK(reason IN ('reply_needed','decision_needed','review_needed','fyi','maybe')), prep TEXT NOT NULL CHECK(prep IN ('none','drafted','proposed','answered')), priority TEXT NOT NULL CHECK(priority IN ('urgent','high','medium','low')),
 priority_source TEXT NOT NULL CHECK(priority_source IN ('ai','user','learned')), project_id TEXT REFERENCES projects, mode TEXT CHECK(mode IN ('ask_first','act_and_notify','background')), work_state TEXT CHECK(work_state IN ('working','queued','stopped')),
 outcome TEXT CHECK(outcome IN ('replied','sent','merged','posted','marked_done','ran_in_background')), unread INTEGER NOT NULL CHECK(unread IN (0,1)), ask_reads TEXT, ask_suggestions TEXT CHECK(ask_suggestions IS NULL OR json_valid(ask_suggestions)), current_from_seq INTEGER NOT NULL DEFAULT 1,
 arrived_at INTEGER NOT NULL, state_changed_at INTEGER NOT NULL, deleted_at INTEGER, opened_order INTEGER
) STRICT;
CREATE INDEX inbox ON items(state,priority,arrived_at);
CREATE INDEX by_project ON items(project_id);
CREATE UNIQUE INDEX external_item ON items(connector_id,external_id);
CREATE TABLE messages(
 id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items, seq INTEGER NOT NULL, author_kind TEXT NOT NULL CHECK(author_kind IN ('person','agent','user','system')),
 author_name TEXT, author_address TEXT, author_color TEXT, engine TEXT CHECK(engine IN ('claude_code','codex','opencode')), model TEXT, label TEXT, headline TEXT,
 failed INTEGER NOT NULL CHECK(failed IN (0,1)), kind TEXT NOT NULL CHECK(kind IN ('message','question','report','proposal','draft','work_log','command','outcome')), body TEXT, "to" TEXT, command TEXT CHECK(command IS NULL OR json_valid(command)), work TEXT CHECK(work IS NULL OR json_valid(work)), trust TEXT NOT NULL CHECK(trust IN ('user','local_workspace','external_untrusted')), at INTEGER NOT NULL,
 send_label TEXT, original_body TEXT, UNIQUE(item_id,seq)
) STRICT;
CREATE TABLE proposals(
 id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items, question TEXT NOT NULL, explain TEXT,
 state TEXT NOT NULL CHECK(state IN ('open','accepted','rejected','replaced')), created_at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX open_proposal ON proposals(item_id) WHERE state='open';
CREATE TABLE options(
 id TEXT PRIMARY KEY, proposal_id TEXT NOT NULL REFERENCES proposals, seq INTEGER NOT NULL, label TEXT NOT NULL,
 next_kind TEXT NOT NULL CHECK(next_kind IN ('send_reply','post','comment','merge','continue_work','create_artifact','answer_request','other')), next_state TEXT NOT NULL CHECK(next_state IN ('needs_decision','in_progress','done','hidden')), result_text TEXT NOT NULL, recommended INTEGER NOT NULL CHECK(recommended IN (0,1)), recommend_reason TEXT,
 connector_id TEXT REFERENCES connectors, UNIQUE(proposal_id,seq)
) STRICT;
CREATE TABLE decisions(
 id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items, proposal_id TEXT REFERENCES proposals,
 option_id TEXT REFERENCES options, kind TEXT NOT NULL CHECK(kind IN ('approve','instruct','reply','done','hide')), decided_by TEXT NOT NULL CHECK(decided_by IN ('user','policy')), policy_id TEXT REFERENCES policies,
 reply_text TEXT, reply_route TEXT CHECK(reply_route IN ('same_thread','new_thread_with_summary')), undone_at INTEGER, commit_at INTEGER NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE INDEX history ON decisions(item_id,at);
CREATE TABLE runs(
 id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items, agent_id TEXT NOT NULL REFERENCES agents,
 started_by TEXT NOT NULL CHECK(started_by IN ('user','automation','run','client_app')), parent_id TEXT,
 model TEXT NOT NULL, effort TEXT NOT NULL CHECK(effort IN ('low','medium','high','max','xhigh')), speed TEXT NOT NULL CHECK(speed IN ('standard','fast')), permission TEXT NOT NULL CHECK(permission IN ('ask','edits','auto','full')), trust TEXT NOT NULL CHECK(trust IN ('user','local_workspace','external_untrusted')),
 folder_id TEXT REFERENCES project_folders, copy_path TEXT, session_id TEXT, state TEXT NOT NULL CHECK(state IN ('queued','working','waiting_user','stopped','succeeded','failed','cancelled')),
 started_at INTEGER NOT NULL, stopped_at INTEGER, ended_at INTEGER, waiting_for TEXT
) STRICT;
CREATE INDEX item_runs ON runs(item_id,state);
CREATE TABLE requests(
 id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items, run_id TEXT NOT NULL REFERENCES runs, kind TEXT NOT NULL CHECK(kind IN ('command','file_change','network','tool','question')),
 detail TEXT CHECK(detail IS NULL OR json_valid(detail)), engine_options TEXT CHECK(engine_options IS NULL OR json_valid(engine_options)), state TEXT NOT NULL CHECK(state IN ('pending','answered','expired','cancelled')), answer TEXT CHECK(answer IN ('allow_once','allow_session','deny')),
 answered_by TEXT CHECK(answered_by IN ('user','engine')), expires_at INTEGER, created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX item_requests ON requests(item_id,state);
CREATE TABLE outbound(
 id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items, decision_id TEXT NOT NULL REFERENCES decisions,
 run_id TEXT REFERENCES runs, connector_id TEXT NOT NULL REFERENCES connectors, kind TEXT NOT NULL CHECK(kind IN ('send_reply','post','comment','merge','continue_work','create_artifact','answer_request','other')), level TEXT NOT NULL CHECK(level IN ('human_first','grace','direct')),
 trust TEXT NOT NULL CHECK(trust IN ('user','local_workspace','external_untrusted')), "to" TEXT, payload TEXT CHECK(payload IS NULL OR json_valid(payload)) NOT NULL, state TEXT NOT NULL CHECK(state IN ('waiting','sending','sent','failed','cancelled')), send_after INTEGER NOT NULL,
 idempotency_key TEXT NOT NULL UNIQUE, external_id TEXT, error TEXT, sent_at INTEGER
) STRICT;
CREATE INDEX due_send ON outbound(state,send_after);
CREATE TABLE artifacts(
 id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items, message_id TEXT REFERENCES messages, trust TEXT NOT NULL CHECK(trust IN ('user','local_workspace','external_untrusted')),
 kind TEXT NOT NULL CHECK(kind IN ('image','comparison','choices','table','chart','report','prototype','code_change','test_result','command','error','post','file')), name TEXT NOT NULL, data TEXT CHECK(data IS NULL OR json_valid(data)), file_path TEXT, pages TEXT CHECK(pages IS NULL OR json_valid(pages))
) STRICT;
CREATE INDEX item_artifacts ON artifacts(item_id);
CREATE TABLE pins(
 id TEXT PRIMARY KEY, artifact_id TEXT NOT NULL REFERENCES artifacts, item_id TEXT NOT NULL REFERENCES items,
 n INTEGER NOT NULL, page INTEGER NOT NULL, path TEXT NOT NULL, fx REAL CHECK(fx BETWEEN 0 AND 1),
 fy REAL CHECK(fy BETWEEN 0 AND 1), x REAL CHECK(x BETWEEN 0 AND 100), y REAL CHECK(y BETWEEN 0 AND 100),
 sent INTEGER NOT NULL CHECK(sent IN (0,1)), created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX artifact_pins ON pins(artifact_id);
CREATE TABLE ask_turns(
 id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items, seq INTEGER NOT NULL, question TEXT NOT NULL,
 refs TEXT CHECK(refs IS NULL OR json_valid(refs)), answer TEXT, state TEXT NOT NULL CHECK(state IN ('answering','done','stopped')), engine TEXT NOT NULL CHECK(engine IN ('claude_code','codex','opencode')), model TEXT NOT NULL, format TEXT CHECK(format IN ('markdown','demo_html')),
 at INTEGER NOT NULL, deleted_at INTEGER, UNIQUE(item_id,seq)
) STRICT;
CREATE TABLE rules(
 id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('hide','priority','recommendation')), source TEXT NOT NULL CHECK(source IN ('hide_reason','priority_change','decision_history','written')), text TEXT NOT NULL, origin TEXT NOT NULL,
 condition TEXT CHECK(condition IS NULL OR json_valid(condition)), effect TEXT CHECK(effect IS NULL OR json_valid(effect)), state TEXT NOT NULL CHECK(state IN ('active','paused','deleted')), hits INTEGER NOT NULL,
 last_hit_at INTEGER, origin_item_id TEXT REFERENCES items, created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX active_rules ON rules(kind,state);
CREATE TABLE logs(
 id TEXT PRIMARY KEY, actor TEXT NOT NULL CHECK(actor IN ('user','agent','system','other_app')), op TEXT NOT NULL, target_kind TEXT, target_id TEXT, diff TEXT CHECK(diff IS NULL OR json_valid(diff)), at INTEGER NOT NULL
) STRICT;
CREATE INDEX log_time ON logs(at);
CREATE INDEX log_target ON logs(target_id);
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT CHECK(value IS NULL OR json_valid(value)) NOT NULL, updated_at INTEGER NOT NULL) STRICT;
CREATE TABLE sync_state(
 connector_id TEXT PRIMARY KEY REFERENCES connectors, cursor TEXT, state TEXT NOT NULL CHECK(state IN ('idle','syncing','backoff')),
 retry_at INTEGER, last_error TEXT
) STRICT;
CREATE VIRTUAL TABLE search_index USING fts5(item_id UNINDEXED,title,body,sender,project,tokenize='trigram');
CREATE TABLE op_receipts(
 op_id TEXT PRIMARY KEY, op TEXT NOT NULL, actor TEXT NOT NULL CHECK(actor IN ('user','agent','system','other_app')), caller_id TEXT, accepted_at INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('succeeded','failed')), result TEXT CHECK(result IS NULL OR json_valid(result)), error TEXT CHECK(error IN ('not_connected','auth_expired','rate_limited','agent_unavailable','usage_exhausted','send_failed','timeout','duplicate','not_allowed','paused','over_limit','human_only','invalid_request','not_found','too_large','busy'))
) STRICT;
CREATE TABLE effect_outbox(
 id TEXT PRIMARY KEY, op_id TEXT NOT NULL, run_id TEXT REFERENCES runs,
 kind TEXT NOT NULL CHECK(kind IN ('send_outbound','answer_request','prompt_engine','remove_copy','demo_arrival')),
 payload TEXT CHECK(payload IS NULL OR json_valid(payload)) NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','running','succeeded','failed','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0, available_at INTEGER NOT NULL, lease_owner TEXT, lease_expires_at INTEGER,
 last_error TEXT, created_at INTEGER NOT NULL, completed_at INTEGER
) STRICT;
CREATE INDEX due_effect ON effect_outbox(status,available_at);
CREATE INDEX effect_op ON effect_outbox(op_id);
CREATE TABLE run_events(
 seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES runs, event_type TEXT NOT NULL,
 payload TEXT CHECK(payload IS NULL OR json_valid(payload)) NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE INDEX run_history ON run_events(run_id,seq);
CREATE TABLE undo_changes(
 id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items, op_id TEXT NOT NULL, until INTEGER NOT NULL,
 previous TEXT CHECK(previous IS NULL OR json_valid(previous)) NOT NULL, undone_at INTEGER
) STRICT;
CREATE TABLE learning_counts(key TEXT PRIMARY KEY, count INTEGER NOT NULL CHECK(count>=0)) STRICT;
CREATE TABLE demo_deliveries(idempotency_key TEXT PRIMARY KEY, external_id TEXT NOT NULL) STRICT;
`;

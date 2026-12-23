-- 旧版の投稿と、閉じている間に予定時刻が過ぎた作業。現行のデモデータには依存しない。
INSERT INTO agents(id,engine,state,enabled,hidden_models,models,efforts,usage)
VALUES ('agt_01','claude_code','available',1,'[]','[]','["medium"]','[]');
INSERT INTO items(id,state,origin,source,agent_id,title,reason,prep,priority,priority_source,mode,unread,arrived_at,state_changed_at)
VALUES ('itm_D07','needs_decision','agent','claude_code','agt_01','今週の更新のお知らせ','decision_needed','proposed','medium','ai','ask_first',0,1,1);
INSERT INTO artifacts(id,item_id,trust,kind,name,data)
VALUES ('art_D07_1','itm_D07','local_workspace','post','',
'{"kind":"post","account_name":"メモアプリ","account":"@memo_app_jp","text":"今週の更新","images":["demo:0","demo:1","demo:2"],"chosen_image":1}');
INSERT INTO automations(id,text,trigger,repeat,days,time,mode,engine,model,effort,speed,permission,files,enabled,next_run_at)
VALUES ('aut_03','今週の報告','schedule','weekly','["fri"]','17:00','act_and_notify','claude_code','Opus 5.5','medium','standard','auto','[]',1,1);
INSERT INTO settings VALUES ('language','"ja"',1);
INSERT INTO messages(id,item_id,seq,author_kind,kind,label,body,trust,failed,at) VALUES
('msg_1','itm_D07',1,'user','message','src/a:b.ts:42','移行前の指摘','user',0,1),
('msg_2','itm_D07',2,'agent','report','src/a.ts:3','報告','local_workspace',0,2),
('msg_3','itm_D07',3,'user','message','メモ:3行','本文','user',0,3);

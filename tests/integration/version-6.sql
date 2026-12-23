-- 直前の版の差分コメントと、似たラベルを持つ通常の1通。
INSERT INTO items(id,state,origin,source,title,reason,prep,priority,priority_source,unread,arrived_at,state_changed_at)
VALUES ('itm_D07','needs_decision','agent','claude_code','変更の確認','review_needed','none','medium','ai',0,1,1);
INSERT INTO messages(id,item_id,seq,author_kind,kind,label,body,trust,failed,at) VALUES
('msg_1','itm_D07',1,'user','message','src/a:b.ts:42','移行前の指摘','user',0,1),
('msg_2','itm_D07',2,'agent','report','src/a.ts:3','報告','local_workspace',0,2),
('msg_3','itm_D07',3,'user','message','メモ:3行','本文','user',0,3);
INSERT INTO search_index VALUES ('itm_D07','変更の確認','移行前の指摘','claude code','');
INSERT INTO settings VALUES ('language','"ja"',1);
INSERT INTO artifacts(id,item_id,trust,kind,name,data) VALUES
('art_1','itm_D07','local_workspace','code_change','','{"kind":"code_change","added":1,"removed":0,"pull_request":null,"files":[{"path":"src/a:b.ts","added":1,"removed":0,"hunk":null}]}');

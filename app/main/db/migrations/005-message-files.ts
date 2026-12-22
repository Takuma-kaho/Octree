// 1通に付けたものと、新しいスレッドのはじめのモデルを残せるようにする。
// SQLite は表の CHECK だけを変えられないので、設定の表を作り直す
export const messageFiles = `
ALTER TABLE messages ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(attachments));

ALTER TABLE settings RENAME TO previous_settings;
CREATE TABLE settings(
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL CHECK(json_valid(value)),
  updated_at INTEGER NOT NULL,
  CHECK(CASE
    WHEN key IN ('sound','badge','quiet_hours','morning_summary','open_at_login','ask_before_quit',
                 'scenery','learn','auto_sort','allow_other_apps','show_fyi')
      THEN json_type(value) IN ('true','false')
    WHEN key IN ('quiet_from','quiet_to','morning_summary_at')
      THEN json_extract(value,'$') GLOB '[0-9]:[03]0' OR
        (json_extract(value,'$') GLOB '[0-2][0-9]:[03]0' AND json_extract(value,'$')<'24:00')
    WHEN key='favorite_models' THEN json_type(value)='array'
    WHEN key='default_model' THEN json_type(value)='object'
    ELSE json_type(value)='text' AND CASE key
      WHEN 'notify' THEN json_extract(value,'$') IN ('all','urgent','off')
      WHEN 'open_to' THEN json_extract(value,'$') IN ('to_decide','last')
      WHEN 'send_key' THEN json_extract(value,'$') IN ('enter','cmd_enter')
      WHEN 'time_format' THEN json_extract(value,'$') IN ('relative','clock')
      WHEN 'language' THEN json_extract(value,'$') IN ('ja','en','zh-Hans','zh-Hant','ko','es','pt','fr','de')
      WHEN 'theme' THEN json_extract(value,'$') IN ('system','light','dark')
      WHEN 'text_size' THEN json_extract(value,'$') IN ('small','default','large')
      WHEN 'inbox_rows' THEN json_extract(value,'$') IN ('one_line','two_lines')
      WHEN 'reduce_motion' THEN json_extract(value,'$') IN ('system','on','off')
      WHEN 'fallback_model' THEN json_extract(value,'$') IN ('none','codex','claude')
      WHEN 'default_mode' THEN json_extract(value,'$') IN ('ask_first','act_and_notify','background')
      WHEN 'default_priority' THEN json_extract(value,'$') IN ('agent_decides','urgent','high','medium','low')
      WHEN 'show_work' THEN json_extract(value,'$') IN ('live','when_done')
      WHEN 'keep_done' THEN json_extract(value,'$') IN ('30','90','forever')
      WHEN 'sort_to_decide' THEN json_extract(value,'$') IN ('priority','newest','oldest')
      WHEN 'sort_others' THEN json_extract(value,'$') IN ('newest','oldest')
      WHEN 'group_by' THEN json_extract(value,'$') IN ('none','project','source')
      ELSE 0 END
    END)
) STRICT;
INSERT INTO settings SELECT * FROM previous_settings;
DROP TABLE previous_settings;
`;

// 送り主の代わりにアプリ名を使っていた決まりだけを外す。同名の人やアプリからの通知の決まりと、書き直した文は残す。
// もとの案件を片付けたあとは、自分のスレッド（エンジンの名前）のものと分かるときだけ外す
const engines = "'Claude Code','Codex','OpenCode','Antigravity','Grok'";
const fallback = `(source='priority_change' AND state!='deleted' AND CASE
  WHEN EXISTS (SELECT 1 FROM items WHERE id=rules.origin_item_id)
    THEN json_extract(condition,'$.sender') IN
      (${engines},'Gmail','Slack','X','GitHub','Google Calendar','Notion','Linear')
      AND (SELECT sender_name FROM items WHERE id=rules.origin_item_id) IS NULL
  ELSE json_extract(condition,'$.sender') IN (${engines})
    AND trust IS NOT 'external_untrusted' AND text NOT LIKE '%さんは%' END)`;
const key = "json_array('priority',json_extract(condition,'$.sender'),json_extract(effect,'$.priority'))";
export const prioritySenders = `
DELETE FROM learning_counts WHERE key IN (SELECT ${key} FROM rules WHERE ${fallback})
  AND key NOT IN (SELECT ${key} FROM rules WHERE state!='deleted' AND source='priority_change' AND ${fallback} IS NOT 1);
UPDATE rules SET state='deleted' WHERE ${fallback};
`;

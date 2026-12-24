// 登録時のアカウントが不明な古い許可では、自動返信しない。
export const routine = `
ALTER TABLE policies ADD COLUMN target_account TEXT;
ALTER TABLE runs ADD COLUMN routine_target TEXT;
CREATE TRIGGER finish_routine AFTER UPDATE OF state ON outbound
WHEN NEW.state IN ('sent','failed','cancelled') AND NEW.run_id IS NOT NULL
BEGIN
  UPDATE runs SET state=CASE NEW.state WHEN 'sent' THEN 'succeeded' ELSE NEW.state END,
    ended_at=coalesce(NEW.sent_at,NEW.send_after)
    WHERE id=NEW.run_id AND routine_target IS NOT NULL;
END;
`;

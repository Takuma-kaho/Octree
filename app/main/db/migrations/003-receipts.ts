// 以前の記録には引数の照合手段がない。二重実行を防ぐためIDは残し、古い結果は返さない。
export const receipts = `
ALTER TABLE op_receipts ADD COLUMN input_hash TEXT;
UPDATE op_receipts SET result=NULL;
`;

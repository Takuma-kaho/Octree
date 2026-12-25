// 担当の Issue を、次の状態に進める選択肢。相手のサービスの、状態の ID
export const issueMoves = `
ALTER TABLE options ADD COLUMN move TEXT;
`;

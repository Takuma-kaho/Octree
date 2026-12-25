// 何についての文か（コメントが付いた本文、返信された自分の投稿）
export const messageQuotes = `
ALTER TABLE messages ADD COLUMN quote TEXT;
`;

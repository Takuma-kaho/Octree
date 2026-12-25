// エージェントが出した、予定を作る・変える・消す案。選択肢ごとに1つ
export const eventPlans = `
ALTER TABLE options ADD COLUMN event TEXT CHECK(event IS NULL OR json_valid(event));
`;

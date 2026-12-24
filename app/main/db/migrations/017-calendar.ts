// カレンダーの招待と、出欠の返事
export const calendar = `
ALTER TABLE conversations ADD COLUMN event TEXT CHECK(event IS NULL OR json_valid(event));
ALTER TABLE options ADD COLUMN rsvp TEXT CHECK(rsvp IS NULL OR rsvp IN ('accepted','declined','tentative'));
`;

// 決まりの文の出どころ。もとの案件を片付けたあとも、外から来た文は外から来た文のまま扱う
export const ruleTrust = `
ALTER TABLE rules ADD COLUMN trust TEXT CHECK(trust IN ('user','local_workspace','external_untrusted'));
`;

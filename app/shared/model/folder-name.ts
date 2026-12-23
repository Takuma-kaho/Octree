// 新しいフォルダの名前。画面が先に見せる場所と、裏が作る場所を同じにする（日本語だけの名前は new-project）
export const folderName = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "new-project";

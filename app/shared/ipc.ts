// 画面と裏をつなぐ道の名前。preload が見せるのは、この3つと声（voice.ts）だけ（セキュリティ設計書 5-3）
export const IPC_CALL = "octree:call";
export const IPC_EVENT = "octree:event";
export const IPC_COPY = "octree:copy";

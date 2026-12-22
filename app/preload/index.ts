import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { IPC_CALL, IPC_EVENT } from "@shared/ipc";

// 画面に見せる入口。操作を呼ぶ・できごとを受ける、の2つだけ（内部設計書 3-2）
contextBridge.exposeInMainWorld("octree", {
  call: (op: string, input: unknown): Promise<unknown> => ipcRenderer.invoke(IPC_CALL, op, input),
  on: (listener: (event: unknown) => void): (() => void) => {
    const handle = (_event: IpcRendererEvent, payload: unknown): void => listener(payload);
    ipcRenderer.on(IPC_EVENT, handle);
    return () => ipcRenderer.off(IPC_EVENT, handle);
  }
});

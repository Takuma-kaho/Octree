import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { OctreeBridge } from "@shared/bridge";
import type { OctreeEvent } from "@shared/events";
import { IPC_CALL, IPC_EVENT } from "@shared/ipc";
import type { OpReply } from "@shared/ops";

// 画面に見せる入口。操作を呼ぶ・できごとを受ける、の2つだけ（内部設計書 3-2）
const bridge: OctreeBridge = {
  call: (op, input) => ipcRenderer.invoke(IPC_CALL, op, input) as Promise<OpReply>,
  on: (listener) => {
    const handle = (_event: IpcRendererEvent, payload: OctreeEvent): void => listener(payload);
    ipcRenderer.on(IPC_EVENT, handle);
    return () => ipcRenderer.off(IPC_EVENT, handle);
  }
};

contextBridge.exposeInMainWorld("octree", bridge);

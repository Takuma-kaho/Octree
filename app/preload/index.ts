import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { OctreeBridge } from "@shared/bridge";
import type { OctreeEvent } from "@shared/events";
import { IPC_CALL, IPC_COPY, IPC_EVENT } from "@shared/ipc";
import type { OpReply } from "@shared/ops";
import {
  VOICE_AUDIO,
  VOICE_CANCEL,
  VOICE_SETTINGS,
  VOICE_START,
  VOICE_STOP,
  VOICE_TEXT,
  type VoiceStart,
  type VoiceText
} from "@shared/voice";

// 画面に見せる入口。操作を呼ぶ・できごとを受ける・写す・声を文字にする、だけ（内部設計書 3-2）
const bridge: OctreeBridge = {
  call: (op, input) => ipcRenderer.invoke(IPC_CALL, op, input) as Promise<OpReply>,
  on: (listener) => {
    const handle = (_event: IpcRendererEvent, payload: OctreeEvent): void => listener(payload);
    ipcRenderer.on(IPC_EVENT, handle);
    return () => ipcRenderer.off(IPC_EVENT, handle);
  },
  copy: (text) => ipcRenderer.invoke(IPC_COPY, text) as Promise<void>,
  voice: {
    start: (at) => ipcRenderer.invoke(VOICE_START, at) as Promise<VoiceStart>,
    audio: (id, samples) => ipcRenderer.send(VOICE_AUDIO, id, samples),
    stop: (id) => ipcRenderer.invoke(VOICE_STOP, id) as Promise<string>,
    cancel: (id) => ipcRenderer.send(VOICE_CANCEL, id),
    onText: (listener) => {
      const handle = (_event: IpcRendererEvent, text: VoiceText): void => listener(text);
      ipcRenderer.on(VOICE_TEXT, handle);
      return () => ipcRenderer.off(VOICE_TEXT, handle);
    },
    openSettings: () => ipcRenderer.send(VOICE_SETTINGS)
  }
};

if (process.isMainFrame) contextBridge.exposeInMainWorld("octree", bridge);

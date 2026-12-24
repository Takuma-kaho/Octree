import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  VOICE_AUDIO,
  VOICE_CANCEL,
  VOICE_RATE,
  VOICE_SETTINGS,
  VOICE_START,
  VOICE_STOP
} from "@shared/voice";
import type { Voice } from "./index";

const Place = z.object({
  place: z.enum(["reply", "ask", "thread", "automation"]),
  item_id: z.string().max(100).nullable()
});
const Id = z.uuid();

// 自分の画面から来たものだけを通す。音は1回に1秒分まで
export function openVoiceChannel(
  voice: Voice,
  own: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean,
  openSettings: () => void
) {
  ipcMain.handle(VOICE_START, (event, raw: unknown) => {
    const at = Place.safeParse(raw);
    return own(event) && at.success ? voice.start(at.data) : { state: "failed" };
  });
  ipcMain.handle(VOICE_STOP, (event, raw: unknown) => {
    const id = Id.safeParse(raw);
    return own(event) && id.success ? voice.stop(id.data) : "";
  });
  const audio = (event: IpcMainEvent, raw: unknown, samples: unknown) => {
    const id = Id.safeParse(raw);
    if (own(event) && id.success && samples instanceof Int16Array && samples.length <= VOICE_RATE)
      voice.audio(id.data, samples);
  };
  const cancel = (event: IpcMainEvent, raw: unknown) => {
    const id = Id.safeParse(raw);
    if (own(event) && id.success) voice.cancel(id.data);
  };
  const settings = (event: IpcMainEvent) => {
    if (own(event)) openSettings();
  };
  ipcMain.on(VOICE_AUDIO, audio);
  ipcMain.on(VOICE_CANCEL, cancel);
  ipcMain.on(VOICE_SETTINGS, settings);
  return () => {
    ipcMain.removeHandler(VOICE_START);
    ipcMain.removeHandler(VOICE_STOP);
    ipcMain.off(VOICE_AUDIO, audio);
    ipcMain.off(VOICE_CANCEL, cancel);
    ipcMain.off(VOICE_SETTINGS, settings);
    voice.close();
  };
}

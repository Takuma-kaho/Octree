// 部品を挟まず自分で ACP を話し、使用量や履歴は別のコマンドで扱うエンジンの、違うところだけ
import type {
  ClientContext,
  RequestPermissionRequest,
  SessionUpdate
} from "@agentclientprotocol/sdk/unstable";
import type { Engine } from "@shared/codes";
import { antigravity } from "./antigravity";
import { grok } from "./grok";
import type { Installation } from "./process";
import type { EngineProbe, SessionStart } from "./types";

export interface Dialect {
  // 起動の引数。start がないときは、状態を調べるだけ
  args(start?: SessionStart): string[];
  // 届いたものを、ほかのエンジンと同じ形にそろえる。null は、見せずに飛ばす（許可なら、答えずに断る）
  reader(cwd: string): {
    update(update: SessionUpdate): SessionUpdate | null;
    permission(request: RequestPermissionRequest): RequestPermissionRequest | null;
    // 許可しなかったときに、答えに添えるもの
    denied?: Record<string, unknown>;
  };
  // opened：調べるために始めた会話。終わったら forget で消す
  inspect(
    agent: ClientContext,
    installation: Installation,
    cwd: string,
    probe: EngineProbe,
    opened: (sessionId: string) => void
  ): Promise<void>;
  usage(installation: Installation, models: string[]): Promise<EngineProbe["usage"]>;
  forget(installation: Installation, sessionId: string): Promise<void>;
}
export const DIALECTS: Partial<Record<Engine, Dialect>> = { antigravity, grok };

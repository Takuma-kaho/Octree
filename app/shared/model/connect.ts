import type { ConnectMethod, Service } from "../codes";

// 鍵を自分で入れるサービスの、欄の名前（並びは画面と同じ）。secret のものは伏せて入れる
export const CONNECT_FIELDS = {
  gmail: [
    { name: "email", secret: false },
    { name: "app_password", secret: true }
  ],
  x: [
    { name: "api_key", secret: true },
    { name: "api_secret", secret: true }
  ],
  discord: [{ name: "bot_token", secret: true }]
} as const satisfies Partial<Record<Service, readonly { name: string; secret: boolean }[]>>;

// つなぎ方（導入・運用設計書 2-4）。Slack は段階4で api_key に変える（今の画面は、ブラウザでつなぐ形）
export const CONNECT_METHOD: Record<Service, ConnectMethod> = {
  gmail: "app_password",
  slack: "browser_login",
  x: "api_key",
  github: "cli_login",
  google_calendar: "browser_login",
  notion: "browser_login",
  linear: "browser_login",
  discord: "api_key"
};

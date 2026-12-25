import type { ConnectMethod, Service } from "../codes";

// 鍵を自分で入れるサービスの、欄の名前（並びは画面と同じ）。secret のものは伏せて入れる
export const CONNECT_FIELDS = {
  gmail: [
    { name: "email", secret: false },
    { name: "app_password", secret: true }
  ],
  // 自分用に登録したアプリの ID（Native App なので秘密はない）。このあと、ブラウザで許可する
  x: [{ name: "client_id", secret: false }],
  slack: [{ name: "token", secret: true }],
  // 自分用の鍵（Google の Personal mode）。このあと、ブラウザで許可する
  google_calendar: [
    { name: "client_id", secret: false },
    { name: "client_secret", secret: true }
  ],
  linear: [{ name: "token", secret: true }],
  notion: [{ name: "token", secret: true }],
  // 手元の gh がないときだけ
  github: [{ name: "token", secret: true }]
} as const satisfies Partial<Record<Service, readonly { name: string; secret: boolean }[]>>;

// つなぎ方（導入・運用設計書 2-4）
export const CONNECT_METHOD: Record<Service, ConnectMethod> = {
  gmail: "app_password",
  slack: "api_key",
  x: "browser_login",
  github: "cli_login",
  google_calendar: "browser_login",
  notion: "api_key",
  linear: "api_key"
};

// 自分用の Slack アプリを、中身を入れたまま作り始めるページ。会話を読み、本人として返すための許可だけを求める
const SLACK_SCOPES = [
  "channels:history",
  "channels:read",
  "chat:write",
  "files:read",
  "files:write",
  "groups:history",
  "groups:read",
  "im:history",
  "im:read",
  "im:write",
  "mpim:history",
  "mpim:read",
  "search:read",
  "users:read"
];
export const SLACK_APP_URL =
  "https://api.slack.com/apps?new_app=1&manifest_json=" +
  encodeURIComponent(
    JSON.stringify({
      display_information: { name: "Octree" },
      oauth_config: { scopes: { user: SLACK_SCOPES } },
      settings: { org_deploy_enabled: false, socket_mode_enabled: false, token_rotation_enabled: false }
    })
  );
// 自分のアカウントだけで使う鍵を作るページ。審査は要らない
export const GOOGLE_CLIENT_URL =
  "https://console.cloud.google.com/auth/overview/personal?apis=ws&clientType=desktop&isAgent=true";
export const GOOGLE_API_URL =
  "https://console.cloud.google.com/flows/enableapi?apiid=calendar-json.googleapis.com";
// Linear の「Security & access」。ここで自分用の鍵を作る
export const LINEAR_KEY_URL = "https://linear.app/settings/account/security";
export const GITHUB_TOKEN_URL = "https://github.com/settings/tokens/new?scopes=repo&description=Octree";

// 人に送るものを、元に戻せる時間（承認制御設計 5章）
export const SEND_UNDO_MS = 10000;
export const X_CONSOLE_URL = "https://console.x.com";
// X は、登録した戻り先と一字一句同じでないと許可のページを出さない。番号も固定する
export const X_LOGIN_PORT = 43110;
export const X_CALLBACK_URL = `http://127.0.0.1:${X_LOGIN_PORT}/oauth/callback`;
export const NOTION_TOKEN_URL = "https://www.notion.so/developers/tokens";

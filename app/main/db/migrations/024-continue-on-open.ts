import { saveLocation } from "./023-save-location";

// 「終了する前に確認」をやめて、「開き直したら作業を続ける」を入れる。ほかの設定の決まりは、前の版のまま
export const continueOnOpen = saveLocation
  .replace("'ask_before_quit'", "'continue_on_open'")
  .replace(
    "SELECT * FROM previous_settings;",
    "SELECT * FROM previous_settings WHERE key!='ask_before_quit';"
  );

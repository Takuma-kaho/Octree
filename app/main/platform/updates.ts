// アプリの新しい版（導入・運用設計書 3章）。見つけたら裏で落としておき、アプリを終わらせたときに入れ替わる
export interface Feed {
  // 新しい版の番号。なければ null
  find(): Promise<string | null>;
  // 落として、入れ替える用意をする
  fetch(): Promise<unknown>;
}
export interface Updates {
  check(): Promise<string | null>;
}

export function createUpdates(feed: Feed, wait = 20_000): Updates {
  // 落としている、または落とし終えた版。同じものを毎日落とし直さない
  let held: string | null = null;
  return {
    async check() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("timeout")), wait);
      });
      const latest = await Promise.race([feed.find(), late]).finally(() => clearTimeout(timer));
      if (latest !== null && latest !== held) {
        held = latest;
        void Promise.resolve()
          .then(() => feed.fetch())
          .catch(() => {
            // 次に調べたときに、もう一度落とす
            if (held === latest) held = null;
            console.error("新しい版を用意できませんでした");
          });
      }
      return latest;
    }
  };
}

// アプリの新しい版（導入・運用設計書 3章）。見つけたら裏で落としておき、アプリを終わらせたときに入れ替わる
export interface Feed {
  // 新しい版の番号。なければ null
  find(): Promise<string | null>;
  // 落として、入れ替える用意をする
  fetch(): Promise<unknown>;
  // いま終わらせて、新しい版で開き直す
  restart(): void;
}
export interface Updates {
  check(): Promise<string | null>;
  // 用意ができるまで待って、開き直す。見つけた版がなければ false
  install(): Promise<boolean>;
}

// ready：開き直せば新しい版になる、となったとき。用意できなかったら null
export function createUpdates(feed: Feed, wait = 20_000, ready?: (version: string | null) => void): Updates {
  // 落としている、または落とし終えた版。同じものを毎日落とし直さない
  let held: { version: string; ready: Promise<unknown>; loading: boolean } | null = null;
  function hold(version: string) {
    const mine = { version, ready: Promise.resolve().then(() => feed.fetch()), loading: true };
    held = mine;
    mine.ready.then(
      () => {
        mine.loading = false;
        ready?.(version);
      },
      () => {
        // 次に調べたときに、もう一度落とす
        if (held === mine) held = null;
        ready?.(null);
        console.error("新しい版を用意できませんでした");
      }
    );
  }
  return {
    async install() {
      if (!held) return false;
      await held.ready;
      // 押した画面に答えが届いてから
      setTimeout(() => feed.restart(), 200);
      return true;
    },
    async check() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("timeout")), wait);
      });
      const latest = await Promise.race([feed.find(), late]).finally(() => clearTimeout(timer));
      // 落としている途中にもっと新しい版が出ても、混ぜない。いまの分が終わってから、次に調べたときに落とす
      if (held?.loading) return held.version;
      if (latest !== null && latest !== held?.version) hold(latest);
      return latest;
    }
  };
}

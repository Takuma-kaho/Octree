import type { Page } from "@playwright/test";

// 動きの見比べ。画像の見比べは動きを止めて撮るので、動きが抜けていても、途中で切れていても気づけない。
// ここでは止めずに同じ手順を流し、どの部品で、どの動きが出て、最後まで動いたかを集める

// 1つの動き。例：itm-up@ak-me（.ak-me に itm-up）、→opacity@nt-sugg（.nt-sugg の opacity の移り変わり）
type Motion = {
  key: string;
  // ずっと繰り返すもの（考え中の点など）は、出たかどうかだけを見る
  loops: boolean;
  startedAt: number;
  // 部品は残っているのに、終わる前に消えた
  cut: boolean;
  // 目に見える前に、部品ごと消えた（続けて押した Esc で、開いてすぐ閉じたメニューなど）
  unseen: boolean;
};

export async function watchMotion(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const motions: Motion[] = [];
    const live = new Map<Animation, { motion: Motion; el: Element; end: number }>();
    const seen = new WeakSet<Animation>();
    // 状態の印（is-…）ではない、はじめの class を部品の名前にする
    const nameOf = (el: Element): string =>
      [...el.classList].find((c) => !c.startsWith("is-")) ?? el.tagName.toLowerCase();
    const tick = (): void => {
      // 渡される時刻は、そのコマの始まり。手順を始めた時刻より前のことがあり、始まった動きを数えそこねる
      const now = performance.now();
      for (const a of document.getAnimations()) {
        const effect = a.effect;
        if (seen.has(a) || !(effect instanceof KeyframeEffect) || !effect.target) continue;
        seen.add(a);
        const what =
          a instanceof CSSAnimation
            ? a.animationName
            : a instanceof CSSTransition
              ? `→${a.transitionProperty}`
              : "script";
        const { iterations, endTime } = effect.getComputedTiming();
        const motion: Motion = {
          key: `${what}@${nameOf(effect.target)}${effect.pseudoElement ?? ""}`,
          loops: iterations === Infinity,
          startedAt: now,
          cut: false,
          unseen: false
        };
        motions.push(motion);
        live.set(a, { motion, el: effect.target, end: Number(endTime) });
      }
      for (const [a, { motion, el }] of live) {
        if (a.playState === "running" || a.pending) continue;
        live.delete(a);
        if (a.playState !== "idle") continue;
        // 隠れて消えたものは、切れたとは数えない
        motion.cut = el.isConnected && el.checkVisibility();
        motion.unseen = !motion.cut && now - motion.startedAt < 60;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    Object.assign(window, { parityMotions: motions });
  });
}

const now = (page: Page): Promise<number> => page.evaluate(() => performance.now());

// 手順を1つ流して、そのあいだに始まった動きを返す
export async function motionsOf(page: Page, run: (page: Page) => Promise<void>): Promise<Motion[]> {
  const from = await now(page);
  await run(page);
  // いちばん長い出だしの動き（.3 秒と、行ごとのずれ）が終わるまで
  await page.waitForTimeout(500);
  return page.evaluate(
    (start) =>
      (window as unknown as { parityMotions: Motion[] }).parityMotions.filter((m) => m.startedAt >= start),
    from
  );
}

const entrances = (motions: Motion[]): Motion[] => motions.filter((m) => !m.loops && !m.key.startsWith("→"));
const keys = (motions: Motion[]): Set<string> => new Set(motions.map((m) => m.key));
// 色だけの移り変わりは、マウスの通り道と速さで、出たり出なかったりする
const isHover = (key: string): boolean => /^→[a-z-]*color@/.test(key);

// 試作品にあって、アプリにないもの・途中で切れたもの・余計に出たもの
// dropped・added：わざとやめた動きと、足した動き（known-differences.ts）
export function compareMotion(
  proto: Motion[],
  app: Motion[],
  dropped: readonly string[] = [],
  added: readonly string[] = []
): string[] {
  const has = keys(app),
    wanted = keys(proto.filter((m) => !m.unseen && !isHover(m.key))),
    known = keys(proto),
    cutThere = keys(proto.filter((m) => m.cut));
  return [
    ...[...wanted].filter((k) => !has.has(k) && !dropped.includes(k)).map((k) => `動きがない：${k}`),
    ...[...keys(entrances(app).filter((m) => m.cut))]
      .filter((k) => !cutThere.has(k))
      .map((k) => `途中で切れた：${k}`),
    // 移り変わり（→）は、マウスの置き場所や裏からの返事の速さで増えることがあるので、数えない
    ...[...keys(entrances(app).filter((m) => !m.unseen))]
      .filter((k) => !known.has(k) && !added.some((a) => k.startsWith(a)))
      .map((k) => `試作品にない動き：${k}`)
  ];
}

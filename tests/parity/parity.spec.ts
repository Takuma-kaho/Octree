import { expect, test } from "@playwright/test";
import { assertSceneParity, disposeSharedPrototype, launchParityPair } from "./harness";
import { ALL_PARITY_GROUPS } from "./scenes";

test.describe("試作品とアプリの見た目・振る舞いの一致", () => {
  test.afterAll(async () => {
    await disposeSharedPrototype();
  });

  for (const group of ALL_PARITY_GROUPS) {
    test(group.name, async () => {
      const pair = await launchParityPair();
      try {
        if (group.setup) {
          await pair.runBoth(group.setup);
        }
        for (const scene of group.scenes) {
          await test.step(scene.id, async () => {
            await pair.runBoth(scene.run);
            await assertSceneParity(pair, scene.id);
          });
        }
        expect(pair.proto.problems).toEqual([]);
        expect(pair.app.problems).toEqual([]);
      } finally {
        await pair.close();
      }
    });
  }
});

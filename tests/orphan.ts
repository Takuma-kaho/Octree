import type { ElectronApplication } from "@playwright/test";

// テストが途中で止められると、開いた窓だけが残る。残った窓は、倍率も動きもテスト用に変えてあるので、
// 本物のアプリとまちがえて触られてしまう。開いた親がいなくなったら、窓も自分で閉じる
export async function closeWithTests(electron: ElectronApplication): Promise<void> {
  await electron.evaluate(({ app }) => {
    const parent = process.ppid;
    setInterval(() => process.ppid !== parent && app.exit(), 1000).unref();
  });
}

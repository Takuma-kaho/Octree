// app: は URL.origin が null になるため、方式とホストを別々に比べる。
export function isOwnOrigin(value: string, devUrl?: string) {
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (devUrl) {
      const expected = new URL(devUrl);
      return (
        (expected.protocol === "http:" || expected.protocol === "https:") &&
        url.protocol === expected.protocol &&
        url.host === expected.host
      );
    }
    return url.protocol === "app:" && url.host === "octree";
  } catch {
    return false;
  }
}

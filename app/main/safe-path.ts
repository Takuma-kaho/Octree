import { join, normalize, sep } from "node:path";

// 頼まれた場所を、フォルダの中だけに収める。外に出るもの、読めない書き方のものは null
export function resolveInside(root: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const path = normalize(join(root, decoded === "/" ? "index.html" : decoded));
  return path.startsWith(root + sep) ? path : null;
}

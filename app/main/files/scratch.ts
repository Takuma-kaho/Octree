import { lstatSync, mkdirSync, rmdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterTransaction } from "../db";
import type { Context } from "../ops/context";
import { services } from "../ops/services";

export function scratchPath({ db, now }: Context, key: string, title: string) {
  if (!services(db).live) return null;
  const root = join(services(db).storage.dir, "scratch");
  const date = new Date(now);
  const day = new Date(now - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const slug =
    Array.from(title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-"))
      .slice(0, 24)
      .join("")
      .replace(/^-|-$/g, "") || "thread";
  const path = join(root, day + "-" + slug + "-" + key.slice(-12));
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!lstatSync(root).isDirectory()) throw Error("作業場所が不正です");
  mkdirSync(path, { mode: 0o700 });
  afterTransaction(db, (ok) => {
    if (!ok) rmdirSync(path);
  });
  return path;
}

// 消えた場所を作り直したり、差し替わったリンクをたどったりしない。
export function checkScratch(path: string) {
  if (
    !lstatSync(dirname(path), { throwIfNoEntry: false })?.isDirectory() ||
    !lstatSync(path, { throwIfNoEntry: false })?.isDirectory()
  )
    throw Error("folder");
}

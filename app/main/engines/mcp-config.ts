import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterTransaction, id, one, type Db } from "../db";
import { fail, required } from "../ops/context";

export interface Secrets {
  // 同じ ref があれば入れ替える
  put(ref: string, key: string): void;
  get(ref: string): string;
  remove(ref: string): void;
}
interface Cipher {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(data: Buffer): string;
  getSelectedStorageBackend?(): string;
}
export function secretFiles(root: string, cipher: Cipher): Secrets {
  const dir = join(root, "secrets");
  function file(ref: string) {
    if (!/^key_[\da-f-]+$/.test(ref)) throw Error("invalid_request");
    return join(dir, ref);
  }
  return {
    put(ref, key) {
      if (
        !cipher.isEncryptionAvailable() ||
        (process.platform === "linux" && cipher.getSelectedStorageBackend?.() === "basic_text")
      )
        fail("not_allowed");
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      // 書き終えてから入れ替える。途中で止まっても、前の鍵は残る
      const next = file(ref) + ".new";
      writeFileSync(next, cipher.encryptString(key), { mode: 0o600 });
      renameSync(next, file(ref));
    },
    get: (ref) => cipher.decryptString(readFileSync(file(ref))),
    remove: (ref) => rmSync(file(ref), { force: true })
  };
}

// 引用符とエスケープだけを読む。展開・置換・パイプは行わない。
export function commandLine(line: string) {
  if (/[\r\n\0]/.test(line)) fail("invalid_request");
  const args: string[] = [];
  let quote = "",
    word = "",
    started = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (!quote && /\s/.test(c)) {
      if (started) args.push(word);
      word = "";
      started = false;
      continue;
    }
    started = true;
    if (c === quote) quote = "";
    else if (!quote && (c === "'" || c === '"')) quote = c;
    else if (c === "\\" && quote !== "'" && /[\s'"\\]/.test(line[i + 1] ?? "")) word += line[++i];
    else word += c;
  }
  if (started) args.push(word);
  if (quote || !args[0]) fail("invalid_request");
  return args;
}
export function safeUrl(address: string) {
  if (!URL.canParse(address)) fail("invalid_request");
  const url = new URL(address);
  if (
    url.username ||
    url.password ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
  )
    fail("invalid_request");
  return url;
}
// 鍵を付けないなら、https でなくてもよい（家や会社の中のサーバー）。そのときは true
export function plainUrl(address: string, secret: boolean) {
  if (!URL.canParse(address)) fail("invalid_request");
  const url = new URL(address);
  if (url.search || url.username || url.password || url.hash) fail("invalid_request");
  if (!secret && url.protocol === "http:" && !["localhost", "127.0.0.1"].includes(url.hostname)) return true;
  safeUrl(address);
  return false;
}
export function configureMcp(
  db: Db,
  store: Secrets | undefined,
  key: string,
  address: string,
  local: boolean,
  secret: string | null,
  kind: "key" | "oauth" = "key"
) {
  const old = one(db, "SELECT url,secret_ref,auth FROM mcp_servers WHERE id=?", key);
  if (!local) plainUrl(address, !!secret);
  const previous = typeof old?.secret_ref === "string" ? old.secret_ref : null;
  let ref = !local && old?.url === address ? previous : null;
  if (secret) {
    if (local || /[\r\n]/.test(secret)) fail("invalid_request");
    const fresh = id("key");
    required(store).put(fresh, secret);
    afterTransaction(db, (ok) => {
      if (!ok) store?.remove(fresh);
    });
    ref = fresh;
  }
  if (previous && previous !== ref) forget(db, store, previous);
  return {
    command: local ? commandLine(address) : null,
    secret_ref: ref,
    auth: secret ? kind : ref ? (old?.auth ?? "key") : null
  };
}
export function forget(db: Db, store: Secrets | undefined, ref: string) {
  afterTransaction(db, (ok) => {
    if (ok) store?.remove(ref);
  });
}

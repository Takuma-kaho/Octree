import { homedir } from "node:os";
import { relative } from "node:path";

export function display(cwd: string, value: string) {
  return value
    .replaceAll(cwd + "/", "")
    .replaceAll(cwd, ".")
    .replaceAll(homedir() + "/", (relative(cwd, homedir()) || ".") + "/");
}

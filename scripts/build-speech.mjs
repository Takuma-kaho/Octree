import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import process from "node:process";

if (process.platform !== "darwin") process.exit(0);
const source = "native/speech/OctreeSpeech.swift";
const output = "out/native/octree-speech";
const stamp = output + ".sha256";
const hash = createHash("sha256").update(readFileSync(source)).update(process.arch).digest("hex");
if (existsSync(output) && existsSync(stamp) && readFileSync(stamp, "utf8") === hash) process.exit(0);
if (spawnSync("xcrun", ["--find", "swiftc"], { stdio: "ignore" }).status !== 0) process.exit(0);
mkdirSync("out/native", { recursive: true });
const result = spawnSync("swiftc", [source, "-o", output], { stdio: "inherit" });
if (result.error?.code === "ENOENT") process.exit(0);
if (result.status !== 0) process.exit(1);
writeFileSync(stamp, hash);

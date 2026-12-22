import { closeSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { crc32 } from "node:zlib";

// FL2 は圧縮なし。添付を一つずつ書き、末尾の索引だけをメモリに残す。
export function writeZip(path: string, entries: Iterable<[string, Buffer]>) {
  const tmp = path + "." + randomUUID() + ".tmp";
  const fd = openSync(tmp, "wx", 0o600);
  let offset = 0;
  function write(data: Buffer) {
    if (offset + data.length > 0xffffffff) throw Error("ZIPの上限です");
    for (let i = 0; i < data.length;) i += writeSync(fd, data, i, data.length - i);
    offset += data.length;
  }
  try {
    try {
      const index: Buffer[] = [];
      for (const [name, data] of entries) {
        const bytes = Buffer.from(name);
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(0x800, 6);
        header.writeUInt16LE(33, 12);
        header.writeUInt32LE(crc32(data), 14);
        header.writeUInt32LE(data.length, 18);
        header.writeUInt32LE(data.length, 22);
        header.writeUInt16LE(bytes.length, 26);
        const central = Buffer.alloc(46 + bytes.length);
        central.writeUInt32LE(0x02014b50);
        central.writeUInt16LE(20, 4);
        header.copy(central, 6, 4);
        central.writeUInt32LE(offset, 42);
        bytes.copy(central, 46);
        index.push(central);
        write(header);
        write(bytes);
        write(data);
      }
      const start = offset;
      index.forEach(write);
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50);
      end.writeUInt16LE(index.length, 8);
      end.writeUInt16LE(index.length, 10);
      end.writeUInt32LE(offset - start, 12);
      end.writeUInt32LE(start, 16);
      write(end);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

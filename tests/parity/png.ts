import { deflateSync, inflateSync } from "node:zlib";

export type MaskRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
};

export type DecodedPng = {
  width: number;
  height: number;
  rgba: Uint8Array;
};

export type DiffResult = {
  width: number;
  height: number;
  comparedPixels: number;
  diffPixels: number;
  diffRatio: number;
  maxChannelDelta: number;
  diffBounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
  diffRgba: Uint8Array;
};

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// CRC32 計算表（PNG チャンクの書き出し用）
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i] ?? 0;
    c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

// 8bit RGB / RGBA 非インターレース PNG を RGBA 配列へ展開する
export function decodePng(buffer: Buffer): DecodedPng {
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error("PNG のヘッダが不正です");
  }
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Buffer[] = [];

  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) {
      throw new Error(`PNG チャンク ${type} の長さが範囲外です`);
    }
    if (type === "IHDR") {
      width = buffer.readUInt32BE(dataStart);
      height = buffer.readUInt32BE(dataStart + 4);
      bitDepth = buffer.readUInt8(dataStart + 8);
      colorType = buffer.readUInt8(dataStart + 9);
      interlace = buffer.readUInt8(dataStart + 12);
    } else if (type === "IDAT") {
      idatChunks.push(buffer.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0) {
    throw new Error("IHDR が見つかりません");
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(
      `未対応の PNG 形式です (bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace})`
    );
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idatChunks));
  if (raw.length < height * (stride + 1)) {
    throw new Error("PNG の展開後サイズが不足しています");
  }

  const recon = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const srcRow = y * (stride + 1);
    const filter = raw[srcRow] ?? 0;
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const filt = raw[srcRow + 1 + x] ?? 0;
      const a = x >= bpp ? (recon[dstRow + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (recon[prevRow + x] ?? 0) : 0;
      const c = x >= bpp && y > 0 ? (recon[prevRow + x - bpp] ?? 0) : 0;

      let val: number;
      switch (filter) {
        case 0:
          val = filt;
          break;
        case 1:
          val = filt + a;
          break;
        case 2:
          val = filt + b;
          break;
        case 3:
          val = filt + ((a + b) >>> 1);
          break;
        case 4:
          val = filt + paeth(a, b, c);
          break;
        default:
          throw new Error(`未対応の PNG フィルタ種別です: ${filter}`);
      }
      recon[dstRow + x] = val & 0xff;
    }
  }

  if (bpp === 4) {
    return { width, height, rgba: recon };
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i] ?? 0;
    rgba[j + 1] = recon[i + 1] ?? 0;
    rgba[j + 2] = recon[i + 2] ?? 0;
    rgba[j + 3] = 255;
  }
  return { width, height, rgba };
}

function makeChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, "ascii");
  data.copy(chunk, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  chunk.writeUInt32BE(crc, 8 + data.length);
  return chunk;
}

// RGBA 配列を PNG へ書き出す
export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8);
  ihdr.writeUInt8(6, 9);
  ihdr.writeUInt8(0, 10);
  ihdr.writeUInt8(0, 11);
  ihdr.writeUInt8(0, 12);

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const dst = y * (stride + 1);
    raw[dst] = 0;
    const srcStart = y * stride;
    raw.set(rgba.subarray(srcStart, srcStart + stride), dst + 1);
  }
  const compressed = deflateSync(raw, { level: 6 });

  return Buffer.concat([
    PNG_SIG,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0))
  ]);
}

function isMasked(x: number, y: number, masks: readonly MaskRect[]): boolean {
  for (const m of masks) {
    if (x >= m.x && x < m.x + m.width && y >= m.y && y < m.y + m.height) {
      return true;
    }
  }
  return false;
}

// 2枚の画像を比較し、差分ピクセル数と差分画像を返す
export function compareRgba(
  proto: DecodedPng,
  app: DecodedPng,
  options: { channelTolerance: number; masks: readonly MaskRect[] }
): DiffResult {
  if (proto.width !== app.width || proto.height !== app.height) {
    throw new Error(
      `画像サイズが一致しません (prototype=${proto.width}x${proto.height}, app=${app.width}x${app.height})`
    );
  }

  const { width, height } = proto;
  const diffRgba = new Uint8Array(width * height * 4);
  let comparedPixels = 0;
  let diffPixels = 0;
  let maxChannelDelta = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r1 = proto.rgba[idx] ?? 0;
      const g1 = proto.rgba[idx + 1] ?? 0;
      const b1 = proto.rgba[idx + 2] ?? 0;
      const a1 = proto.rgba[idx + 3] ?? 255;

      if (isMasked(x, y, options.masks)) {
        // マスク範囲は青灰色で薄く塗り、除外範囲だと分かるようにする
        diffRgba[idx] = Math.round(r1 * 0.5 + 120 * 0.5);
        diffRgba[idx + 1] = Math.round(g1 * 0.5 + 150 * 0.5);
        diffRgba[idx + 2] = Math.round(b1 * 0.5 + 195 * 0.5);
        diffRgba[idx + 3] = 255;
        continue;
      }

      comparedPixels++;
      const r2 = app.rgba[idx] ?? 0;
      const g2 = app.rgba[idx + 1] ?? 0;
      const b2 = app.rgba[idx + 2] ?? 0;
      const a2 = app.rgba[idx + 3] ?? 255;

      const delta = Math.max(Math.abs(r1 - r2), Math.abs(g1 - g2), Math.abs(b1 - b2), Math.abs(a1 - a2));
      if (delta > maxChannelDelta) maxChannelDelta = delta;

      if (delta > options.channelTolerance) {
        diffPixels++;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        diffRgba[idx] = 255;
        diffRgba[idx + 1] = 40;
        diffRgba[idx + 2] = 120;
        diffRgba[idx + 3] = 255;
      } else {
        // 一致部分は薄いグレースケールにして差分を目立たせる
        const lum = Math.round(r1 * 0.3 + g1 * 0.59 + b1 * 0.11);
        const pale = Math.round(255 - (255 - lum) * 0.28);
        diffRgba[idx] = pale;
        diffRgba[idx + 1] = pale;
        diffRgba[idx + 2] = pale;
        diffRgba[idx + 3] = 255;
      }
    }
  }

  return {
    width,
    height,
    comparedPixels,
    diffPixels,
    diffRatio: comparedPixels > 0 ? diffPixels / comparedPixels : 0,
    maxChannelDelta,
    diffBounds: maxX >= 0 ? { minX, minY, maxX, maxY } : null,
    diffRgba
  };
}

// 試作品・アプリ・差分の3枚を横に並べた PNG を組み立てる
export function composeSideBySide(proto: DecodedPng, app: DecodedPng, diffRgba: Uint8Array): Buffer {
  const divider = 2;
  const w = proto.width;
  const h = proto.height;
  const totalW = w * 3 + divider * 2;
  const out = new Uint8Array(totalW * h * 4);

  const panels = [proto.rgba, app.rgba, diffRgba];
  for (let y = 0; y < h; y++) {
    for (let p = 0; p < 3; p++) {
      const panel = panels[p];
      if (!panel) continue;
      const srcOffset = y * w * 4;
      const dstX = p * (w + divider);
      const dstOffset = (y * totalW + dstX) * 4;
      out.set(panel.subarray(srcOffset, srcOffset + w * 4), dstOffset);
      if (p < 2) {
        const divOffset = (y * totalW + dstX + w) * 4;
        for (let dx = 0; dx < divider; dx++) {
          const i = divOffset + dx * 4;
          out[i] = 140;
          out[i + 1] = 140;
          out[i + 2] = 140;
          out[i + 3] = 255;
        }
      }
    }
  }

  return encodePng(totalW, h, out);
}

/**
 * 极简 ZIP 打包（store 模式，无压缩、零依赖，浏览器与 Node 通用）。
 * 只用于「下载工程包」：源码文件都是文本，store 后体积已足够小，
 * 避免为下载再引第三方压缩依赖。
 * 结构：本地文件头 + 数据 → 中央目录 → EOCD（PKZIP APPNOTE 4.3.7 / 4.3.6 / 4.3.16）。
 */

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const VERSION = 20;
/** bit 11：文件名与注释按 UTF-8 存储（中文目录名必需） */
const FLAG_UTF8 = 0x0800;

let crcTable: Uint32Array | null = null;

function table(): Uint32Array {
  if (crcTable) return crcTable;
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  crcTable = t;
  return t;
}

/** CRC-32（与 zlib 同参数），用于 ZIP 头部校验 */
export function crc32(bytes: Uint8Array): number {
  const t = table();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = t[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 本地时区 → MS-DOS 时间 / 日期位段 */
function dosTimeDate(d: Date): { time: number; date: number } {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
  return { time, date };
}

function u16(v: number): number[] {
  return [v & 0xff, (v >>> 8) & 0xff];
}

function u32(v: number): number[] {
  return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
}

/**
 * 把若干文本文件打成 zip。
 * @param files 路径（用 `/` 分隔目录） → 文本内容
 * @param now   修改时间，默认当前时间（传固定值可得到确定性输出，便于测试）
 */
export function createZipBlob(files: Record<string, string>, now = new Date()): Blob {
  const enc = new TextEncoder();
  const { time, date } = dosTimeDate(now);
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  let count = 0;

  for (const rawName of Object.keys(files)) {
    const name = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!name) continue;
    const nameBytes = enc.encode(name);
    const data = enc.encode(files[rawName] ?? '');
    const crc = crc32(data);
    const size = data.length;

    const local = new Uint8Array([
      ...u32(SIG_LOCAL),
      ...u16(VERSION),
      ...u16(FLAG_UTF8),
      ...u16(0), // method = store
      ...u16(time),
      ...u16(date),
      ...u32(crc),
      ...u32(size),
      ...u32(size),
      ...u16(nameBytes.length),
      ...u16(0),
    ]);
    parts.push(local, nameBytes, data);

    const headerOffset = offset;
    offset += local.length + nameBytes.length + size;

    central.push(
      new Uint8Array([
        ...u32(SIG_CENTRAL),
        ...u16(VERSION),
        ...u16(VERSION),
        ...u16(FLAG_UTF8),
        ...u16(0),
        ...u16(time),
        ...u16(date),
        ...u32(crc),
        ...u32(size),
        ...u32(size),
        ...u16(nameBytes.length),
        ...u16(0),
        ...u16(0),
        ...u16(0),
        ...u16(0),
        ...u32(0),
        ...u32(headerOffset),
      ]),
      nameBytes,
    );
    count += 1;
  }

  const centralSize = central.reduce((n, c) => n + c.length, 0);
  parts.push(...central);
  const eocd = new Uint8Array([
    ...u32(SIG_EOCD),
    ...u16(0),
    ...u16(0),
    ...u16(count),
    ...u16(count),
    ...u32(centralSize),
    ...u32(offset),
    ...u16(0),
  ]);
  parts.push(eocd);

  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return new Blob([out], { type: 'application/zip' });
}

/** 安全的下载文件名：路径分隔、空白与非法字符折叠为单个 - ，首尾 - 去掉 */
export function safeFileName(name: string, fallback = 'download'): string {
  const cleaned = name.replace(/[\\/:*?"<>|\s\-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

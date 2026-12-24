import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { createZipBlob, crc32, safeFileName } from './zip.ts';

/** 最小 zip 读取：只解析本模块产出的 store 结构，用于反向校验 */
async function readZip(blob: Blob): Promise<Record<string, string>> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // 从尾部找 EOCD
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, '应存在 EOCD');
  const count = dv.getUint16(eocd + 10, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  const out: Record<string, string> = {};
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    assert.equal(dv.getUint32(p, true), 0x02014b50, `中央目录项 ${i} 签名`);
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const localOffset = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
    assert.equal(method, 0, '应为 store 无压缩');
    assert.ok(flags & 0x0800, '应带 UTF-8 文件名标记');
    assert.equal(dv.getUint32(localOffset, true), 0x04034b50, `${name}: 本地头签名`);
    const dataStart = localOffset + 30 + dv.getUint16(localOffset + 26, true) + dv.getUint16(localOffset + 28, true);
    const data = buf.subarray(dataStart, dataStart + size);
    assert.equal(crc, crc32(data), `${name}: CRC 应一致`);
    out[name] = new TextDecoder().decode(data);
    p += 46 + nameLen;
  }
  return out;
}

test('crc32: 与 node zlib.crc32 一致', () => {
  const enc = new TextEncoder();
  for (const s of ['', 'a', 'hello world', '中文与 emoji 🚀', 'x'.repeat(5000)]) {
    const bytes = enc.encode(s);
    assert.equal(crc32(bytes), Number(zlib.crc32(bytes)), s.slice(0, 12));
  }
});

test('createZipBlob: 目录结构与内容往返一致，含中文文件名', async () => {
  const files = {
    'index.html': '<!doctype html><title>t</title>',
    'src/App.tsx': 'export default function App() { return null; }',
    '说明/README.md': '# 标题\n中文内容',
  };
  const entries = await readZip(createZipBlob(files, new Date(2026, 11, 24, 10, 30, 0)));
  assert.deepEqual(Object.keys(entries), Object.keys(files));
  assert.equal(entries['src/App.tsx'], files['src/App.tsx']);
  assert.equal(entries['说明/README.md'], files['说明/README.md']);
});

test('createZipBlob: 空输入也是合法 zip（仅 EOCD，条目数 0）', async () => {
  const blob = createZipBlob({}, new Date(2026, 11, 24));
  const buf = new Uint8Array(await blob.arrayBuffer());
  assert.equal(buf.length, 22);
  assert.equal(new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(0, true), 0x06054b50);
});

test('safeFileName: 路径分隔 / 空白 / 非法字符折叠为 -，空值回退', () => {
  assert.equal(safeFileName('a/b\\c:d*e?f"g<h>i|j'), 'a-b-c-d-e-f-g-h-i-j');
  assert.equal(safeFileName('极简 待办'), '极简-待办');
  assert.equal(safeFileName('-已整理-'), '已整理');
  assert.equal(safeFileName('   ', 'fallback'), 'fallback');
});

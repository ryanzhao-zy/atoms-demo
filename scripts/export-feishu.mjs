#!/usr/bin/env node
/**
 * 导出飞书可导入的 Word（.docx）：把 Markdown 中相对路径的本地图片（PNG/JPG/SVG）
 * 内嵌进 docx，解决「把 md 直接上传到飞书时图片丢失」的问题。
 *
 *   node scripts/export-feishu.mjs                 # 导出 README.md + docs/*.md → docs/export/*.docx
 *   node scripts/export-feishu.mjs docs/12-体验教程.md  # 只导出指定文件
 *   pnpm docs:feishu
 *
 * 说明：
 *  - 飞书「导入 Word 文档」会保留内嵌图片；直接导入 Markdown 时不会打包相对路径图片。
 *  - SVG 示意图会用本机 Chrome/Edge（playwright-core）渲染为 PNG 后内嵌。
 *  - 仅用 Node 标准库生成 OOXML + ZIP，无额外 npm 依赖。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'docs', 'export');
const EMU_PER_PX = 9525;
const MAX_IMG_W = 6_000_000;
const MAX_IMG_H = 7_200_000;

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  const found = candidates.find((p) => p && fs.existsSync(p));
  if (!found) throw new Error('未找到本机 Chrome / Edge；可设置 CHROME_PATH');
  return found;
}

// ─── XML / ZIP 基础 ──────────────────────────────────────────────────────────

function xmlEscape(input) {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipSync(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((now.getFullYear() - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, 'utf8');
    const crc = crc32(data);
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, name, compressed);
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    central.push(centralHeader, name);
    offset += local.length + name.length + compressed.length;
  }
  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, centralBuf, eocd]);
}

// ─── 图片处理 ───────────────────────────────────────────────────────────────

const svgCache = new Map();
const imageCache = new Map();

function pngSize(buf) {
  if (buf.length >= 24 && buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  return null;
}

function jpegSize(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    const len = buf.readUInt16BE(i + 2);
    i += 2 + len;
  }
  return null;
}

function svgSize(svgText) {
  const width = /\bwidth="([\d.]+)(?:px)?"/.exec(svgText)?.[1];
  const height = /\bheight="([\d.]+)(?:px)?"/.exec(svgText)?.[1];
  if (width && height) return { width: Math.round(Number(width)), height: Math.round(Number(height)) };
  const viewBox = /\bviewBox="[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)"/.exec(svgText);
  if (viewBox) return { width: Math.round(Number(viewBox[1])), height: Math.round(Number(viewBox[2])) };
  return { width: 900, height: 500 };
}

async function loadImage(absPath, browser) {
  if (imageCache.has(absPath)) return imageCache.get(absPath);
  const ext = path.extname(absPath).toLowerCase();
  let result = null;
  if (ext === '.svg') {
    const svgText = fs.readFileSync(absPath, 'utf8');
    const { width, height } = svgSize(svgText);
    if (!svgCache.has(absPath)) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
      try {
        await page.goto(pathToFileURL(absPath).href, { waitUntil: 'load' });
        const png = await page.screenshot({ type: 'png', omitBackground: false });
        svgCache.set(absPath, png);
      } finally {
        await page.close();
      }
    }
    result = { buf: svgCache.get(absPath), ext: 'png', width, height };
  } else if (ext === '.png') {
    const buf = fs.readFileSync(absPath);
    const size = pngSize(buf) ?? { width: 900, height: 500 };
    result = { buf, ext: 'png', width: size.width, height: size.height };
  } else if (ext === '.jpg' || ext === '.jpeg') {
    const buf = fs.readFileSync(absPath);
    const size = jpegSize(buf) ?? { width: 900, height: 500 };
    result = { buf, ext: ext === '.jpeg' ? 'jpeg' : 'jpg', width: size.width, height: size.height };
  }
  if (result) imageCache.set(absPath, result);
  return result;
}

// ─── WordprocessingML 构建 ───────────────────────────────────────────────────

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function runXml(text, { bold = false, italic = false, code = false, size = null, color = null } = {}) {
  if (!text) return '';
  const props = [];
  if (bold) props.push('<w:b/>');
  if (italic) props.push('<w:i/>');
  if (code)
    props.push(
      '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="Consolas"/>',
      '<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>',
    );
  if (size) props.push(`<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`);
  if (color) props.push(`<w:color w:val="${color}"/>`);
  const rPr = props.length ? `<w:rPr>${props.join('')}</w:rPr>` : '';
  const pieces = String(text).split('\n');
  const content = pieces
    .map((line, i) => `${i > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${xmlEscape(line)}</w:t>`)
    .join('');
  return `<w:r>${rPr}${content}</w:r>`;
}

function paragraphXml(
  runsXml,
  {
    style = null,
    align = null,
    spacingBefore = null,
    spacingAfter = null,
    indentLeft = null,
    keepNext = false,
    borderBottom = false,
  } = {},
) {
  const props = [];
  if (style) props.push(`<w:pStyle w:val="${style}"/>`);
  if (align) props.push(`<w:jc w:val="${align}"/>`);
  if (keepNext) props.push('<w:keepNext/>');
  if (indentLeft !== null) props.push(`<w:ind w:left="${indentLeft}"/>`);
  if (spacingBefore !== null || spacingAfter !== null) {
    const attrs = [];
    if (spacingBefore !== null) attrs.push(`w:before="${spacingBefore}"`);
    if (spacingAfter !== null) attrs.push(`w:after="${spacingAfter}"`);
    props.push(`<w:spacing ${attrs.join(' ')}/>`);
  }
  if (borderBottom) props.push('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D1D5DB"/></w:pBdr>');
  const pPr = props.length ? `<w:pPr>${props.join('')}</w:pPr>` : '';
  return `<w:p>${pPr}${runsXml}</w:p>`;
}

function drawingRunXml(imageMeta, rid, { maxWidth, maxHeight, id, alt }) {
  const scale = Math.min(1, maxWidth / (imageMeta.width * EMU_PER_PX), maxHeight / (imageMeta.height * EMU_PER_PX));
  const cx = Math.max(1, Math.round(imageMeta.width * EMU_PER_PX * scale));
  const cy = Math.max(1, Math.round(imageMeta.height * EMU_PER_PX * scale));
  return (
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${id}" name="Picture ${id}" descr="${xmlEscape(alt || '')}"/><wp:cNvGraphicFramePr/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="${id}" name="image ${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
    `</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  );
}

const INLINE_RE =
  /(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*|!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|<https?:\/\/[^>]+>)/g;

class DocBuilder {
  constructor(mdPath, browser) {
    this.mdDir = path.dirname(mdPath);
    this.browser = browser;
    this.media = [];
    this.imageRels = [];
    this.imageByPath = new Map();
    this.drawingId = 1;
  }

  async registerImage(relPath) {
    const clean = decodeURIComponent(relPath.trim().replace(/^<|>$/g, ''));
    const abs = path.resolve(this.mdDir, clean);
    if (this.imageByPath.has(abs)) return this.imageByPath.get(abs);
    if (!fs.existsSync(abs)) return null;
    const meta = await loadImage(abs, this.browser);
    if (!meta) return null;
    const index = this.media.length + 1;
    const filename = `image${index}.${meta.ext}`;
    const rid = `rIdImg${index}`;
    this.media.push({ filename, buf: meta.buf });
    this.imageRels.push({ rid, filename });
    const info = { ...meta, rid };
    this.imageByPath.set(abs, info);
    return info;
  }

  async inlineXml(text, opts = {}) {
    const { maxWidth = MAX_IMG_W, maxHeight = MAX_IMG_H, size = null, color = null, bold = false } = opts;
    const normalized = String(text).replace(/<br\s*\/?>/gi, '\n');
    let out = '';
    let last = 0;
    for (const match of normalized.matchAll(INLINE_RE)) {
      const index = match.index ?? 0;
      if (index > last) out += runXml(normalized.slice(last, index), { bold, size, color });
      const token = match[0];
      if (token.startsWith('![')) {
        const m = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(token);
        const alt = m?.[1] ?? '';
        const ref = m?.[2] ?? '';
        const image = await this.registerImage(ref);
        if (image) {
          const id = this.drawingId++;
          out += drawingRunXml(image, image.rid, { maxWidth, maxHeight, id, alt });
        } else {
          out += runXml(`[图片未找到: ${alt || ref}]`, { italic: true, size, color });
        }
      } else if (token.startsWith('**')) {
        out += runXml(token.slice(2, -2), { bold: true, size, color });
      } else if (token.startsWith('`')) {
        out += runXml(token.slice(1, -1), { code: true, size, color });
      } else if (token.startsWith('*')) {
        out += runXml(token.slice(1, -1), { italic: true, size, color });
      } else if (token.startsWith('[')) {
        const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
        if (m) {
          const label = m[1];
          const url = m[2];
          const localImage = /\.(?:png|jpe?g|svg)(?:[?#].*)?$/i.test(url) && !/^https?:\/\//i.test(url);
          const image = localImage ? await this.registerImage(url.split(/[?#]/)[0]) : null;
          if (image) {
            const id = this.drawingId++;
            out += drawingRunXml(image, image.rid, { maxWidth, maxHeight, id, alt: label });
          } else {
            out += runXml(label === url ? url : `${label}（${url}）`, { size, color, bold });
          }
        } else {
          out += runXml(token, { size, color, bold });
        }
      } else if (token.startsWith('<')) {
        const url = token.slice(1, -1);
        out += runXml(url, { size, color, bold });
      } else {
        out += runXml(token, { size, color, bold });
      }
      last = index + token.length;
    }
    if (last < normalized.length) out += runXml(normalized.slice(last), { bold, size, color });
    return out;
  }
}

function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (s[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += s[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;

async function tableXml(builder, header, rows) {
  const cols = Math.max(header.length, ...rows.map((r) => r.length), 1);
  const totalWidth = 9638;
  const colWidth = Math.floor(totalWidth / cols);
  const cellMaxW = Math.max(600_000, colWidth * 635 - 160_000);
  const grid = `<w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${colWidth}"/>`).join('')}</w:tblGrid>`;
  const borders =
    '<w:tblBorders>' +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>`)
      .join('') +
    '</w:tblBorders>';
  const cellXml = async (cell, isHeader) => {
    const inline = await builder.inlineXml(cell, {
      maxWidth: Math.min(cellMaxW, MAX_IMG_W),
      maxHeight: 3_000_000,
      size: isHeader ? 18 : 17,
      bold: isHeader,
    });
    const shd = isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>' : '';
    return (
      `<w:tc><w:tcPr><w:tcW w:w="${colWidth}" w:type="dxa"/>${shd}<w:vAlign w:val="center"/></w:tcPr>` +
      `<w:p><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr>${inline}</w:p></w:tc>`
    );
  };
  const headerRow = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${(
    await Promise.all(Array.from({ length: cols }, (_, i) => cellXml(header[i] ?? '', true)))
  ).join('')}</w:tr>`;
  const bodyRows = [];
  for (const row of rows) {
    const cells = await Promise.all(Array.from({ length: cols }, (_, i) => cellXml(row[i] ?? '', false)));
    bodyRows.push(`<w:tr>${cells.join('')}</w:tr>`);
  }
  return `<w:tbl><w:tblPr><w:tblW w:w="${totalWidth}" w:type="dxa"/>${borders}<w:tblLayout w:type="fixed"/></w:tblPr>${grid}${headerRow}${bodyRows.join('')}</w:tbl>${paragraphXml('', { spacingAfter: 80 })}`;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W_NS}">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="320" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="240" w:after="200"/><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/><w:szCs w:val="44"/><w:color w:val="111827"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="320" w:after="140"/><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/><w:color w:val="111827"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="260" w:after="120"/><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="27"/><w:szCs w:val="27"/><w:color w:val="1F2937"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="220" w:after="100"/><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="23"/><w:szCs w:val="23"/><w:color w:val="374151"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="180" w:after="80"/><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="21"/><w:szCs w:val="21"/><w:color w:val="4B5563"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="360"/><w:pBdr><w:left w:val="single" w:sz="12" w:space="10" w:color="D1D5DB"/></w:pBdr><w:spacing w:after="100"/></w:pPr><w:rPr><w:i/><w:color w:val="4B5563"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:spacing w:before="40" w:after="40" w:line="260" w:lineRule="auto"/><w:ind w:left="120" w:right="120"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="Consolas"/><w:sz w:val="18"/><w:szCs w:val="18"/><w:color w:val="111827"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="70"/><w:ind w:left="360" w:hanging="200"/></w:pPr></w:style>
</w:styles>`;

async function convertMarkdown(mdPath, browser) {
  const md = fs.readFileSync(mdPath, 'utf8').replace(/\r\n?/g, '\n');
  const lines = md.split('\n');
  const builder = new DocBuilder(mdPath, browser);
  const body = [];
  let i = 0;
  let para = [];
  let listCounter = 0;

  const flushParagraph = async () => {
    if (para.length === 0) return;
    const text = para.join(' ').trim();
    para = [];
    if (!text) return;
    const runs = await builder.inlineXml(text);
    body.push(paragraphXml(runs));
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      await flushParagraph();
      i += 1;
      const codeLines = [];
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i].replace(/\t/g, '  '));
        i += 1;
      }
      i += 1;
      for (const codeLine of codeLines.length ? codeLines : ['']) {
        body.push(paragraphXml(runXml(codeLine || ' ', { size: 18 }), { style: 'CodeBlock' }));
      }
      continue;
    }

    if (!trimmed) {
      await flushParagraph();
      listCounter = 0;
      i += 1;
      continue;
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (heading) {
      await flushParagraph();
      const level = heading[1].length;
      const style = level === 1 ? 'Title' : level === 2 ? 'Heading1' : level === 3 ? 'Heading2' : 'Heading3';
      const runs = await builder.inlineXml(heading[2].trim());
      body.push(paragraphXml(runs, { style }));
      i += 1;
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      await flushParagraph();
      body.push(paragraphXml('', { borderBottom: true, spacingAfter: 160 }));
      i += 1;
      continue;
    }

    const imageOnly = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imageOnly) {
      await flushParagraph();
      const image = await builder.registerImage(imageOnly[2]);
      if (image) {
        const id = builder.drawingId++;
        const runs = drawingRunXml(image, image.rid, {
          maxWidth: MAX_IMG_W,
          maxHeight: MAX_IMG_H,
          id,
          alt: imageOnly[1],
        });
        body.push(paragraphXml(runs, { align: 'center', spacingBefore: 80, spacingAfter: 80 }));
      } else {
        body.push(
          paragraphXml(runXml(`[图片未找到: ${imageOnly[1] || imageOnly[2]}]`, { italic: true }), { align: 'center' }),
        );
      }
      i += 1;
      continue;
    }

    if (trimmed.startsWith('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      await flushParagraph();
      const header = splitTableRow(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      body.push(await tableXml(builder, header, rows));
      continue;
    }

    if (trimmed.startsWith('>')) {
      await flushParagraph();
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const runs = await builder.inlineXml(quoteLines.join(' '));
      body.push(paragraphXml(runs, { style: 'Quote' }));
      continue;
    }

    const listMatch = /^(\s*)([-*+]|\d+\.)\s+(.+)$/.exec(line);
    if (listMatch) {
      await flushParagraph();
      const indent = listMatch[1].length;
      const marker = listMatch[2];
      if (/^\d+\.$/.test(marker)) listCounter += 1;
      else listCounter = 0;
      const prefix = /^\d+\.$/.test(marker) ? `${listCounter}. ` : '• ';
      const runs = await builder.inlineXml(prefix + listMatch[3].trim());
      body.push(paragraphXml(runs, { style: 'ListParagraph', indentLeft: 360 + Math.min(indent, 4) * 20 }));
      i += 1;
      continue;
    }

    if (trimmed.startsWith('<!--') && trimmed.endsWith('-->')) {
      i += 1;
      continue;
    }

    para.push(line);
    i += 1;
  }
  await flushParagraph();

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<w:body>${body.join('')}` +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>` +
    `<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/>` +
    `</w:sectPr></w:body></w:document>`;

  const imageRelsXml = builder.imageRels
    .map(
      (rel) =>
        `<Relationship Id="${rel.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${rel.filename}"/>`,
    )
    .join('');
  const relsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `${imageRelsXml}</Relationships>`;

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Default Extension="png" ContentType="image/png"/>` +
    `<Default Extension="jpg" ContentType="image/jpeg"/>` +
    `<Default Extension="jpeg" ContentType="image/jpeg"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `</Types>`;

  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const files = [
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/styles.xml', data: STYLES_XML },
    { name: 'word/_rels/document.xml.rels', data: relsXml },
    ...builder.media.map((m) => ({ name: `word/media/${m.filename}`, data: m.buf })),
  ];
  return { zip: zipSync(files), images: builder.media.length };
}

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  let targets = args;
  if (targets.length === 0) {
    targets = ['README.md'];
    for (const name of fs.readdirSync(path.join(ROOT, 'docs')).sort()) {
      if (/^\d{2}-.*\.md$/.test(name) || name === 'README.md') targets.push(path.join('docs', name));
    }
  }
  targets = targets.map((t) => path.resolve(ROOT, t)).filter((p) => fs.existsSync(p));
  if (targets.length === 0) {
    console.error('没有可导出的 Markdown 文件');
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({ executablePath: findBrowserExecutable(), headless: true });
  try {
    const usedNames = new Map();
    for (const mdPath of targets) {
      const rel = path.relative(ROOT, mdPath).replace(/\\/g, '/');
      const base = path.basename(mdPath, path.extname(mdPath));
      let outName = base === 'README' && rel !== 'README.md' ? 'docs-README' : base;
      if (usedNames.has(outName)) outName = `${outName}-${usedNames.get(outName) + 1}`;
      usedNames.set(outName, (usedNames.get(outName) ?? 0) + 1);
      const outPath = path.join(OUT_DIR, `${outName}.docx`);
      const { zip, images } = await convertMarkdown(mdPath, browser);
      fs.writeFileSync(outPath, zip);
      console.log(
        `✓ ${rel} → ${path.relative(ROOT, outPath)} (${images} 张图片内嵌, ${(zip.length / 1024).toFixed(1)} KB)`,
      );
    }
  } finally {
    await browser.close();
  }
  console.log(`\n完成：输出目录 ${path.relative(ROOT, OUT_DIR)}/；飞书里用「导入 Word 文档」上传 .docx 即可保留图片。`);
}

main().catch((err) => {
  console.error('导出失败：', err?.stack || err);
  process.exit(1);
});

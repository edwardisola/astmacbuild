// Photos and documents pasted or dropped into the canvas assistant: what each one is and how it reaches the model.
// Text and Office documents are turned into text, which any agent can read. Images and PDFs go to the model as they are,
// for the agents whose one-shot mode takes them (`headless.media` in agents.js). Nothing here runs or opens a file.
const path = require('path'), zlib = require('zlib');

const MAX_FILES = 10, MAX_BYTES = 30 << 20, MAX_IMAGE = 3750000, MAX_PDF = 20 << 20, MAX_MEDIA = 24 << 20;
const MAX_TEXT = 100000, MAX_ALL_TEXT = 250000, MAX_XML = 20 << 20;

// pictures are recognised by their first bytes, not their name
function imageType(b) {
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}
// the wanted entries of a zip (which is what .docx, .xlsx, .pptx and .odt files are), found through its central directory
function unzip(b, want) {
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (b.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('damaged file');
  const out = new Map(); let p = b.readUInt32LE(end + 16), total = 0;
  for (let n = b.readUInt16LE(end + 10); n > 0 && p + 46 <= b.length && b.readUInt32LE(p) === 0x02014b50; n--) {
    const method = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), nameLen = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nameLen); p += 46 + nameLen + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
    if (!want.test(name)) continue;
    const start = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), raw = b.subarray(start, start + size);
    const data = method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_XML }) : method === 0 ? raw : null;
    if (!data) continue;
    if ((total += data.length) > 2 * MAX_XML) throw new Error('too large when unpacked');
    out.set(name, data.toString('utf8'));
  }
  return out;
}
const ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const unescapeXml = (t) => t.replace(/&(lt|gt|quot|apos|amp|#x[0-9a-f]+|#\d+);/gi, (m, k) => {
  if (k[0] !== '#') return ENTITIES[k.toLowerCase()];
  const n = k[1] === 'x' || k[1] === 'X' ? parseInt(k.slice(2), 16) : +k.slice(1); return n <= 0x10ffff ? String.fromCodePoint(n) : m;
});
const plain = (xml) => unescapeXml(xml.replace(/<[^>]*>/g, '')).replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
const number = (name) => +(/(\d+)\.xml$/.exec(name) || [0, 0])[1];
const inOrder = (map, re) => [...map.keys()].filter((k) => re.test(k)).sort((a, b) => number(a) - number(b)).map((k) => map.get(k));

const OFFICE = {
  docx: (b) => {
    const x = unzip(b, /^word\/document\.xml$/).get('word/document.xml'); if (x == null) throw new Error('damaged file');
    return plain(x.replace(/<w:instrText[\s\S]*?<\/w:instrText>/g, '').replace(/<w:tab\s*\/>/g, '\t').replace(/<w:br\b[^>]*\/>|<\/w:p>/g, '\n').replace(/<\/w:tc>/g, '\t'));
  },
  pptx: (b) => inOrder(unzip(b, /^ppt\/slides\/slide\d+\.xml$/), /slide\d+\.xml$/).map((x, i) => `Slide ${i + 1}:\n` + plain(x.replace(/<\/a:p>/g, '\n'))).join('\n\n'),
  xlsx: (b) => {
    const z = unzip(b, /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/), texts = (x) => [...x.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join('');
    const shared = [...(z.get('xl/sharedStrings.xml') || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
    return inOrder(z, /worksheets\/sheet\d+\.xml$/).map((x, i) => `Sheet ${i + 1}:\n` + [...x.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].slice(0, 3000).map((row) => {
      const cells = [];
      for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const col = /\br="([A-Z]+)\d+"/.exec(c[1]), type = (/\bt="(\w+)"/.exec(c[1]) || [])[1], v = (/<v>([\s\S]*?)<\/v>/.exec(c[2] || '') || [])[1];
        const at = col ? [...col[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : cells.length;
        if (at < 200) cells[at] = unescapeXml(type === 's' ? shared[+v] || '' : type === 'inlineStr' ? texts(c[2] || '') : v || '');
      }
      return Array.from(cells, (v) => v || '').join('\t');
    }).join('\n')).join('\n\n');
  },
};
for (const ext of ['odt', 'ods', 'odp']) OFFICE[ext] = (b) => {
  const x = unzip(b, /^content\.xml$/).get('content.xml'); if (x == null) throw new Error('damaged file');
  return plain(x.replace(/<text:tab\s*\/>|<\/table:table-cell>/g, '\t').replace(/<text:s\s*\/>/g, ' ').replace(/<\/text:(p|h)>|<\/table:table-row>/g, '\n'));
};
// the text of a plain file, or null if it isn't one
function decodeText(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return b.toString('utf16le', 2);
  return b.subarray(0, 8192).includes(0) ? null : b.toString('utf8').replace(/^\uFEFF/, '');
}

// files: [{ name, mime, data (base64) }] -> { media: [{kind,name,mime,data}], docs: [{name,text}], all, names, rejected }
function prepare(files) {
  const out = { media: [], docs: [], all: [], names: [], rejected: [] }, list = Array.isArray(files) ? files : [];
  let textUsed = 0, mediaUsed = 0;
  if (list.length > MAX_FILES) out.rejected.push(`${list.length - MAX_FILES} more (only ${MAX_FILES} files at once)`);
  for (const f of list.slice(0, MAX_FILES)) {
    let name = path.basename(String((f && f.name) || 'file')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(-100) || 'file';
    for (let i = 2; out.names.includes(name); i++) name = name.replace(/( \d+)?(\.[^.]*)?$/, (m, n, ext) => ' ' + i + (ext || ''));
    const no = (why) => out.rejected.push(`${name} (${why})`);
    try {
      const data = String((f && f.data) || ''), b = Buffer.from(data, 'base64');
      if (!b.length) { no('empty'); continue; }
      if (b.length > MAX_BYTES) { no('over 30 MB'); continue; }
      const image = imageType(b), pdf = !image && b.toString('latin1', 0, 5) === '%PDF-', ext = path.extname(name).slice(1).toLowerCase();
      if (image || pdf) {
        if (b.length > (image ? MAX_IMAGE : MAX_PDF)) { no('too large'); continue; }
        if (mediaUsed + b.length > MAX_MEDIA) { no('too much at once'); continue; }
        mediaUsed += b.length; out.media.push({ kind: image ? 'image' : 'pdf', name, mime: image || 'application/pdf', data });
      } else {
        let text = Object.hasOwn(OFFICE, ext) ? OFFICE[ext](b) : decodeText(b);
        if (text == null) { no('this type of file can’t be read'); continue; }
        const room = Math.max(0, Math.min(MAX_TEXT, MAX_ALL_TEXT - textUsed));
        if (text.length > room) text = text.slice(0, room) + '\n[cut short: the file is longer than this]';
        textUsed += text.length; out.docs.push({ name, text });
      }
      out.names.push(name); out.all.push({ name, data, mime: image || String((f && f.mime) || '') });
    } catch (e) { no(e.message === 'damaged file' || e.message === 'too large when unpacked' ? e.message : 'couldn’t be read'); }
  }
  return out;
}
module.exports = { prepare, imageType };

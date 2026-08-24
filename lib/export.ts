function triggerDownload(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}

function plainText(s: string): string {
  return (s || '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`{1,3}/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\r/g, '');
}

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\n/)) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let cur = '';
    for (const w of words) {
      const trial = cur ? cur + ' ' + w : w;
      if (ctx.measureText(trial).width > maxWidth && cur) {
        lines.push(cur);
        cur = w;
      } else {
        cur = trial;
      }
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

function u32(n: number): string {
  return String.fromCharCode((n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255);
}

function u16(n: number): string {
  return String.fromCharCode((n >> 8) & 255, n & 255);
}

/** Build PDF with embedded PNG page images — supports Vietnamese / Unicode clearly */
function pdfFromPngPages(pngBytesList: Uint8Array[], pageW: number, pageH: number): Blob {
  const objects: string[] = [];
  // We'll build binary carefully with mixed string/binary - use array of Uint8Array parts
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [0];
  let pos = 0;

  const pushStr = (s: string) => {
    const b = enc.encode(s);
    parts.push(b);
    pos += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    parts.push(b);
    pos += b.length;
  };
  const markObj = () => {
    offsets.push(pos);
  };

  pushStr('%PDF-1.4\n');

  // Catalog 1, Pages 2
  markObj();
  pushStr('1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n');

  const pageIds: number[] = [];
  let nextId = 3;
  // Each page: Page obj, XObject img, content stream
  // Pre-assign ids
  const pageMeta: { pageId: number; imgId: number; contentId: number; png: Uint8Array }[] = [];
  for (const png of pngBytesList) {
    const pageId = nextId++;
    const imgId = nextId++;
    const contentId = nextId++;
    pageIds.push(pageId);
    pageMeta.push({ pageId, imgId, contentId, png });
  }

  markObj(); // obj 2 Pages
  const kids = pageIds.map((id) => id + ' 0 R').join(' ');
  pushStr(`2 0 obj<< /Type /Pages /Kids [${kids}] /Count ${pageIds.length} >>endobj\n`);

  for (const pm of pageMeta) {
    // Page
    markObj();
    pushStr(
      `${pm.pageId} 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Contents ${pm.contentId} 0 R /Resources << /XObject << /Im${pm.imgId} ${pm.imgId} 0 R >> >> >>endobj\n`
    );
    // Image XObject
    markObj();
    const imgHeader =
      `${pm.imgId} 0 obj<< /Type /XObject /Subtype /Image /Width ${pageW} /Height ${pageH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${pageW} >> /Length ${pm.png.length} >>stream\n`;
    // Actually PNG is not raw Flate RGB - simpler embed PNG with /Filter /FlateDecode is WRONG.
    // Use DCTDecode for JPEG instead - change pipeline to JPEG.
  }

  // Restart with JPEG approach - rewrite function below outside
  return new Blob(); // placeholder replaced
}

async function canvasPagesToJpeg(
  title: string,
  body: string
): Promise<{ blobs: Blob[]; width: number; height: number }> {
  const width = 794; // ~A4 96dpi
  const height = 1123;
  const margin = 48;
  const maxWidth = width - margin * 2;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const titleText = plainText(title || 'AI Helper');
  const bodyText = plainText(body || '');

  ctx.font = 'bold 22px system-ui, Segoe UI, Roboto, Arial, sans-serif';
  const titleLines = wrapCanvasLines(ctx, titleText, maxWidth);
  ctx.font = '16px system-ui, Segoe UI, Roboto, Arial, sans-serif';
  const bodyLines = wrapCanvasLines(ctx, bodyText, maxWidth);

  const lineHTitle = 30;
  const lineHBody = 24;
  const lines: { text: string; title: boolean }[] = [
    ...titleLines.map((t) => ({ text: t, title: true })),
    { text: '', title: false },
    ...bodyLines.map((t) => ({ text: t, title: false }))
  ];

  const usableH = height - margin * 2;
  const pages: { text: string; title: boolean }[][] = [];
  let cur: { text: string; title: boolean }[] = [];
  let yUsed = 0;
  for (const line of lines) {
    const h = line.title ? lineHTitle : lineHBody;
    if (yUsed + h > usableH && cur.length) {
      pages.push(cur);
      cur = [];
      yUsed = 0;
    }
    cur.push(line);
    yUsed += h;
  }
  if (cur.length) pages.push(cur);
  if (!pages.length) pages.push([{ text: titleText, title: true }]);

  const blobs: Blob[] = [];
  for (const pageLines of pages) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    let y = margin + 20;
    for (const line of pageLines) {
      if (line.title) {
        ctx.font = 'bold 22px system-ui, Segoe UI, Roboto, Arial, sans-serif';
        ctx.fillStyle = '#1e1b4b';
        ctx.fillText(line.text, margin, y);
        y += lineHTitle;
      } else {
        ctx.font = '16px system-ui, Segoe UI, Roboto, Arial, sans-serif';
        ctx.fillStyle = '#18181b';
        ctx.fillText(line.text, margin, y);
        y += lineHBody;
      }
    }
    const blob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((b) => resolve(b || new Blob()), 'image/jpeg', 0.92)
    );
    blobs.push(blob);
  }
  return { blobs, width, height };
}

async function jpegToPdf(jpegs: Uint8Array[], width: number, height: number): Promise<Blob> {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let pos = 0;
  const offsets: number[] = [0];

  const add = (data: string | Uint8Array) => {
    const b = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(b);
    pos += b.length;
  };
  const obj = (data: string | Uint8Array) => {
    offsets.push(pos);
    add(data);
  };

  add('%PDF-1.4\n');
  obj('1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n');

  const pageCount = jpegs.length;
  let id = 3;
  const pageIds: number[] = [];
  const meta: { pageId: number; imgId: number; contentId: number }[] = [];
  for (let i = 0; i < pageCount; i++) {
    const pageId = id++;
    const imgId = id++;
    const contentId = id++;
    pageIds.push(pageId);
    meta.push({ pageId, imgId, contentId });
  }

  const kids = pageIds.map((x) => `${x} 0 R`).join(' ');
  obj(`2 0 obj<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>endobj\n`);

  for (let i = 0; i < pageCount; i++) {
    const { pageId, imgId, contentId } = meta[i];
    const jpeg = jpegs[i];
    obj(
      `${pageId} 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents ${contentId} 0 R /Resources << /XObject << /Im${i} ${imgId} 0 R >> >> >>endobj\n`
    );
    // Image
    offsets.push(pos);
    add(
      `${imgId} 0 obj<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>stream\n`
    );
    add(jpeg);
    add('\nendstream endobj\n');
    // Content draws image full page
    const stream = `q ${width} 0 0 ${height} 0 0 cm /Im${i} Do Q`;
    obj(`${contentId} 0 obj<< /Length ${stream.length} >>stream\n${stream}\nendstream endobj\n`);
  }

  const xrefPos = pos;
  add(`xref\n0 ${offsets.length}\n`);
  add('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i++) {
    add(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  add(`trailer<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);

  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return new Blob([out], { type: 'application/pdf' });
}

/**
 * Unicode-clear PDF (Vietnamese etc.) via canvas → JPEG → PDF pages
 */
export async function downloadPdf(filename: string, title: string, body: string) {
  const { blobs, width, height } = await canvasPagesToJpeg(title, body);
  const jpegs: Uint8Array[] = [];
  for (const b of blobs) {
    jpegs.push(new Uint8Array(await b.arrayBuffer()));
  }
  const pdf = await jpegToPdf(jpegs, width, height);
  const name = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  triggerDownload(name, pdf);
}

function xmlEsc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Build a PPTX that opens in PowerPoint / WPS / LibreOffice */
export async function downloadPptx(filename: string, title: string, body: string) {
  const cleanTitle = (title || 'AI Helper').replace(/[#*_`]/g, '').trim().slice(0, 120);
  const cleanBody = (body || '')
    .replace(/^##\s+/gm, '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .trim()
    .slice(0, 4500);

  // Split into title + body paragraphs for the slide text frame
  const lines = [cleanTitle, '', ...cleanBody.split(/\n/)].slice(0, 40);
  const paras = lines
    .map((line, idx) => {
      const t = xmlEsc(line.length ? line : ' ');
      const sz = idx === 0 ? 2800 : 1600; // title larger
      const bold = idx === 0 ? ' b="1"' : '';
      return `<a:p><a:pPr marL="0"/><a:r><a:rPr lang="en-US" sz="${sz}"${bold}/><a:t>${t}</a:t></a:r></a:p>`;
    })
    .join('');

  const files: Record<string, Uint8Array | string> = {};
  const enc = new TextEncoder();

  files['[Content_Types].xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
</Types>`;

  files['_rels/.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`;

  files['ppt/presentation.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" saveSubsetFonts="1">
  <p:sldMasterIdLst>
    <p:sldMasterId id="2147483648" r:id="rId1"/>
  </p:sldMasterIdLst>
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId2"/>
  </p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`;

  files['ppt/_rels/presentation.xml.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
</Relationships>`;

  files['ppt/slides/slide1.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg>
      <p:bgPr>
        <a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>
        <a:effectLst/>
      </p:bgPr>
    </p:bg>
    <p:spTree>
      <p:nvGrpSpPr>
        <p:cNvPr id="1" name=""/>
        <p:cNvGrpSpPr/>
        <p:nvPr/>
      </p:nvGrpSpPr>
      <p:grpSpPr>
        <a:xfrm>
          <a:off x="0" y="0"/>
          <a:ext cx="0" cy="0"/>
          <a:chOff x="0" y="0"/>
          <a:chExt cx="0" cy="0"/>
        </a:xfrm>
      </p:grpSpPr>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="2" name="Text"/>
          <p:cNvSpPr txBox="1"/>
          <p:nvPr/>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm>
            <a:off x="457200" y="365760"/>
            <a:ext cx="11277600" cy="6126480"/>
          </a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
          <a:noFill/>
        </p:spPr>
        <p:txBody>
          <a:bodyPr wrap="square" lIns="91440" tIns="91440" rIns="91440" bIns="91440" rtlCol="0" anchor="t"/>
          <a:lstStyle/>
          ${paras}
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;

  files['ppt/slides/_rels/slide1.xml.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`;

  files['ppt/slideLayouts/slideLayout1.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">
  <p:cSld name="Blank">
    <p:spTree>
      <p:nvGrpSpPr>
        <p:cNvPr id="1" name=""/>
        <p:cNvGrpSpPr/>
        <p:nvPr/>
      </p:nvGrpSpPr>
      <p:grpSpPr>
        <a:xfrm>
          <a:off x="0" y="0"/>
          <a:ext cx="0" cy="0"/>
          <a:chOff x="0" y="0"/>
          <a:chExt cx="0" cy="0"/>
        </a:xfrm>
      </p:grpSpPr>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>`;

  files['ppt/slideLayouts/_rels/slideLayout1.xml.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;

  files['ppt/slideMasters/slideMaster1.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg>
      <p:bgRef idx="1001">
        <a:schemeClr val="bg1"/>
      </p:bgRef>
    </p:bg>
    <p:spTree>
      <p:nvGrpSpPr>
        <p:cNvPr id="1" name=""/>
        <p:cNvGrpSpPr/>
        <p:nvPr/>
      </p:nvGrpSpPr>
      <p:grpSpPr>
        <a:xfrm>
          <a:off x="0" y="0"/>
          <a:ext cx="0" cy="0"/>
          <a:chOff x="0" y="0"/>
          <a:chExt cx="0" cy="0"/>
        </a:xfrm>
      </p:grpSpPr>
    </p:spTree>
  </p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst>
    <p:sldLayoutId id="2147483649" r:id="rId1"/>
  </p:sldLayoutIdLst>
</p:sldMaster>`;

  files['ppt/slideMasters/_rels/slideMaster1.xml.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`;

  files['ppt/theme/theme1.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="AI Helper">
  <a:themeElements>
    <a:clrScheme name="Office">
      <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>
      <a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="44546A"/></a:dk2>
      <a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>
      <a:accent1><a:srgbClr val="6366F1"/></a:accent1>
      <a:accent2><a:srgbClr val="ED7D31"/></a:accent2>
      <a:accent3><a:srgbClr val="A5A5A5"/></a:accent3>
      <a:accent4><a:srgbClr val="FFC000"/></a:accent4>
      <a:accent5><a:srgbClr val="5B9BD5"/></a:accent5>
      <a:accent6><a:srgbClr val="70AD47"/></a:accent6>
      <a:hlink><a:srgbClr val="0563C1"/></a:hlink>
      <a:folHlink><a:srgbClr val="954F72"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Office">
      <a:majorFont>
        <a:latin typeface="Calibri Light" panose="020F0302020204030204"/>
        <a:ea typeface=""/>
        <a:cs typeface=""/>
      </a:majorFont>
      <a:minorFont>
        <a:latin typeface="Calibri" panose="020F0502020204030204"/>
        <a:ea typeface=""/>
        <a:cs typeface=""/>
      </a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Office">
      <a:fillStyleLst>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
      </a:fillStyleLst>
      <a:lnStyleLst>
        <a:ln w="12700" cap="flat" cmpd="sng" algn="ctr">
          <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
          <a:prstDash val="solid"/>
        </a:ln>
        <a:ln w="12700" cap="flat" cmpd="sng" algn="ctr">
          <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
          <a:prstDash val="solid"/>
        </a:ln>
        <a:ln w="12700" cap="flat" cmpd="sng" algn="ctr">
          <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
          <a:prstDash val="solid"/>
        </a:ln>
      </a:lnStyleLst>
      <a:effectStyleLst>
        <a:effectStyle><a:effectLst/></a:effectStyle>
        <a:effectStyle><a:effectLst/></a:effectStyle>
        <a:effectStyle><a:effectLst/></a:effectStyle>
      </a:effectStyleLst>
      <a:bgFillStyleLst>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
      </a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>`;

  const blob = buildZip(files);
  triggerDownload(
    filename.endsWith('.pptx') ? filename : `${filename}.pptx`,
    blob
  );
}

/** CRC32 for ZIP */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(files: Record<string, string | Uint8Array>): Blob {
  const enc = new TextEncoder();
  const entries: { name: string; data: Uint8Array; crc: number; offset: number }[] = [];
  const parts: Uint8Array[] = [];
  let offset = 0;

  const u16 = (n: number) => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, n, true);
    return b;
  };
  const u32 = (n: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, n, true);
    return b;
  };

  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const nameBytes = enc.encode(name);
    const crc = crc32(data);

    // Local file header
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    let o = 0;
    local.set([0x50, 0x4b, 0x03, 0x04], o); o += 4;
    local.set(u16(20), o); o += 2; // version needed
    local.set(u16(0), o); o += 2; // flags
    local.set(u16(0), o); o += 2; // method = store
    local.set(u16(0), o); o += 2; // time
    local.set(u16(0), o); o += 2; // date
    local.set(u32(crc), o); o += 4;
    local.set(u32(data.length), o); o += 4; // comp size
    local.set(u32(data.length), o); o += 4; // uncomp size
    local.set(u16(nameBytes.length), o); o += 2;
    local.set(u16(0), o); o += 2; // extra len
    local.set(nameBytes, o); o += nameBytes.length;
    local.set(data, o);

    entries.push({ name, data, crc, offset });
    parts.push(local);
    offset += local.length;
  }

  const centralStart = offset;
  const centralParts: Uint8Array[] = [];
  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const cen = new Uint8Array(46 + nameBytes.length);
    let o = 0;
    cen.set([0x50, 0x4b, 0x01, 0x02], o); o += 4;
    cen.set(u16(20), o); o += 2; // version made by
    cen.set(u16(20), o); o += 2; // version needed
    cen.set(u16(0), o); o += 2; // flags
    cen.set(u16(0), o); o += 2; // store
    cen.set(u16(0), o); o += 2;
    cen.set(u16(0), o); o += 2;
    cen.set(u32(e.crc), o); o += 4;
    cen.set(u32(e.data.length), o); o += 4;
    cen.set(u32(e.data.length), o); o += 4;
    cen.set(u16(nameBytes.length), o); o += 2;
    cen.set(u16(0), o); o += 2; // extra
    cen.set(u16(0), o); o += 2; // comment
    cen.set(u16(0), o); o += 2; // disk
    cen.set(u16(0), o); o += 2; // int attr
    cen.set(u32(0), o); o += 4; // ext attr
    cen.set(u32(e.offset), o); o += 4;
    cen.set(nameBytes, o);
    centralParts.push(cen);
    offset += cen.length;
  }

  const centralSize = offset - centralStart;
  const end = new Uint8Array(22);
  end.set([0x50, 0x4b, 0x05, 0x06], 0);
  end.set(u16(0), 4);
  end.set(u16(0), 6);
  end.set(u16(entries.length), 8);
  end.set(u16(entries.length), 10);
  end.set(u32(centralSize), 12);
  end.set(u32(centralStart), 16);
  end.set(u16(0), 20);

  const all = [...parts, ...centralParts, end];
  const total = all.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const a of all) {
    out.set(a, pos);
    pos += a.length;
  }
  return new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  });
}

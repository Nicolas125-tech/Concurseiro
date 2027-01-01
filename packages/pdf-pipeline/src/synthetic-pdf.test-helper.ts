export interface SyntheticPdfLine {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly fontSize?: number;
}

export interface SyntheticPdfPage {
  readonly lines: readonly SyntheticPdfLine[];
}

function escapePdfLiteralString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7E]/g, (char) => {
      const code = char.charCodeAt(0);
      if (code <= 0xff) {
        return `\\${code.toString(8).padStart(3, '0')}`;
      }
      return ' ';
    });
}

function buildContentStream(page: SyntheticPdfPage): string {
  const ops: string[] = [];
  for (const line of page.lines) {
    const size = line.fontSize ?? 12;
    ops.push(
      `BT /F1 ${size} Tf 1 0 0 1 ${line.x} ${line.y} Tm (${escapePdfLiteralString(line.text)}) Tj ET`,
    );
  }
  return ops.join('\n');
}

export function createSyntheticPdfBytes(pages: readonly SyntheticPdfPage[]): Uint8Array {
  const encoder = new TextEncoder();
  const objects: string[] = [];

  // Object 1: Catalog, Object 2: Pages, Object 3: Helvetica Type1 font
  const pageCount = pages.length;
  const kidsRefs: string[] = [];
  for (let i = 0; i < pageCount; i += 1) {
    kidsRefs.push(`${4 + i * 2} 0 R`);
  }

  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${kidsRefs.join(' ')}] /Count ${pageCount} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');

  for (let i = 0; i < pageCount; i += 1) {
    const page = pages[i]!;
    const content = buildContentStream(page);
    const contentLen = encoder.encode(content).byteLength;
    const contentObjNum = 5 + i * 2;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>`,
    );
    objects.push(`<< /Length ${contentLen} >>\nstream\n${content}\nendstream`);
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];

  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(encoder.encode(pdf).byteLength);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefStart = encoder.encode(pdf).byteLength;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    const off = offsets[i] ?? 0;
    pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return encoder.encode(pdf);
}

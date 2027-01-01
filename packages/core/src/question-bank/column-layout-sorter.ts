import type { PdfTextItem } from '../syllabus-import/syllabus-import.types';

export interface PdfTextLine {
  readonly pageNumber: number;
  readonly column: 0 | 1;
  readonly y: number;
  readonly x: number;
  readonly text: string;
}

interface PageColumnDetection {
  readonly isTwoColumn: boolean;
  readonly splitX: number;
}

const DEFAULT_Y_TOLERANCE = 3;
const MIN_COLUMN_GAP = 60;
const MIN_PAGE_SPAN = 200;

function detectTwoColumnSplit(pageItems: readonly PdfTextItem[]): PageColumnDetection {
  if (pageItems.length < 4) {
    return { isTwoColumn: false, splitX: 0 };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  const xs: number[] = [];

  for (const item of pageItems) {
    if (item.x < minX) {
      minX = item.x;
    }
    if (item.x > maxX) {
      maxX = item.x;
    }
    xs.push(item.x);
  }

  const startSpan = maxX - minX;
  if (startSpan < MIN_PAGE_SPAN) {
    return { isTwoColumn: false, splitX: 0 };
  }

  xs.sort((a, b) => a - b);

  let bestGap = 0;
  let bestSplit = 0;

  for (let i = 0; i < xs.length - 1; i += 1) {
    const leftX = xs[i];
    const rightX = xs[i + 1];
    if (leftX === undefined || rightX === undefined) {
      continue;
    }
    const gap = rightX - leftX;
    if (gap > bestGap) {
      const candidate = (leftX + rightX) / 2;
      if (candidate > minX + startSpan * 0.25 && candidate < maxX - startSpan * 0.25) {
        bestGap = gap;
        bestSplit = candidate;
      }
    }
  }

  if (bestGap < Math.max(MIN_COLUMN_GAP, startSpan * 0.2)) {
    return { isTwoColumn: false, splitX: 0 };
  }

  const leftItems: PdfTextItem[] = [];
  const rightItems: PdfTextItem[] = [];

  for (const item of pageItems) {
    if (item.x < bestSplit) {
      leftItems.push(item);
    } else {
      rightItems.push(item);
    }
  }

  if (leftItems.length < 2 || rightItems.length < 2) {
    return { isTwoColumn: false, splitX: 0 };
  }

  let rightMinX = Infinity;
  let rightMinY = Infinity;
  let rightMaxY = -Infinity;
  for (const right of rightItems) {
    if (right.x < rightMinX) {
      rightMinX = right.x;
    }
    if (right.y < rightMinY) {
      rightMinY = right.y;
    }
    if (right.y > rightMaxY) {
      rightMaxY = right.y;
    }
  }

  let crossingCount = 0;
  for (const left of leftItems) {
    if (left.width > 0 && left.x + left.width > rightMinX + 8) {
      crossingCount += 1;
    }
  }
  if (crossingCount > 1) {
    return { isTwoColumn: false, splitX: 0 };
  }

  let overlapCount = 0;
  for (const left of leftItems) {
    if (left.y >= rightMinY - 12 && left.y <= rightMaxY + 12) {
      overlapCount += 1;
    }
  }

  if (overlapCount < 1) {
    return { isTwoColumn: false, splitX: 0 };
  }

  return { isTwoColumn: true, splitX: bestSplit };
}

function compareWithinColumn(a: PdfTextItem, b: PdfTextItem, yTolerance: number): number {
  const yDiff = b.y - a.y;
  if (Math.abs(yDiff) > yTolerance) {
    return yDiff;
  }
  return a.x - b.x;
}

export function sortPdfItemsByColumnLayout(
  items: readonly PdfTextItem[],
  yTolerance: number = DEFAULT_Y_TOLERANCE,
): readonly PdfTextItem[] {
  const byPage = new Map<number, PdfTextItem[]>();
  for (const item of items) {
    if (!item.str.trim()) {
      continue;
    }
    const list = byPage.get(item.pageNumber) ?? [];
    list.push(item);
    byPage.set(item.pageNumber, list);
  }

  const sortedPages = Array.from(byPage.keys()).sort((a, b) => a - b);
  const result: PdfTextItem[] = [];

  for (const pageNumber of sortedPages) {
    const pageItems = byPage.get(pageNumber) ?? [];
    const detection = detectTwoColumnSplit(pageItems);

    if (!detection.isTwoColumn) {
      const single = [...pageItems].sort((a, b) => compareWithinColumn(a, b, yTolerance));
      result.push(...single);
      continue;
    }

    const leftCol: PdfTextItem[] = [];
    const rightCol: PdfTextItem[] = [];
    for (const item of pageItems) {
      if (item.x < detection.splitX) {
        leftCol.push(item);
      } else {
        rightCol.push(item);
      }
    }

    leftCol.sort((a, b) => compareWithinColumn(a, b, yTolerance));
    rightCol.sort((a, b) => compareWithinColumn(a, b, yTolerance));
    result.push(...leftCol, ...rightCol);
  }

  return result;
}

export function groupSortedItemsIntoLines(
  items: readonly PdfTextItem[],
  yTolerance: number = DEFAULT_Y_TOLERANCE,
): readonly PdfTextLine[] {
  const byPage = new Map<number, PdfTextItem[]>();
  for (const item of items) {
    if (!item.str.trim()) {
      continue;
    }
    const list = byPage.get(item.pageNumber) ?? [];
    list.push(item);
    byPage.set(item.pageNumber, list);
  }

  const sortedPages = Array.from(byPage.keys()).sort((a, b) => a - b);
  const lines: PdfTextLine[] = [];

  for (const pageNumber of sortedPages) {
    const pageItems = byPage.get(pageNumber) ?? [];
    const detection = detectTwoColumnSplit(pageItems);
    const groups: { column: 0 | 1; items: PdfTextItem[] }[] = detection.isTwoColumn
      ? [
          { column: 0, items: pageItems.filter((item) => item.x < detection.splitX) },
          { column: 1, items: pageItems.filter((item) => item.x >= detection.splitX) },
        ]
      : [{ column: 0, items: [...pageItems] }];

    for (const group of groups) {
      group.items.sort((a, b) => compareWithinColumn(a, b, yTolerance));
      const rows: { y: number; x: number; parts: PdfTextItem[] }[] = [];

      for (const item of group.items) {
        const last = rows[rows.length - 1];
        if (last && Math.abs(last.y - item.y) <= yTolerance) {
          last.parts.push(item);
        } else {
          rows.push({ y: item.y, x: item.x, parts: [item] });
        }
      }

      for (const row of rows) {
        row.parts.sort((a, b) => a.x - b.x);
        const text = row.parts
          .map((part) => part.str.trim())
          .filter((part) => part.length > 0)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (text.length > 0) {
          lines.push({
            pageNumber,
            column: group.column,
            y: row.y,
            x: row.parts[0]?.x ?? row.x,
            text,
          });
        }
      }
    }
  }

  return lines;
}

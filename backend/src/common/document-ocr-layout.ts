import type { TextLine } from '../compliance-clients/document-text-parser';

type Box = { x0: number; y0: number; x1: number; y1: number };
type Word = { text: string; bbox: Box };
type Block = { paragraphs?: Array<{ lines?: Array<{ words?: Word[]; bbox?: Box }> }> };

// Keep OCR columns instead of feeding a flattened page into the label parser. Coordinates share the PDF scale.
export function ocrTextLines(blocks: Block[] | null | undefined, imageWidth: number, page = 1): TextLine[] {
  if (!blocks || !Number.isFinite(imageWidth) || imageWidth <= 0) return [];
  const scale = 612 / imageWidth;
  const rows: Array<{ bottom: number; words: Word[] }> = [];
  const lines = blocks.flatMap(block => block.paragraphs || []).flatMap(paragraph => paragraph.lines || []);
  for (const line of lines) {
    const words = (line.words || []).filter(word => word.text?.trim() && word.bbox && Number.isFinite(word.bbox.x0) && Number.isFinite(word.bbox.y1));
    if (!words.length) continue;
    const bottom = (line.bbox?.y1 ?? Math.max(...words.map(word => word.bbox.y1))) * scale;
    const row = rows.find(row => Math.abs(row.bottom - bottom) <= 3);
    if (row) row.words.push(...words);
    else rows.push({ bottom, words });
  }
  return rows.sort((a, b) => a.bottom - b.bottom).map(row => {
    const cells: TextLine = [];
    let previous: Word | undefined;
    for (const word of row.words.sort((a, b) => a.bbox.x0 - b.bbox.x0)) {
      const gap = previous ? (word.bbox.x0 - previous.bbox.x1) * scale : Infinity;
      const height = (word.bbox.y1 - word.bbox.y0) * scale;
      if (previous && gap < Math.max(10, height * 1.7)) {
        const cell = cells[cells.length - 1]; cell.text += ` ${word.text.trim()}`; cell.endX = word.bbox.x1 * scale;
      } else cells.push({ x: word.bbox.x0 * scale, endX: word.bbox.x1 * scale, y: row.bottom, page, text: word.text.trim() });
      previous = word;
    }
    return cells;
  });
}

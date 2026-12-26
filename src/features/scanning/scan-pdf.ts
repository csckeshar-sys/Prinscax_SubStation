import { PDFDocument, type PDFImage } from 'pdf-lib';
import { scanConfig, type ScanDocumentConfig } from './scan.config.ts';

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const MILLIMETRES_TO_POINTS = 72 / 25.4;

function dataUrlToBytes(dataUrl: string) {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function rotatePngClockwise(dataUrl: string) {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = globalThis.document.createElement('canvas');
  canvas.width = image.naturalHeight;
  canvas.height = image.naturalWidth;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not rotate the large Aadhaar scan for printing.');
  context.translate(canvas.width, 0);
  context.rotate(Math.PI / 2);
  context.drawImage(image, 0, 0);
  return canvas.toDataURL('image/png');
}

function fitImage(page: ReturnType<PDFDocument['addPage']>, image: PDFImage, box: {
  x: number;
  top: number;
  width: number;
  height: number;
}) {
  const scale = Math.min(box.width / image.width, box.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  page.drawImage(image, {
    x: box.x + (box.width - width) / 2,
    y: A4_HEIGHT - box.top - height - (box.height - height) / 2,
    width,
    height,
  });
}

export async function createScannedDocumentPdf(document: ScanDocumentConfig, sides: string[]) {
  if (sides.length !== document.sides) throw new Error('Complete both sides of this scan before creating the PDF.');
  const pdf = await PDFDocument.create();
  pdf.setTitle(document.fileLabel);
  pdf.setCreator('PrinScaX Scan');
  const images = await Promise.all(sides.map(async (dataUrl) => {
    const printImage = document.layout === 'large-rotated-side-by-side'
      ? await rotatePngClockwise(dataUrl)
      : dataUrl;
    return pdf.embedPng(dataUrlToBytes(printImage));
  }));

  if (document.layout === 'small-id-side-by-side') {
    const page = pdf.addPage([A4_WIDTH, A4_HEIGHT]);
    const cardWidth = scanConfig.idCardWidthMm * MILLIMETRES_TO_POINTS;
    const cardHeight = scanConfig.idCardHeightMm * MILLIMETRES_TO_POINTS;
    const gap = 8 * MILLIMETRES_TO_POINTS;
    const left = (A4_WIDTH - cardWidth * 2 - gap) / 2;
    const top = 25 * MILLIMETRES_TO_POINTS;
    fitImage(page, images[0], { x: left, top, width: cardWidth, height: cardHeight });
    fitImage(page, images[1], { x: left + cardWidth + gap, top, width: cardWidth, height: cardHeight });
  } else if (document.layout === 'large-rotated-side-by-side') {
    const page = pdf.addPage([A4_WIDTH, A4_HEIGHT]);
    const margin = 8 * MILLIMETRES_TO_POINTS;
    const gap = 8 * MILLIMETRES_TO_POINTS;
    const boxWidth = (A4_WIDTH - margin * 2 - gap) / 2;
    const box = { top: margin, width: boxWidth, height: A4_HEIGHT - margin * 2 };
    fitImage(page, images[0], { ...box, x: margin });
    fitImage(page, images[1], { ...box, x: margin + boxWidth + gap });
  } else if (document.layout === 'ration-stacked') {
    const page = pdf.addPage([A4_WIDTH, A4_HEIGHT]);
    const margin = 12 * MILLIMETRES_TO_POINTS;
    const gap = 8 * MILLIMETRES_TO_POINTS;
    const boxHeight = (A4_HEIGHT - margin * 2 - gap) / 2;
    fitImage(page, images[0], { x: margin, top: margin, width: A4_WIDTH - margin * 2, height: boxHeight });
    fitImage(page, images[1], { x: margin, top: margin + boxHeight + gap, width: A4_WIDTH - margin * 2, height: boxHeight });
  } else {
    for (const image of images) {
      const page = pdf.addPage([A4_WIDTH, A4_HEIGHT]);
      const margin = (document.layout === 'a4-single' || document.layout === 'a4-double'
        ? scanConfig.a4TrimMarginMm
        : 12) * MILLIMETRES_TO_POINTS;
      fitImage(page, image, {
        x: margin,
        top: margin,
        width: A4_WIDTH - margin * 2,
        height: A4_HEIGHT - margin * 2,
      });
    }
  }

  const bytes = await pdf.save();
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return { bytes: buffer, pageCount: pdf.getPageCount() };
}

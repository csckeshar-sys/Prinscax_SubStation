import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { open, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { degrees, PDFDocument } from 'pdf-lib';

const printerName = (process.env.PRINTER_NAME || '').trim();
export const duplexPrintingEnabled = process.env.PRINTER_DUPLEX === 'true';
const powershellPath = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const wordScriptPath = fileURLToPath(new URL('./word-to-pdf.ps1', import.meta.url));
const wordCountScriptPath = fileURLToPath(new URL('./word-page-count.ps1', import.meta.url));
const printerQueueScriptPath = fileURLToPath(new URL('./printer-queue.ps1', import.meta.url));
const printTimeoutMs = 120_000;
const wordTimeoutMs = 90_000;
const a4Portrait = { width: 595.28, height: 841.89 };

const signatures = {
  '.pdf': [Buffer.from('%PDF')],
  '.jpg': [Buffer.from([0xff, 0xd8, 0xff])],
  '.jpeg': [Buffer.from([0xff, 0xd8, 0xff])],
  '.png': [Buffer.from([0x89, 0x50, 0x4e, 0x47])],
  '.docx': [Buffer.from('PK')],
  '.doc': [Buffer.from([0xd0, 0xcf, 0x11, 0xe0])],
};
export const printableExtensions = new Set(Object.keys(signatures));

export class PrintError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export async function resolveSumatraPath(environment = process.env) {
  const configuredPath = (environment.SUMATRA_PATH || '').trim();
  const localAppData = (environment.LOCALAPPDATA || '').trim();
  const candidates = [
    configuredPath,
    localAppData ? join(localAppData, 'SumatraPDF', 'SumatraPDF.exe') : '',
    localAppData ? join(localAppData, 'Programs', 'SumatraPDF', 'SumatraPDF.exe') : '',
    environment.ProgramFiles ? join(environment.ProgramFiles, 'SumatraPDF', 'SumatraPDF.exe') : '',
    environment['ProgramFiles(x86)'] ? join(environment['ProgramFiles(x86)'], 'SumatraPDF', 'SumatraPDF.exe') : '',
  ].filter(Boolean);

  for (const candidate of [...new Set(candidates)]) {
    try {
      const file = await stat(candidate);
      if (file.isFile()) return candidate;
    } catch {
      // Try the next known Windows install location.
    }
  }
  return null;
}

function run(file, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        console.error(`Print helper failed (${file}):`, error.message, String(stderr || stdout || '').slice(0, 500));
        reject(error);
      } else resolve(String(stdout));
    });
  });
}

// Word is a single shared COM instance, so only one Word task may run at a time.
let wordQueue = Promise.resolve();
function withWordLock(task) {
  const result = wordQueue.then(task, task);
  wordQueue = result.catch(() => undefined);
  return result;
}

export async function countFilePages({ filePath, extension }) {
  if (!printableExtensions.has(extension) || !await hasSignature(filePath, extension)) return null;
  if (extension === '.jpg' || extension === '.jpeg' || extension === '.png') return 1;
  if (extension === '.pdf') {
    const document = await PDFDocument.load(await readFile(filePath), { ignoreEncryption: true, updateMetadata: false });
    return document.getPageCount();
  }
  const output = await withWordLock(() => run(powershellPath, [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', wordCountScriptPath, '-InputPath', filePath,
  ], wordTimeoutMs));
  const pages = Number.parseInt(output.trim().split(/\s+/).pop() || '', 10);
  return Number.isInteger(pages) && pages > 0 ? pages : null;
}

async function hasSignature(filePath, extension) {
  const handle = await open(filePath, 'r');
  try {
    const head = Buffer.alloc(8);
    await handle.read(head, 0, 8, 0);
    return signatures[extension].some((signature) => head.subarray(0, signature.length).equals(signature));
  } finally {
    await handle.close();
  }
}

export async function printerReady() {
  return Boolean(await resolveSumatraPath());
}

export async function getPrinterQueue() {
  try {
    const output = await run(powershellPath, [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', printerQueueScriptPath, '-PrinterName', printerName,
    ], 15_000);
    const queue = JSON.parse(output);
    if (queue.available !== true || !Number.isInteger(queue.count) || !Array.isArray(queue.jobs)) {
      return { available: false, printerName: queue.printerName || printerName || null, count: null, jobs: [] };
    }
    return queue;
  } catch (error) {
    console.error('Could not query the printer queue:', error.message);
    return { available: false, printerName: printerName || null, count: null, jobs: [] };
  }
}

function sumatraSettings({ colorMode, copies, duplex }) {
  const parts = [];
  parts.push(colorMode === 'color' ? 'color' : 'monochrome');
  if (copies > 1) parts.push(`${copies}x`);
  if (duplex && duplexPrintingEnabled) parts.push('duplexlong');
  parts.push('shrink');
  return parts.join(',');
}

async function sendToPrinter(pdfOrImagePath, settings) {
  const sumatraPath = await resolveSumatraPath();
  if (!sumatraPath) throw new PrintError('print-service-not-installed');
  const args = printerName ? ['-print-to', printerName] : ['-print-to-default'];
  args.push('-print-settings', sumatraSettings(settings), '-silent', pdfOrImagePath);
  await run(sumatraPath, args, printTimeoutMs);
}

function pageIndexes(pageCount, pageRange) {
  if (!pageRange) return Array.from({ length: pageCount }, (_, index) => index);
  const indexes = new Set();
  for (const part of pageRange.split(',')) {
    const [first, last] = part.split('-').map(Number);
    const start = first - 1;
    const end = (last ?? first) - 1;
    if (start < 0 || end < start || end >= pageCount) throw new PrintError('page-range-invalid');
    for (let index = start; index <= end; index += 1) indexes.add(index);
  }
  return [...indexes].sort((first, second) => first - second);
}

async function fitPdfToA4(pdfBytes, orientation, pageRange = '', firstPageOnly = false) {
  const source = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  const output = await PDFDocument.create();
  const pages = source.getPages();
  const selectedIndexes = pageIndexes(pages.length, pageRange);
  const outputIndexes = firstPageOnly ? selectedIndexes.slice(0, 1) : selectedIndexes;
  if (!outputIndexes.length) throw new PrintError('page-range-invalid');
  const embeddedPages = await output.embedPages(outputIndexes.map((index) => pages[index]));
  const pageSize = orientation === 'landscape'
    ? { width: a4Portrait.height, height: a4Portrait.width }
    : a4Portrait;

  embeddedPages.forEach((embeddedPage, index) => {
    const rotation = pages[outputIndexes[index]].getRotation().angle % 360;
    const swapsDimensions = Math.abs(rotation) === 90 || Math.abs(rotation) === 270;
    const visibleWidth = swapsDimensions ? embeddedPage.height : embeddedPage.width;
    const visibleHeight = swapsDimensions ? embeddedPage.width : embeddedPage.height;
    const rotateForLandscape = orientation === 'landscape' && visibleHeight > visibleWidth;
    const fittedWidth = rotateForLandscape ? visibleHeight : visibleWidth;
    const fittedHeight = rotateForLandscape ? visibleWidth : visibleHeight;
    const scale = Math.min(pageSize.width / fittedWidth, pageSize.height / fittedHeight);
    const width = embeddedPage.width * scale;
    const height = embeddedPage.height * scale;
    const drawingAngle = -rotation + (rotateForLandscape ? 90 : 0);
    const radians = drawingAngle * Math.PI / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const corners = [
      [0, 0],
      [width * cos, width * sin],
      [-height * sin, height * cos],
      [width * cos - height * sin, width * sin + height * cos],
    ];
    const minX = Math.min(...corners.map(([x]) => x));
    const minY = Math.min(...corners.map(([, y]) => y));
    const rotatedWidth = Math.max(...corners.map(([x]) => x)) - minX;
    const rotatedHeight = Math.max(...corners.map(([, y]) => y)) - minY;
    const page = output.addPage([pageSize.width, pageSize.height]);
    page.drawPage(embeddedPage, {
      x: (pageSize.width - rotatedWidth) / 2 - minX,
      y: (pageSize.height - rotatedHeight) / 2 - minY,
      width,
      height,
      rotate: degrees(drawingAngle),
    });
  });
  return output.save();
}

async function convertDocumentToPdf(filePath, extension, pdfPath, orientation) {
  if (extension === '.pdf') return readFile(filePath);
  if (extension === '.jpg' || extension === '.jpeg' || extension === '.png') {
    const document = await PDFDocument.create();
    const imageBytes = await readFile(filePath);
    const image = extension === '.png' ? await document.embedPng(imageBytes) : await document.embedJpg(imageBytes);
    const pageSize = orientation === 'landscape'
      ? { width: a4Portrait.height, height: a4Portrait.width }
      : a4Portrait;
    const page = document.addPage([pageSize.width, pageSize.height]);
    const margin = 24;
    const rotateForLandscape = orientation === 'landscape' && image.height > image.width;
    const fittedWidth = rotateForLandscape ? image.height : image.width;
    const fittedHeight = rotateForLandscape ? image.width : image.height;
    const scale = Math.min((pageSize.width - margin * 2) / fittedWidth, (pageSize.height - margin * 2) / fittedHeight);
    const width = image.width * scale;
    const height = image.height * scale;
    page.drawImage(image, {
      x: (pageSize.width - fittedWidth * scale) / 2 + (rotateForLandscape ? height : 0),
      y: (pageSize.height - fittedHeight * scale) / 2,
      width,
      height,
      rotate: degrees(rotateForLandscape ? 90 : 0),
    });
    return document.save();
  }

  await withWordLock(() => run(powershellPath, [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', wordScriptPath, '-InputPath', filePath, '-OutputPath', pdfPath,
  ], wordTimeoutMs));
  return readFile(pdfPath);
}

export async function convertFileToPdf({ filePath, extension, tempDir, orientation }) {
  if (!printableExtensions.has(extension)) throw new PrintError('unsupported-file-type');
  if (!await hasSignature(filePath, extension)) throw new PrintError('file-content-mismatch');
  if (extension === '.pdf') return readFile(filePath);

  await mkdir(tempDir, { recursive: true });
  const conversionPath = join(tempDir, `${randomUUID()}.pdf`);
  try {
    const pdfBytes = await convertDocumentToPdf(filePath, extension, conversionPath, orientation);
    const pdf = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
    if (!pdf.getPageCount()) throw new Error('Converted document has no pages.');
    return Buffer.from(pdfBytes);
  } catch (error) {
    if (error instanceof PrintError) throw error;
    throw new PrintError(extension === '.doc' || extension === '.docx' ? 'word-conversion-failed' : 'print-preparation-failed');
  } finally {
    await rm(conversionPath, { force: true });
  }
}

async function prepareA4Pdf({ filePath, extension, tempDir, options, firstPageOnly = false }) {
  await mkdir(tempDir, { recursive: true });
  const pdfPath = join(tempDir, `${randomUUID()}.pdf`);
  try {
    const sourceBytes = await convertDocumentToPdf(filePath, extension, pdfPath, options.orientation);
    return await fitPdfToA4(sourceBytes, options.orientation, options.pageRange, firstPageOnly);
  } finally {
    await rm(pdfPath, { force: true });
  }
}

export async function preparePrintFile({ filePath, extension, tempDir, options }) {
  if (!printableExtensions.has(extension)) throw new PrintError('unsupported-file-type');
  if (!await hasSignature(filePath, extension)) throw new PrintError('file-content-mismatch');

  await mkdir(tempDir, { recursive: true });
  const pdfPath = join(tempDir, `${randomUUID()}.pdf`);
  try {
    const pdfBytes = await prepareA4Pdf({ filePath, extension, tempDir, options });
    await writeFile(pdfPath, pdfBytes);
    return pdfPath;
  } catch (error) {
    await rm(pdfPath, { force: true });
    if (error instanceof PrintError) throw error;
    throw new PrintError(extension === '.doc' || extension === '.docx' ? 'word-conversion-failed' : 'print-preparation-failed');
  }
}

export async function printPreparedFile({ pdfPath, options }) {
  if (!await printerReady()) throw new PrintError('print-service-not-installed');
  try {
    await sendToPrinter(pdfPath, options);
  } catch {
    throw new PrintError('print-failed');
  }
}

export async function createPrintPreview({ filePath, extension, tempDir, options }) {
  if (!printableExtensions.has(extension)) throw new PrintError('unsupported-file-type');
  if (!await hasSignature(filePath, extension)) throw new PrintError('file-content-mismatch');
  return prepareA4Pdf({ filePath, extension, tempDir, options, firstPageOnly: true });
}

// Prints one stored upload. Options must already be validated by the caller.
export async function printStoredFile({ filePath, extension, tempDir, options }) {
  if (!await printerReady()) throw new PrintError('print-service-not-installed');
  const pdfPath = await preparePrintFile({ filePath, extension, tempDir, options });
  try {
    await printPreparedFile({ pdfPath, options });
  } finally {
    await rm(pdfPath, { force: true });
  }
}

function buildTestPdf() {
  const stamp = new Date().toLocaleString('en-IN');
  const text = `BT /F1 26 Tf 72 740 Td (PrinScaX test page) Tj ET\nBT /F1 12 Tf 72 706 Td (${stamp}) Tj ET\nBT /F1 12 Tf 72 686 Td (If you can read this, printing works.) Tj ET\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}endstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return pdf;
}

export async function printTestPage(tempDir) {
  if (!await printerReady()) throw new PrintError('print-service-not-installed');
  await mkdir(tempDir, { recursive: true });
  const pdfPath = join(tempDir, `${randomUUID()}.pdf`);
  try {
    await writeFile(pdfPath, buildTestPdf(), 'latin1');
    try {
      await sendToPrinter(pdfPath, { colorMode: 'bw', copies: 1, pageRange: '', isImage: false });
    } catch {
      throw new PrintError('print-failed');
    }
  } finally {
    await rm(pdfPath, { force: true });
  }
}

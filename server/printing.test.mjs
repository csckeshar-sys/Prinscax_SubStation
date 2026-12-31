import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { decodePDFRawStream, degrees, PDFDocument, PDFRawStream } from 'pdf-lib';
import { convertFileToPdf, createPrintPreview, preparePrintFile, resolveSumatraPath } from './printing.mjs';

function pngChunk(name, data) {
  const type = Buffer.from(name);
  const payload = Buffer.concat([type, data]);
  let crc = 0xffffffff;
  for (const byte of payload) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, payload, checksum]);
}

function makePng(width, height) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const pixels = Buffer.alloc((width * 3 + 1) * height, 200);
  for (let y = 0; y < height; y += 1) pixels[y * (width * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function preview(filePath, extension, dir, orientation) {
  const bytes = await createPrintPreview({ filePath, extension, tempDir: dir, options: { orientation } });
  return PDFDocument.load(bytes);
}

function drawingMatrices(pdf, name) {
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    const text = Buffer.from(decodePDFRawStream(object).decode()).toString('utf8');
    if (!text.includes(`/${name}-`)) continue;
    return [...text.matchAll(/^([+\-\d.e]+) ([+\-\d.e]+) ([+\-\d.e]+) ([+\-\d.e]+) ([+\-\d.e]+) ([+\-\d.e]+) cm$/gm)]
      .map((match) => match.slice(1).map(Number));
  }
  throw new Error(`Missing ${name} drawing`);
}

function assertFitsPage(matrices, width, height, pageWidth, pageHeight) {
  const [translation, rotation, scale] = matrices;
  for (const [x, y] of [[0, 0], [width, 0], [0, height], [width, height]]) {
    const outputX = translation[4] + rotation[0] * x * scale[0] + rotation[2] * y * scale[3];
    const outputY = translation[5] + rotation[1] * x * scale[0] + rotation[3] * y * scale[3];
    assert.ok(outputX >= -1e-8 && outputX <= pageWidth + 1e-8);
    assert.ok(outputY >= -1e-8 && outputY <= pageHeight + 1e-8);
  }

}

test('resolves SumatraPDF from the configured path or the standard per-user path', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'printdesk-sumatra-path-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const configuredPath = join(dir, 'configured', 'SumatraPDF.exe');
  const defaultPath = join(dir, 'SumatraPDF', 'SumatraPDF.exe');
  await mkdir(join(dir, 'configured'), { recursive: true });
  await mkdir(join(dir, 'SumatraPDF'), { recursive: true });
  await writeFile(configuredPath, '');
  await writeFile(defaultPath, '');

  assert.equal(await resolveSumatraPath({ SUMATRA_PATH: configuredPath }), configuredPath);
  assert.equal(await resolveSumatraPath({
    SUMATRA_PATH: join(dir, 'missing.exe'),
    LOCALAPPDATA: dir,
  }), defaultPath);
});

test('landscape rotates portrait image without shrinking or cropping it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'printdesk-image-fit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'portrait.png');
  await writeFile(path, makePng(10, 20));
  const portrait = await preview(path, '.png', dir, 'portrait');
  const landscape = await preview(path, '.png', dir, 'landscape');
  const portraitImage = drawingMatrices(portrait, 'Image');
  const landscapeImage = drawingMatrices(landscape, 'Image');
  assert.deepEqual(landscape.getPage(0).getSize(), { width: 841.89, height: 595.28 });
  assert.ok(Math.abs(portraitImage[2][0] - landscapeImage[2][0]) < 1e-8);
  assert.ok(Math.abs(portraitImage[2][3] - landscapeImage[2][3]) < 1e-8);
  assert.ok(Math.abs(landscapeImage[1][1] - 1) < 1e-8);
  assert.ok(Math.abs(landscapeImage[1][2] + 1) < 1e-8);
  assert.ok(landscapeImage[0][4] <= 841.89 && landscapeImage[0][4] - landscapeImage[2][3] >= 0);
  assert.ok(landscapeImage[0][5] >= 0 && landscapeImage[0][5] + landscapeImage[2][0] <= 595.28);
});

test('landscape keeps PDF page size after rotation, including rotated page metadata', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'printdesk-pdf-fit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const rotation of [0, 90]) {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage(rotation ? [450, 300] : [300, 450]);
    page.setRotation(degrees(rotation));
    page.drawRectangle({ x: 10, y: 10, width: 20, height: 30 });
    const path = join(dir, `page-${rotation}.pdf`);
    await writeFile(path, await pdf.save());
    const portrait = drawingMatrices(await preview(path, '.pdf', dir, 'portrait'), 'EmbeddedPdfPage');
    const landscape = drawingMatrices(await preview(path, '.pdf', dir, 'landscape'), 'EmbeddedPdfPage');
    assert.ok(Math.abs(portrait[2][0] - landscape[2][0]) < 1e-8);
    assert.ok(Math.abs(portrait[2][3] - landscape[2][3]) < 1e-8);
    assert.ok(Math.abs(landscape[1][0] - (rotation ? 1 : 0)) < 1e-8);
    assert.ok(Math.abs(landscape[1][1] - (rotation ? 0 : 1)) < 1e-8);
    assertFitsPage(landscape, rotation ? 450 : 300, rotation ? 300 : 450, 841.89, 595.28);
  }
});

test('landscape-shaped image remains upright on landscape paper', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'printdesk-landscape-fit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'landscape.png');
  await writeFile(path, makePng(20, 10));
  const image = drawingMatrices(await preview(path, '.png', dir, 'landscape'), 'Image');
  assert.ok(Math.abs(image[1][0] - 1) < 1e-8);
  assert.ok(Math.abs(image[1][1]) < 1e-8);
});

test('prepares image uploads as print-ready PDFs without changing the source', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'printdesk-prepare-image-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sourcePath = join(dir, 'scan.png');
  const sourceBytes = makePng(10, 20);
  await writeFile(sourcePath, sourceBytes);

  const pdfPath = await preparePrintFile({
    filePath: sourcePath,
    extension: '.png',
    tempDir: dir,
    options: { orientation: 'portrait', pageRange: '' },
  });

  const preparedBytes = await readFile(pdfPath);
  assert.equal(preparedBytes.subarray(0, 4).toString(), '%PDF');
  assert.equal((await PDFDocument.load(preparedBytes)).getPageCount(), 1);
  assert.deepEqual(await readFile(sourcePath), sourceBytes);
});

test('prepares existing PDFs using selected pages without changing the source PDF', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'printdesk-prepare-pdf-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sourcePath = join(dir, 'document.pdf');
  const source = await PDFDocument.create();
  source.addPage([300, 450]).drawRectangle({ x: 10, y: 10, width: 20, height: 30 });
  source.addPage([450, 300]).drawRectangle({ x: 10, y: 10, width: 20, height: 30 });
  const sourceBytes = Buffer.from(await source.save());
  await writeFile(sourcePath, sourceBytes);

  const pdfPath = await preparePrintFile({
    filePath: sourcePath,
    extension: '.pdf',
    tempDir: dir,
    options: { orientation: 'landscape', pageRange: '2' },
  });

  const prepared = await PDFDocument.load(await readFile(pdfPath));
  assert.equal(prepared.getPageCount(), 1);
  assert.deepEqual(prepared.getPage(0).getSize(), { width: 841.89, height: 595.28 });
  assert.deepEqual(await readFile(sourcePath), sourceBytes);
});

test('converts image inputs to PDFs and leaves existing PDFs unchanged', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'printdesk-convert-pdf-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const imagePath = join(dir, 'scan.png');
  const imageBytes = makePng(10, 20);
  await writeFile(imagePath, imageBytes);

  const convertedImage = await convertFileToPdf({
    filePath: imagePath,
    extension: '.png',
    tempDir: dir,
    orientation: 'portrait',
  });
  assert.equal(convertedImage.subarray(0, 4).toString(), '%PDF');
  assert.equal((await PDFDocument.load(convertedImage)).getPageCount(), 1);
  assert.deepEqual(await readFile(imagePath), imageBytes);

  const sourceDocument = await PDFDocument.create();
  sourceDocument.addPage([300, 450]).drawRectangle({ x: 10, y: 10, width: 20, height: 30 });
  const sourcePdf = Buffer.from(await sourceDocument.save());
  const pdfPath = join(dir, 'already-a-pdf.pdf');
  await writeFile(pdfPath, sourcePdf);
  const unchangedPdf = await convertFileToPdf({
    filePath: pdfPath,
    extension: '.pdf',
    tempDir: dir,
    orientation: 'portrait',
  });
  assert.deepEqual(unchangedPdf, sourcePdf);
});

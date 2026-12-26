import assert from 'node:assert/strict';
import test from 'node:test';
import { cropDocumentFromImage, findCardDocumentCrop, insetCardCrop, selectReferenceCardCrop } from './scan-crop.ts';

test('detects and crops an ID in a widescreen camera frame with or without a reference', async () => {
  const width = 640;
  const height = 360;
  const makeFrame = (withCard) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 4;
        const onCard = withCard && x >= 220 && x < 420 && y >= 117 && y < 243;
        data.set(onCard ? [210, 180, 160, 255] : [20, 20, 20, 255], index);
      }
    }
    return data;
  };
  const frames = { capture: makeFrame(true), reference: makeFrame(false) };
  const originalImage = globalThis.Image;
  const originalDocument = globalThis.document;
  const outputBounds = [];
  globalThis.Image = class {
    naturalWidth = width;
    naturalHeight = height;
    async decode() {}
  };
  globalThis.document = {
    createElement() {
      let drawnImage;
      return {
        getContext() {
          return {
            drawImage(image, ...args) {
              drawnImage = image;
              if (args.length === 8) outputBounds.push(args.slice(0, 4));
            },
            getImageData() { return { data: frames[drawnImage.src] }; },
          };
        },
        toDataURL() { return 'cropped'; },
      };
    },
  };
  try {
    for (const reference of [undefined, 'reference']) {
      assert.equal(await cropDocumentFromImage('capture', undefined, reference, true, false, 2.5), 'cropped');
      const [x, y, cropWidth, cropHeight] = outputBounds.at(-1);
      assert.ok(Math.abs(x - 226) <= 2 && Math.abs(y - 123) <= 2);
      assert.ok(Math.abs(cropWidth - 188) <= 3 && Math.abs(cropHeight - 114) <= 3);
    }
    assert.ok(findCardDocumentCrop(frames.capture, width, height));
  } finally {
    globalThis.Image = originalImage;
    globalThis.document = originalDocument;
  }
});

test('rejects a portrait-shaped region even when normalized bounds appear landscape', () => {
  const width = 360;
  const height = 640;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const onRegion = x >= 130 && x < 230 && y >= 240 && y < 390;
      pixels.set(onRegion ? [210, 180, 160, 255] : [20, 20, 20, 255], (y * width + x) * 4);
    }
  }
  assert.equal(findCardDocumentCrop(pixels, width, height), null);
});

test('uses the full card when the reference detects only a section', () => {
  const card = { x: 0.35, y: 0.34, width: 0.3, height: 0.24 };
  const partial = { x: 0.4, y: 0.39, width: 0.17, height: 0.12 };
  assert.deepEqual(selectReferenceCardCrop(partial, card), card);
  assert.deepEqual(selectReferenceCardCrop(card, partial), card);
});

test('opens manual cropping when the detectors disagree on the card location', () => {
  const reference = { x: 0.1, y: 0.1, width: 0.2, height: 0.15 };
  const card = { x: 0.6, y: 0.6, width: 0.2, height: 0.15 };
  assert.equal(selectReferenceCardCrop(reference, card), null);
});

test('opens manual cropping for overlapping but incompatible boundaries', () => {
  const card = { x: 0.3, y: 0.3, width: 0.2, height: 0.15 };
  const shifted = { x: 0.33, y: 0.3, width: 0.2, height: 0.15 };
  const oversized = { x: 0.1, y: 0.1, width: 0.6, height: 0.45 };
  assert.equal(selectReferenceCardCrop(shifted, card), null);
  assert.equal(selectReferenceCardCrop(oversized, card), null);
});

test('uses the available boundary when only one detector succeeds', () => {
  const card = { x: 0.3, y: 0.3, width: 0.2, height: 0.15 };
  assert.deepEqual(selectReferenceCardCrop(null, card), card);
  assert.deepEqual(selectReferenceCardCrop(card, null), card);
  assert.equal(selectReferenceCardCrop(null, null), null);
});

test('preserves the requested 2.5 mm inset on all edges', () => {
  const crop = { x: 0.2, y: 0.1, width: 0.6, height: 0.8 };
  const result = insetCardCrop(crop, 85.6, 54, 2.5);
  assert.ok(Math.abs((result.x - crop.x) / crop.width * 85.6 - 2.5) < 1e-10);
  assert.ok(Math.abs((result.y - crop.y) / crop.height * 54 - 2.5) < 1e-10);
  assert.ok(Math.abs((crop.x + crop.width - result.x - result.width) / crop.width * 85.6 - 2.5) < 1e-10);
  assert.ok(Math.abs((crop.y + crop.height - result.y - result.height) / crop.height * 54 - 2.5) < 1e-10);
});

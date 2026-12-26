import assert from 'node:assert/strict';
import test from 'node:test';
import { rotateImageUrl } from './image-rotation.ts';

test('rotates the image clockwise and swaps the canvas dimensions', async () => {
  const originalImage = globalThis.Image;
  const originalDocument = globalThis.document;
  const calls = [];
  let canvas;

  globalThis.Image = class {
    naturalWidth = 4;
    naturalHeight = 2;
    set src(value) {
      this.source = value;
      this.onload();
    }
  };
  globalThis.document = {
    createElement() {
      canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          translate: (...args) => calls.push(['translate', ...args]),
          rotate: (...args) => calls.push(['rotate', ...args]),
          drawImage: (...args) => calls.push(['drawImage', ...args]),
        }),
        toDataURL: (type) => `data:${type};rotated`,
      };
      return canvas;
    },
  };

  try {
    assert.equal(await rotateImageUrl('source.png'), 'data:image/png;rotated');
    assert.deepEqual([canvas.width, canvas.height], [2, 4]);
    assert.deepEqual(calls.slice(0, 2), [['translate', 1, 2], ['rotate', Math.PI / 2]]);
    assert.equal(calls[2][0], 'drawImage');
    assert.equal(calls[2][1].source, 'source.png');
    assert.deepEqual(calls[2].slice(2), [-2, -1]);
  } finally {
    globalThis.Image = originalImage;
    globalThis.document = originalDocument;
  }
});

test('reports when the browser cannot create a rotation canvas', async () => {
  const originalImage = globalThis.Image;
  const originalDocument = globalThis.document;

  globalThis.Image = class {
    naturalWidth = 4;
    naturalHeight = 2;
    set src(_value) {
      this.onload();
    }
  };
  globalThis.document = { createElement: () => ({ getContext: () => null }) };

  try {
    await assert.rejects(rotateImageUrl('source.png'), /Could not create the rotated image/);
  } finally {
    globalThis.Image = originalImage;
    globalThis.document = originalDocument;
  }
});

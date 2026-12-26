import { scanConfig } from './scan.config.ts';

export type Crop = { x: number; y: number; width: number; height: number };
export type NormalizedCrop = { x: number; y: number; width: number; height: number };

export function insetCardCrop(crop: Crop, widthMm: number, heightMm: number, marginMm: number): Crop {
  const horizontalInset = marginMm / widthMm;
  const verticalInset = marginMm / heightMm;
  return {
    x: crop.x + crop.width * horizontalInset,
    y: crop.y + crop.height * verticalInset,
    width: crop.width * (1 - horizontalInset * 2),
    height: crop.height * (1 - verticalInset * 2),
  };
}

export async function orientA4CapturePortrait(dataUrl: string): Promise<string> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  if (image.naturalHeight >= image.naturalWidth) return dataUrl;
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalHeight;
  canvas.height = image.naturalWidth;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not orient the A4 capture vertically.');
  context.translate(canvas.width, 0);
  context.rotate(Math.PI / 2);
  context.drawImage(image, 0, 0);
  return canvas.toDataURL('image/png');
}

function luminance(red: number, green: number, blue: number) {
  return (red * 299 + green * 587 + blue * 114) / 1000;
}

function isNonWhitePixel(red: number, green: number, blue: number, backgroundLuminance: number) {
  const brightness = luminance(red, green, blue);
  const colorSpread = Math.max(red, green, blue) - Math.min(red, green, blue);
  return backgroundLuminance - brightness > 8 || (colorSpread > 20 && brightness < backgroundLuminance + 8);
}

function expandToAspectRatio(bounds: { left: number; top: number; right: number; bottom: number }, width: number, height: number, aspectRatio: number) {
  let cropWidth = bounds.right - bounds.left;
  let cropHeight = bounds.bottom - bounds.top;
  const centerX = (bounds.left + bounds.right) / 2;
  const centerY = (bounds.top + bounds.bottom) / 2;
  if (cropWidth / cropHeight > aspectRatio) {
    cropHeight = cropWidth / aspectRatio;
  } else {
    cropWidth = cropHeight * aspectRatio;
  }
  if (cropWidth > width || cropHeight > height) {
    const scale = Math.min(width / cropWidth, height / cropHeight);
    cropWidth *= scale;
    cropHeight *= scale;
  }
  const left = Math.max(0, Math.min(width - cropWidth, centerX - cropWidth / 2));
  const top = Math.max(0, Math.min(height - cropHeight, centerY - cropHeight / 2));
  return { left, top, right: left + cropWidth, bottom: top + cropHeight };
}

export function findBrightDocumentCrop(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  minimumColorSpread = 0,
  preserveTopEdge = false,
): Crop | null {
  if (width < 3 || height < 3 || pixels.length < width * height * 4) return null;

  const left = 0;
  const top = 0;
  const right = width;
  const bottom = height;
  const regionWidth = right - left;
  const regionHeight = bottom - top;
  if (regionWidth < 3 || regionHeight < 3) return null;

  const backgroundSamples: number[] = [];
  const borderX = Math.max(1, Math.round(regionWidth * 0.1));
  const borderY = Math.max(1, Math.round(regionHeight * 0.1));
  const sampleStep = Math.max(1, Math.floor(Math.min(width, height) / 100));
  for (let y = top; y < bottom; y += sampleStep) {
    for (let x = left; x < right; x += sampleStep) {
      if (x >= left + borderX && x < right - borderX && y >= top + borderY && y < bottom - borderY) continue;
      const index = (y * width + x) * 4;
      backgroundSamples.push(luminance(pixels[index], pixels[index + 1], pixels[index + 2]));
    }
  }
  if (!backgroundSamples.length) return null;
  backgroundSamples.sort((a, b) => a - b);
  const foregroundThreshold = minimumColorSpread > 0
    ? Math.max(70, Math.min(140, backgroundSamples[Math.floor(backgroundSamples.length * 0.1)] + 35))
    : Math.max(58, backgroundSamples[Math.floor(backgroundSamples.length * 0.4)] + 32);

  const mask = new Uint8Array(regionWidth * regionHeight);
  for (let regionY = 0; regionY < regionHeight; regionY += 1) {
    const rowStart = (top + regionY) * width + left;
    for (let regionX = 0; regionX < regionWidth; regionX += 1) {
      const index = (rowStart + regionX) * 4;
      const brightness = luminance(pixels[index], pixels[index + 1], pixels[index + 2]);
      const colorSpread = Math.max(pixels[index], pixels[index + 1], pixels[index + 2])
        - Math.min(pixels[index], pixels[index + 1], pixels[index + 2]);
      if (brightness >= foregroundThreshold && brightness < 252 && colorSpread >= minimumColorSpread) {
        mask[regionY * regionWidth + regionX] = 1;
      }
    }
  }

  const bridgeRadius = minimumColorSpread > 0
    ? 0
    : Math.max(1, Math.round(Math.min(regionWidth, regionHeight) * 0.0015));
  const connectedMask = new Uint8Array(mask.length);
  for (let regionY = 0; regionY < regionHeight; regionY += 1) {
    for (let regionX = 0; regionX < regionWidth; regionX += 1) {
      if (!mask[regionY * regionWidth + regionX]) continue;
      for (let neighborY = Math.max(0, regionY - bridgeRadius); neighborY <= Math.min(regionHeight - 1, regionY + bridgeRadius); neighborY += 1) {
        const rowStart = neighborY * regionWidth;
        const startX = Math.max(0, regionX - bridgeRadius);
        const endX = Math.min(regionWidth - 1, regionX + bridgeRadius);
        connectedMask.fill(1, rowStart + startX, rowStart + endX + 1);
      }
    }
  }

  const visited = new Uint8Array(connectedMask.length);
  const queue = new Int32Array(connectedMask.length);
  const minimumArea = Math.max(24, Math.round(regionWidth * regionHeight * 0.015));
  const frameMarginX = Math.max(2, Math.round(regionWidth * 0.02));
  const frameMarginY = Math.max(2, Math.round(regionHeight * 0.02));
  const maximumCardAspectRatio = preserveTopEdge ? 6 : 2.4;
  let documentBounds: {
    area: number;
    left: number;
    top: number;
    right: number;
    bottom: number;
    touchesFrame: boolean;
  } | null = null;
  let documentScore = 0;
  for (let start = 0; start < mask.length; start += 1) {
    if (!connectedMask[start] || visited[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;
    let componentLeft = regionWidth;
    let componentTop = regionHeight;
    let componentRight = -1;
    let componentBottom = -1;
    while (head < tail) {
      const position = queue[head++];
      const componentX = position % regionWidth;
      const componentY = Math.floor(position / regionWidth);
      componentLeft = Math.min(componentLeft, componentX);
      componentTop = Math.min(componentTop, componentY);
      componentRight = Math.max(componentRight, componentX);
      componentBottom = Math.max(componentBottom, componentY);
      for (let neighborY = Math.max(0, componentY - 1); neighborY <= Math.min(regionHeight - 1, componentY + 1); neighborY += 1) {
        const rowStart = neighborY * regionWidth;
        for (let neighborX = Math.max(0, componentX - 1); neighborX <= Math.min(regionWidth - 1, componentX + 1); neighborX += 1) {
          const neighbor = rowStart + neighborX;
          if (connectedMask[neighbor] && !visited[neighbor]) {
            visited[neighbor] = 1;
            queue[tail++] = neighbor;
          }
        }
      }
    }

    const componentWidth = componentRight - componentLeft + 1;
    const componentHeight = componentBottom - componentTop + 1;
    const componentFillRatio = tail / (componentWidth * componentHeight);
    const componentAspectRatio = componentWidth / componentHeight;
    const touchesFrame = componentLeft <= frameMarginX
      || componentTop <= frameMarginY
      || regionWidth - componentRight - 1 <= frameMarginX
      || regionHeight - componentBottom - 1 <= frameMarginY;
    const cardShaped = componentAspectRatio >= 1.05
      && componentAspectRatio <= maximumCardAspectRatio
      && componentWidth * componentHeight <= regionWidth * regionHeight * (preserveTopEdge ? 0.97 : 0.88);
    if (
      tail >= minimumArea
      && componentWidth >= regionWidth * 0.08
      && componentHeight >= regionHeight * 0.08
      && componentFillRatio >= 0.12
      && (!touchesFrame || minimumColorSpread > 0 || preserveTopEdge)
      && cardShaped
      && (!documentBounds || tail > documentScore)
    ) {
      documentBounds = {
        area: tail,
        left: componentLeft,
        top: componentTop,
        right: componentRight,
        bottom: componentBottom,
        touchesFrame,
      };
      documentScore = tail;
    }
  }

  if (!documentBounds) return null;
  const componentWidth = documentBounds.right - documentBounds.left + 1;
  const componentHeight = documentBounds.bottom - documentBounds.top + 1;
  const rowCoverage = new Uint32Array(componentHeight);
  const columnCoverage = new Uint32Array(componentWidth);
  for (let y = documentBounds.top; y <= documentBounds.bottom; y += 1) {
    for (let x = documentBounds.left; x <= documentBounds.right; x += 1) {
      if (!mask[y * regionWidth + x]) continue;
      rowCoverage[y - documentBounds.top] += 1;
      columnCoverage[x - documentBounds.left] += 1;
    }
  }
  const maximumRowCoverage = Math.max(...rowCoverage);
  const maximumColumnCoverage = Math.max(...columnCoverage);
  const minimumTopCoverage = Math.max(
    2,
    Math.round(maximumRowCoverage * (preserveTopEdge ? 0.12 : minimumColorSpread > 0 ? 0.5 : 0.3)),
  );
  const minimumBottomCoverage = Math.max(
    2,
    Math.round(maximumRowCoverage * (minimumColorSpread > 0 ? 0.5 : 0.3)),
  );
  const componentTouchesLeft = documentBounds.left <= frameMarginX;
  const componentTouchesRight = regionWidth - documentBounds.right - 1 <= frameMarginX;
  const defaultColumnCoverageRatio = minimumColorSpread > 0 ? 0.5 : 0.32;
  const minimumLeftCoverage = Math.max(
    2,
    Math.round(maximumColumnCoverage * (
      minimumColorSpread > 0 && documentBounds.touchesFrame && !componentTouchesLeft
        ? 0.2
        : defaultColumnCoverageRatio
    )),
  );
  const minimumRightCoverage = Math.max(
    2,
    Math.round(maximumColumnCoverage * (
      minimumColorSpread > 0 && documentBounds.touchesFrame && !componentTouchesRight
        ? 0.2
        : defaultColumnCoverageRatio
    )),
  );
  let componentTop = 0;
  while (componentTop < componentHeight && rowCoverage[componentTop] < minimumTopCoverage) componentTop += 1;
  let componentBottom = componentHeight - 1;
  while (componentBottom > componentTop && rowCoverage[componentBottom] < minimumBottomCoverage) componentBottom -= 1;
  let componentLeft = 0;
  while (componentLeft < componentWidth && columnCoverage[componentLeft] < minimumLeftCoverage) componentLeft += 1;
  let componentRight = componentWidth - 1;
  while (componentRight > componentLeft && columnCoverage[componentRight] < minimumRightCoverage) componentRight -= 1;
  const cropLeft = Math.max(left, left + documentBounds.left + componentLeft);
  const cropTop = Math.max(top, top + documentBounds.top + componentTop);
  const cropRight = Math.min(right, left + documentBounds.left + componentRight + 1);
  const cropBottom = Math.min(bottom, top + documentBounds.top + componentBottom + 1);
  if (
    minimumColorSpread > 0
    && (
      cropLeft <= frameMarginX
      || cropTop <= frameMarginY
      || width - cropRight <= frameMarginX
      || height - cropBottom <= frameMarginY
    )
  ) return null;
  return {
    x: cropLeft / width,
    y: cropTop / height,
    width: (cropRight - cropLeft) / width,
    height: (cropBottom - cropTop) / height,
  };
}

export function findDarkBackgroundTrim(pixels: Uint8ClampedArray, width: number, height: number): Crop {
  const fullCrop = { x: 0, y: 0, width: 1, height: 1 };
  if (width < 3 || height < 3 || pixels.length < width * height * 4) return fullCrop;

  let left = 0;
  let top = 0;
  let right = width;
  let bottom = height;
  const maxTrimX = Math.floor(width * 0.12);
  const maxTrimY = Math.floor(height * 0.12);
  const minimumWidth = Math.ceil(width * 0.75);
  const minimumHeight = Math.ceil(height * 0.75);
  const darkPixelThreshold = 72;
  const darkCoverageThreshold = 0.55;

  const rowHasDarkBackground = (y: number) => {
    let darkPixels = 0;
    for (let x = left; x < right; x += 1) {
      const index = (y * width + x) * 4;
      if (luminance(pixels[index], pixels[index + 1], pixels[index + 2]) <= darkPixelThreshold) darkPixels += 1;
    }
    return darkPixels / (right - left) >= darkCoverageThreshold;
  };
  const columnHasDarkBackground = (x: number) => {
    let darkPixels = 0;
    for (let y = top; y < bottom; y += 1) {
      const index = (y * width + x) * 4;
      if (luminance(pixels[index], pixels[index + 1], pixels[index + 2]) <= darkPixelThreshold) darkPixels += 1;
    }
    return darkPixels / (bottom - top) >= darkCoverageThreshold;
  };

  while (top < maxTrimY && bottom - top > minimumHeight && rowHasDarkBackground(top)) top += 1;
  while (height - bottom < maxTrimY && bottom - top > minimumHeight && rowHasDarkBackground(bottom - 1)) bottom -= 1;
  while (left < maxTrimX && right - left > minimumWidth && columnHasDarkBackground(left)) left += 1;
  while (width - right < maxTrimX && right - left > minimumWidth && columnHasDarkBackground(right - 1)) right -= 1;

  if (left === 0 && top === 0 && right === width && bottom === height) return fullCrop;
  return {
    x: left / width,
    y: top / height,
    width: (right - left) / width,
    height: (bottom - top) / height,
  };
}

export function findDocumentCrop(pixels: Uint8ClampedArray, width: number, height: number, aspectRatio?: number): Crop | null {
  if (width < 3 || height < 3 || pixels.length < width * height * 4) return null;
  const rowCounts = new Uint32Array(height);
  const columnCounts = new Uint32Array(width);
  const backgroundSamples: number[] = [];
  const sampleStep = Math.max(1, Math.floor(Math.min(width, height) / 80));
  for (let x = 0; x < width; x += sampleStep) {
    for (const y of [0, height - 1]) {
      const index = (y * width + x) * 4;
      backgroundSamples.push(luminance(pixels[index], pixels[index + 1], pixels[index + 2]));
    }
  }
  for (let y = sampleStep; y < height - 1; y += sampleStep) {
    for (const x of [0, width - 1]) {
      const index = (y * width + x) * 4;
      backgroundSamples.push(luminance(pixels[index], pixels[index + 1], pixels[index + 2]));
    }
  }
  backgroundSamples.sort((a, b) => a - b);
  const backgroundLuminance = backgroundSamples[Math.floor(backgroundSamples.length / 2)];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      if (isNonWhitePixel(pixels[index], pixels[index + 1], pixels[index + 2], backgroundLuminance)) {
        rowCounts[y] += 1;
        columnCounts[x] += 1;
      }
    }
  }
  const minimumRowPixels = Math.max(2, Math.round(width * 0.002));
  const minimumColumnPixels = Math.max(2, Math.round(height * 0.002));
  let top = rowCounts.findIndex((count) => count >= minimumRowPixels);
  let bottom = rowCounts.length - 1;
  while (bottom >= 0 && rowCounts[bottom] < minimumRowPixels) bottom -= 1;
  let left = columnCounts.findIndex((count) => count >= minimumColumnPixels);
  let right = columnCounts.length - 1;
  while (right >= 0 && columnCounts[right] < minimumColumnPixels) right -= 1;
  if (top < 0 || left < 0 || bottom <= top || right <= left) return null;

  const marginX = Math.max(2, Math.round(width * 0.008));
  const marginY = Math.max(2, Math.round(height * 0.008));
  const bounds = {
    left: Math.max(0, left - marginX),
    top: Math.max(0, top - marginY),
    right: Math.min(width, right + marginX + 1),
    bottom: Math.min(height, bottom + marginY + 1),
  };
  const cropBounds = aspectRatio
    ? expandToAspectRatio(bounds, width, height, aspectRatio)
    : bounds;
  if (cropBounds.right - cropBounds.left < width * 0.04 || cropBounds.bottom - cropBounds.top < height * 0.04) return null;
  return {
    x: cropBounds.left / width,
    y: cropBounds.top / height,
    width: (cropBounds.right - cropBounds.left) / width,
    height: (cropBounds.bottom - cropBounds.top) / height,
  };
}

function isPlausibleCardCrop(crop: Crop | null, width: number, height: number, allowWideCard = false): crop is Crop {
  if (!crop) return false;
  const aspectRatio = (crop.width * width) / (crop.height * height);
  return aspectRatio >= 1.05
    && aspectRatio <= (allowWideCard ? 6 : 2.4)
    && crop.width * crop.height <= (allowWideCard ? 0.97 : 0.88);
}

export function selectReferenceCardCrop(referenceCrop: Crop | null, cardCrop: Crop | null): Crop | null {
  if (!referenceCrop) return cardCrop;
  if (!cardCrop) return referenceCrop;
  const left = Math.max(referenceCrop.x, cardCrop.x);
  const top = Math.max(referenceCrop.y, cardCrop.y);
  const right = Math.min(referenceCrop.x + referenceCrop.width, cardCrop.x + cardCrop.width);
  const bottom = Math.min(referenceCrop.y + referenceCrop.height, cardCrop.y + cardCrop.height);
  const overlap = Math.max(0, right - left) * Math.max(0, bottom - top);
  const referenceArea = referenceCrop.width * referenceCrop.height;
  const cardArea = cardCrop.width * cardCrop.height;
  const smallerArea = Math.min(referenceArea, cardArea);
  const largerArea = Math.max(referenceArea, cardArea);
  if (overlap < smallerArea * 0.95 || largerArea > smallerArea * 4) return null;
  return referenceArea >= cardArea ? referenceCrop : cardCrop;
}

export function findLargeCardSurfaceCrop(pixels: Uint8ClampedArray, width: number, height: number): Crop | null {
  if (width < 3 || height < 3 || pixels.length < width * height * 4) return null;

  const borderSamples: number[] = [];
  const borderX = Math.max(1, Math.round(width * 0.04));
  const borderY = Math.max(1, Math.round(height * 0.04));
  const sampleStep = Math.max(1, Math.floor(Math.min(width, height) / 100));
  for (let y = 0; y < height; y += sampleStep) {
    for (let x = 0; x < width; x += sampleStep) {
      if (x >= borderX && x < width - borderX && y >= borderY && y < height - borderY) continue;
      const index = (y * width + x) * 4;
      borderSamples.push(luminance(pixels[index], pixels[index + 1], pixels[index + 2]));
    }
  }
  if (!borderSamples.length) return null;
  borderSamples.sort((first, second) => first - second);
  const surfaceThreshold = Math.max(105, Math.min(190, borderSamples[Math.floor(borderSamples.length / 2)] + 60));
  const brightPixels = new Uint8Array(width * height);
  const rowCoverage = new Uint32Array(height);
  const columnCoverage = new Uint32Array(width);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const red = pixels[index];
      const green = pixels[index + 1];
      const blue = pixels[index + 2];
      const brightness = luminance(red, green, blue);
      const colorSpread = Math.max(red, green, blue) - Math.min(red, green, blue);
      if (brightness < surfaceThreshold && !(brightness > 52 && colorSpread > 28)) continue;
      brightPixels[y * width + x] = 1;
      rowCoverage[y] += 1;
    }
  }

  const rowSmoothingRadius = Math.max(1, Math.round(height * 0.002));
  const rowThreshold = Math.max(0.3, Math.min(0.55, width * 0.0004));
  let bestTop = -1;
  let bestBottom = -1;
  let runTop = -1;
  for (let y = 0; y <= height; y += 1) {
    let coverage = 0;
    for (let neighbor = Math.max(0, y - rowSmoothingRadius); neighbor <= Math.min(height - 1, y + rowSmoothingRadius); neighbor += 1) {
      coverage += rowCoverage[neighbor];
    }
    const smoothedCoverage = coverage / (Math.min(height - 1, y + rowSmoothingRadius) - Math.max(0, y - rowSmoothingRadius) + 1) / width;
    if (y < height && smoothedCoverage >= rowThreshold) {
      if (runTop < 0) runTop = y;
    } else if (runTop >= 0) {
      if (y - runTop > bestBottom - bestTop) {
        bestTop = runTop;
        bestBottom = y;
      }
      runTop = -1;
    }
  }
  if (bestTop < 0 || bestBottom - bestTop < height * 0.08) return null;

  for (let y = bestTop; y < bestBottom; y += 1) {
    const rowStart = y * width;
    for (let x = 0; x < width; x += 1) columnCoverage[x] += brightPixels[rowStart + x];
  }
  const columnSmoothingRadius = Math.max(1, Math.round(width * 0.002));
  const columnThreshold = Math.max(0.3, Math.min(0.55, (bestBottom - bestTop) * 0.0004));
  let bestLeft = -1;
  let bestRight = -1;
  runTop = -1;
  for (let x = 0; x <= width; x += 1) {
    let coverage = 0;
    for (let neighbor = Math.max(0, x - columnSmoothingRadius); neighbor <= Math.min(width - 1, x + columnSmoothingRadius); neighbor += 1) {
      coverage += columnCoverage[neighbor];
    }
    const smoothedCoverage = coverage / (Math.min(width - 1, x + columnSmoothingRadius) - Math.max(0, x - columnSmoothingRadius) + 1) / (bestBottom - bestTop);
    if (x < width && smoothedCoverage >= columnThreshold) {
      if (runTop < 0) runTop = x;
    } else if (runTop >= 0) {
      if (x - runTop > bestRight - bestLeft) {
        bestLeft = runTop;
        bestRight = x;
      }
      runTop = -1;
    }
  }
  if (bestLeft < 0 || bestRight - bestLeft < width * 0.12) return null;

  const marginX = (bestRight - bestLeft) * 0.002;
  const marginY = (bestBottom - bestTop) * 0.002;
  const crop = {
    x: Math.max(0, bestLeft - marginX) / width,
    y: Math.max(0, bestTop - marginY) / height,
    width: (Math.min(width, bestRight + marginX) - Math.max(0, bestLeft - marginX)) / width,
    height: (Math.min(height, bestBottom + marginY) - Math.max(0, bestTop - marginY)) / height,
  };
  return isPlausibleCardCrop(crop, width, height, true) ? crop : null;
}

export function findLargeIdCaptureCrop(referencePixels: Uint8ClampedArray, width: number, height: number): Crop | null {
  if (width < 3 || height < 3 || referencePixels.length < width * height * 4) return null;

  const rowCoverage = new Uint32Array(height);
  const isGuidePixel = (index: number) => {
    const red = referencePixels[index];
    const green = referencePixels[index + 1];
    const blue = referencePixels[index + 2];
    return luminance(red, green, blue) > 190 && Math.max(red, green, blue) - Math.min(red, green, blue) < 55;
  };
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      if (isGuidePixel(rowStart + x * 4)) rowCoverage[y] += 1;
    }
  }

  const minimumLineWidth = width * 0.4;
  const horizontalBands: { top: number; bottom: number }[] = [];
  let bandTop = -1;
  for (let y = 0; y <= height; y += 1) {
    if (y < height && rowCoverage[y] >= minimumLineWidth) {
      if (bandTop < 0) bandTop = y;
    } else if (bandTop >= 0) {
      horizontalBands.push({ top: bandTop, bottom: y });
      bandTop = -1;
    }
  }

  const minimumGuideHeight = height * 0.35;
  let guideTop: number | null = null;
  let guideBottom: number | null = null;
  let largestGuideHeight = 0;
  for (let first = 0; first < horizontalBands.length; first += 1) {
    for (let second = first + 1; second < horizontalBands.length; second += 1) {
      const top = horizontalBands[first].top;
      const bottom = horizontalBands[second].bottom;
      const guideHeight = bottom - top;
      if (guideHeight > largestGuideHeight && guideHeight >= minimumGuideHeight) {
        guideTop = top;
        guideBottom = bottom;
        largestGuideHeight = guideHeight;
      }
    }
  }
  if (guideTop === null || guideBottom === null) return null;

  const topBand = horizontalBands.find((band) => band.top === guideTop);
  const bottomBand = horizontalBands.find((band) => band.bottom === guideBottom);
  if (!topBand || !bottomBand) return null;
  const columnCoverage = new Uint32Array(width);
  for (const band of [topBand, bottomBand]) {
    for (let y = band.top; y < band.bottom; y += 1) {
      const rowStart = y * width * 4;
      for (let x = 0; x < width; x += 1) {
        if (isGuidePixel(rowStart + x * 4)) columnCoverage[x] += 1;
      }
    }
  }
  const minimumLineHeight = Math.max(1, Math.floor(Math.min(topBand.bottom - topBand.top, bottomBand.bottom - bottomBand.top) / 2));
  const edgeMargin = Math.ceil(width * 0.03);
  let guideLeft = -1;
  let guideRight = -1;
  for (let x = edgeMargin; x < width - edgeMargin; x += 1) {
    if (columnCoverage[x] < minimumLineHeight) continue;
    if (guideLeft < 0) guideLeft = x;
    guideRight = x + 1;
  }
  if (guideLeft < 0 || guideRight <= guideLeft || guideRight - guideLeft < width * 0.3) return null;

  const guideWidth = guideRight - guideLeft;
  const guideHeight = guideBottom - guideTop;
  const targetWidth = guideWidth
    * (scanConfig.largeIdWidthMm + scanConfig.largeIdCropMarginMm * 2)
    / scanConfig.scannerGuideWidthMm;
  const targetHeight = guideHeight
    * (scanConfig.largeIdHeightMm + scanConfig.largeIdCropMarginMm * 2)
    / scanConfig.scannerGuideHeightMm;
  const centerX = (guideLeft + guideRight) / 2;
  const centerY = (guideTop + guideBottom) / 2;
  const cropLeft = Math.max(0, centerX - targetWidth / 2);
  const cropTop = Math.max(0, centerY - targetHeight / 2);
  const cropRight = Math.min(width, centerX + targetWidth / 2);
  const cropBottom = Math.min(height, centerY + targetHeight / 2);
  if (cropRight - cropLeft < width * 0.5 || cropBottom - cropTop < height * 0.2) return null;
  return {
    x: cropLeft / width,
    y: cropTop / height,
    width: (cropRight - cropLeft) / width,
    height: (cropBottom - cropTop) / height,
  };
}

export function findCardDocumentCrop(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  preserveTopEdge = false,
): Crop | null {
  if (preserveTopEdge) {
    const neutralCardCrop = findBrightDocumentCrop(pixels, width, height, 0, true);
    if (isPlausibleCardCrop(neutralCardCrop, width, height, true)) return neutralCardCrop;
    const brightCrop = findBrightDocumentCrop(pixels, width, height, 10, true);
    if (isPlausibleCardCrop(brightCrop, width, height, true)) return brightCrop;
    const documentCrop = findDocumentCrop(pixels, width, height);
    return isPlausibleCardCrop(documentCrop, width, height, true) ? documentCrop : null;
  }
  const brightCrop = findBrightDocumentCrop(pixels, width, height, 10);
  if (isPlausibleCardCrop(brightCrop, width, height)) return brightCrop;
  const fallbackCrop = findBrightDocumentCrop(pixels, width, height)
    || findDocumentCrop(pixels, width, height);
  return isPlausibleCardCrop(fallbackCrop, width, height) ? fallbackCrop : null;
}

export function refineCardDocumentCrop(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  candidate: Crop,
  preserveTopEdge = false,
): Crop | null {
  const left = Math.max(0, Math.floor(candidate.x * width));
  const top = Math.max(0, Math.floor(candidate.y * height));
  const right = Math.min(width, Math.ceil((candidate.x + candidate.width) * width));
  const bottom = Math.min(height, Math.ceil((candidate.y + candidate.height) * height));
  const cropWidth = right - left;
  const cropHeight = bottom - top;
  if (cropWidth < 3 || cropHeight < 3) return null;

  const cropPixels = new Uint8ClampedArray(cropWidth * cropHeight * 4);
  for (let y = 0; y < cropHeight; y += 1) {
    const sourceStart = ((top + y) * width + left) * 4;
    cropPixels.set(
      pixels.subarray(sourceStart, sourceStart + cropWidth * 4),
      y * cropWidth * 4,
    );
  }
  const insideCrop = preserveTopEdge
    ? findCardDocumentCrop(cropPixels, cropWidth, cropHeight, true)
    : findBrightDocumentCrop(cropPixels, cropWidth, cropHeight, 10);
  if (!isPlausibleCardCrop(insideCrop, cropWidth, cropHeight, preserveTopEdge)) return null;
  const areaRatio = insideCrop.width * insideCrop.height;
  if (areaRatio < 0.04 || areaRatio > 0.92) return null;

  return {
    x: (left + insideCrop.x * cropWidth) / width,
    y: (top + insideCrop.y * cropHeight) / height,
    width: insideCrop.width * cropWidth / width,
    height: insideCrop.height * cropHeight / height,
  };
}

export function findReferenceDocumentCrop(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  referencePixels: Uint8ClampedArray,
  referenceWidth: number,
  referenceHeight: number,
): Crop | null {
  if (
    width < 3 || height < 3 || referenceWidth < 3 || referenceHeight < 3
    || pixels.length < width * height * 4
    || referencePixels.length < referenceWidth * referenceHeight * 4
  ) return null;

  const left = 0;
  const top = 0;
  const right = width;
  const bottom = height;
  const regionWidth = right - left;
  const regionHeight = bottom - top;
  if (regionWidth < 3 || regionHeight < 3) return null;

  const backgroundDifferences: number[] = [];
  const sampleStep = Math.max(1, Math.floor(Math.min(width, height) / 100));
  const backgroundBorderX = Math.max(1, Math.round(width * 0.06));
  const backgroundBorderY = Math.max(1, Math.round(height * 0.06));
  for (let y = 0; y < height; y += sampleStep) {
    for (let x = 0; x < width; x += sampleStep) {
      if (
        x >= backgroundBorderX
        && x < width - backgroundBorderX
        && y >= backgroundBorderY
        && y < height - backgroundBorderY
      ) continue;
      const currentIndex = (y * width + x) * 4;
      const referenceX = Math.min(referenceWidth - 1, Math.floor((x / width) * referenceWidth));
      const referenceY = Math.min(referenceHeight - 1, Math.floor((y / height) * referenceHeight));
      const referenceIndex = (referenceY * referenceWidth + referenceX) * 4;
      backgroundDifferences.push(
        luminance(pixels[currentIndex], pixels[currentIndex + 1], pixels[currentIndex + 2])
        - luminance(referencePixels[referenceIndex], referencePixels[referenceIndex + 1], referencePixels[referenceIndex + 2]),
      );
    }
  }
  if (!backgroundDifferences.length) return null;
  backgroundDifferences.sort((a, b) => a - b);
  const backgroundOffset = backgroundDifferences[Math.floor(backgroundDifferences.length / 2)];
  const backgroundNoise = backgroundDifferences
    .map((difference) => Math.abs(difference - backgroundOffset))
    .sort((first, second) => first - second)[Math.floor(backgroundDifferences.length / 2)];
  const differenceThreshold = Math.max(18, Math.min(52, backgroundNoise * 3));

  const differences = new Float32Array(regionWidth * regionHeight);
  for (let regionY = 0; regionY < regionHeight; regionY += 1) {
    const y = top + regionY;
    const referenceY = Math.min(referenceHeight - 1, Math.floor((y / height) * referenceHeight));
    for (let regionX = 0; regionX < regionWidth; regionX += 1) {
      const x = left + regionX;
      const currentIndex = (y * width + x) * 4;
      const referenceX = Math.min(referenceWidth - 1, Math.floor((x / width) * referenceWidth));
      const referenceIndex = (referenceY * referenceWidth + referenceX) * 4;
      differences[regionY * regionWidth + regionX] = luminance(pixels[currentIndex], pixels[currentIndex + 1], pixels[currentIndex + 2])
        - luminance(referencePixels[referenceIndex], referencePixels[referenceIndex + 1], referencePixels[referenceIndex + 2])
        - backgroundOffset;
    }
  }

  const mask = new Uint8Array(differences.length);
  for (let regionY = 0; regionY < regionHeight; regionY += 1) {
    for (let regionX = 0; regionX < regionWidth; regionX += 1) {
      let sum = 0;
      let count = 0;
      for (let neighborY = Math.max(0, regionY - 1); neighborY <= Math.min(regionHeight - 1, regionY + 1); neighborY += 1) {
        const rowStart = neighborY * regionWidth;
        for (let neighborX = Math.max(0, regionX - 1); neighborX <= Math.min(regionWidth - 1, regionX + 1); neighborX += 1) {
          sum += differences[rowStart + neighborX];
          count += 1;
        }
      }
      if (Math.abs(sum / count) > differenceThreshold) mask[regionY * regionWidth + regionX] = 1;
    }
  }

  const visited = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  const minimumArea = Math.max(24, Math.round(regionWidth * regionHeight * 0.003));
  let largestComponent: { area: number; left: number; top: number; right: number; bottom: number } | null = null;
  let largestComponentPixels = new Int32Array();
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || visited[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;
    let componentLeft = regionWidth;
    let componentTop = regionHeight;
    let componentRight = -1;
    let componentBottom = -1;
    while (head < tail) {
      const position = queue[head++];
      const componentX = position % regionWidth;
      const componentY = Math.floor(position / regionWidth);
      componentLeft = Math.min(componentLeft, componentX);
      componentTop = Math.min(componentTop, componentY);
      componentRight = Math.max(componentRight, componentX);
      componentBottom = Math.max(componentBottom, componentY);
      for (let neighborY = Math.max(0, componentY - 1); neighborY <= Math.min(regionHeight - 1, componentY + 1); neighborY += 1) {
        const rowStart = neighborY * regionWidth;
        for (let neighborX = Math.max(0, componentX - 1); neighborX <= Math.min(regionWidth - 1, componentX + 1); neighborX += 1) {
          const neighbor = rowStart + neighborX;
          if (mask[neighbor] && !visited[neighbor]) {
            visited[neighbor] = 1;
            queue[tail++] = neighbor;
          }
        }
      }
    }
    if (tail >= minimumArea && (!largestComponent || tail > largestComponent.area)) {
      largestComponent = {
        area: tail,
        left: componentLeft,
        top: componentTop,
        right: componentRight,
        bottom: componentBottom,
      };
      largestComponentPixels = queue.slice(0, tail);
    }
  }

  if (!largestComponent) return null;
  const componentRows = new Uint32Array(regionHeight);
  const componentColumns = new Uint32Array(regionWidth);
  for (const position of largestComponentPixels) {
    componentRows[Math.floor(position / regionWidth)] += 1;
    componentColumns[position % regionWidth] += 1;
  }
  const minimumRowCoverage = Math.max(3, Math.round(Math.max(...componentRows) * 0.12));
  const minimumColumnCoverage = Math.max(3, Math.round(Math.max(...componentColumns) * 0.12));
  let componentTop = 0;
  while (componentTop < regionHeight && componentRows[componentTop] < minimumRowCoverage) componentTop += 1;
  let componentBottom = regionHeight - 1;
  while (componentBottom > componentTop && componentRows[componentBottom] < minimumRowCoverage) componentBottom -= 1;
  let componentLeft = 0;
  while (componentLeft < regionWidth && componentColumns[componentLeft] < minimumColumnCoverage) componentLeft += 1;
  let componentRight = regionWidth - 1;
  while (componentRight > componentLeft && componentColumns[componentRight] < minimumColumnCoverage) componentRight -= 1;
  const detectedWidth = componentRight - componentLeft + 1;
  const detectedHeight = componentBottom - componentTop + 1;
  if (detectedWidth < regionWidth * 0.04 || detectedHeight < regionHeight * 0.04) return null;

  const detectedLeft = left + componentLeft;
  const detectedTop = top + componentTop;
  const detectedRight = left + componentRight;
  const detectedBottom = top + componentBottom;
  if (detectedRight <= detectedLeft || detectedBottom <= detectedTop) return null;
  const bounds = {
    left: Math.max(0, detectedLeft),
    top: Math.max(0, detectedTop),
    right: Math.min(width, detectedRight + 1),
    bottom: Math.min(height, detectedBottom + 1),
  };
  return {
    x: bounds.left / width,
    y: bounds.top / height,
    width: (bounds.right - bounds.left) / width,
    height: (bounds.bottom - bounds.top) / height,
  };
}

function estimateReferenceBackgroundOffset(
  pixels: Uint8ClampedArray,
  referencePixels: Uint8ClampedArray,
  width: number,
  height: number,
  documentCrop: Crop,
) {
  const left = documentCrop.x * width;
  const top = documentCrop.y * height;
  const right = (documentCrop.x + documentCrop.width) * width;
  const bottom = (documentCrop.y + documentCrop.height) * height;
  const sampleStep = Math.max(1, Math.floor(Math.min(width, height) / 100));
  const differences: number[] = [];
  for (let y = 0; y < height; y += sampleStep) {
    for (let x = 0; x < width; x += sampleStep) {
      if (x >= left && x < right && y >= top && y < bottom) continue;
      const index = (y * width + x) * 4;
      differences.push(
        luminance(pixels[index], pixels[index + 1], pixels[index + 2])
        - luminance(referencePixels[index], referencePixels[index + 1], referencePixels[index + 2]),
      );
    }
  }
  if (!differences.length) return 0;
  differences.sort((first, second) => first - second);
  return differences[Math.floor(differences.length / 2)];
}

export function findReferenceBackgroundTrim(
  pixels: Uint8ClampedArray,
  referencePixels: Uint8ClampedArray,
  width: number,
  height: number,
  backgroundOffset = 0,
): Crop {
  const fullCrop = { x: 0, y: 0, width: 1, height: 1 };
  if (width < 3 || height < 3 || pixels.length < width * height * 4 || referencePixels.length < width * height * 4) return fullCrop;

  const maxTrimX = Math.floor(width * 0.14);
  const maxTrimY = Math.floor(height * 0.14);
  const minimumWidth = Math.ceil(width * 0.72);
  const minimumHeight = Math.ceil(height * 0.72);
  const differenceThreshold = 34;
  const minimumBackgroundMatch = 0.72;
  let left = 0;
  let top = 0;
  let right = width;
  let bottom = height;

  const rowMatchesReference = (y: number) => {
    let matches = 0;
    for (let x = left; x < right; x += 1) {
      const index = (y * width + x) * 4;
      const difference = luminance(pixels[index], pixels[index + 1], pixels[index + 2])
        - luminance(referencePixels[index], referencePixels[index + 1], referencePixels[index + 2])
        - backgroundOffset;
      if (Math.abs(difference) <= differenceThreshold) matches += 1;
    }
    return matches / (right - left) >= minimumBackgroundMatch;
  };
  const columnMatchesReference = (x: number) => {
    let matches = 0;
    for (let y = top; y < bottom; y += 1) {
      const index = (y * width + x) * 4;
      const difference = luminance(pixels[index], pixels[index + 1], pixels[index + 2])
        - luminance(referencePixels[index], referencePixels[index + 1], referencePixels[index + 2])
        - backgroundOffset;
      if (Math.abs(difference) <= differenceThreshold) matches += 1;
    }
    return matches / (bottom - top) >= minimumBackgroundMatch;
  };

  while (top < maxTrimY && bottom - top > minimumHeight && rowMatchesReference(top)) top += 1;
  while (height - bottom < maxTrimY && bottom - top > minimumHeight && rowMatchesReference(bottom - 1)) bottom -= 1;
  while (left < maxTrimX && right - left > minimumWidth && columnMatchesReference(left)) left += 1;
  while (width - right < maxTrimX && right - left > minimumWidth && columnMatchesReference(right - 1)) right -= 1;

  if (left === 0 && top === 0 && right === width && bottom === height) return fullCrop;
  return {
    x: left / width,
    y: top / height,
    width: (right - left) / width,
    height: (bottom - top) / height,
  };
}

export async function cropDocumentFromImage(
  dataUrl: string,
  aspectRatio?: number,
  referenceImageUrl?: string,
  preferCardBounds = false,
  preserveCardTopEdge = false,
  cardCropMarginMm = 0,
): Promise<string | null> {
  if (aspectRatio) {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const margin = scanConfig.a4TrimMarginMm;
    let left = image.naturalWidth * margin / 210;
    let right = image.naturalWidth - left;
    let top = image.naturalHeight * margin / 297;
    let bottom = image.naturalHeight - top;
    const targetAspect = (210 - margin * 2) / (297 - margin * 2);
    const cropWidth = right - left;
    const cropHeight = bottom - top;
    if (cropWidth / cropHeight > targetAspect) {
      const targetWidth = cropHeight * targetAspect;
      left += (cropWidth - targetWidth) / 2;
      right = left + targetWidth;
    } else {
      const targetHeight = cropWidth / targetAspect;
      top += (cropHeight - targetHeight) / 2;
      bottom = top + targetHeight;
    }
    return cropImageToBounds(dataUrl, {
      x: left / image.naturalWidth,
      y: top / image.naturalHeight,
      width: (right - left) / image.naturalWidth,
      height: (bottom - top) / image.naturalHeight,
    });
  }

  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const scale = Math.min(1, 1000 / image.naturalWidth, 800 / image.naturalHeight);
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const analysisCanvas = document.createElement('canvas');
  analysisCanvas.width = width;
  analysisCanvas.height = height;
  const analysisContext = analysisCanvas.getContext('2d', { willReadFrequently: true });
  if (!analysisContext) throw new Error('Could not analyze the captured document image.');
  analysisContext.drawImage(image, 0, 0, width, height);
  const capturedPixels = analysisContext.getImageData(0, 0, width, height).data;
  let detectedCrop: Crop | null;
  let usedLargeCardCrop = false;
  let referenceImage: HTMLImageElement | null = null;
  let referencePixels: Uint8ClampedArray | null = null;
  if (referenceImageUrl) {
    referenceImage = new Image();
    referenceImage.src = referenceImageUrl;
    await referenceImage.decode();
    const referenceCanvas = document.createElement('canvas');
    referenceCanvas.width = width;
    referenceCanvas.height = height;
    const referenceContext = referenceCanvas.getContext('2d', { willReadFrequently: true });
    if (!referenceContext) throw new Error('Could not analyze the scanner-bed reference image.');
    referenceContext.drawImage(referenceImage, 0, 0, width, height);
    referencePixels = referenceContext.getImageData(0, 0, width, height).data;
    const referenceCrop = findReferenceDocumentCrop(
      capturedPixels,
      width,
      height,
      referencePixels,
      width,
      height,
    );
    if (preferCardBounds) {
      const calibratedCrop = preserveCardTopEdge ? findLargeIdCaptureCrop(referencePixels, width, height) : null;
      const surfaceCrop = preserveCardTopEdge ? findLargeCardSurfaceCrop(capturedPixels, width, height) : null;
      const cardCrop = findCardDocumentCrop(
        capturedPixels,
        width,
        height,
        preserveCardTopEdge,
      );
      const plausibleReferenceCrop = isPlausibleCardCrop(referenceCrop, width, height, preserveCardTopEdge);
      if (surfaceCrop) {
        detectedCrop = surfaceCrop;
        usedLargeCardCrop = true;
      } else if (preserveCardTopEdge && plausibleReferenceCrop) {
        detectedCrop = referenceCrop;
        usedLargeCardCrop = true;
      } else if (!preserveCardTopEdge && cardCropMarginMm > 0) {
        detectedCrop = selectReferenceCardCrop(plausibleReferenceCrop ? referenceCrop : null, cardCrop);
        usedLargeCardCrop = Boolean(detectedCrop);
      } else if (plausibleReferenceCrop) {
        detectedCrop = referenceCrop;
        usedLargeCardCrop = true;
      } else if (cardCrop) {
        detectedCrop = cardCrop;
        usedLargeCardCrop = true;
      } else {
        detectedCrop = calibratedCrop;
        usedLargeCardCrop = Boolean(calibratedCrop);
      }
    } else {
      const brightCrop = findBrightDocumentCrop(capturedPixels, width, height);
      detectedCrop = referenceCrop || brightCrop;
    }
  } else {
    const surfaceCrop = preferCardBounds && preserveCardTopEdge
      ? findLargeCardSurfaceCrop(capturedPixels, width, height)
      : null;
    detectedCrop = surfaceCrop
      || (preferCardBounds
        ? findCardDocumentCrop(capturedPixels, width, height, preserveCardTopEdge)
        : findDocumentCrop(capturedPixels, width, height, aspectRatio));
    usedLargeCardCrop = Boolean(surfaceCrop);
  }
  if (!detectedCrop) return null;
  if (preferCardBounds) {
    if (!usedLargeCardCrop && !preserveCardTopEdge) {
      const refinedCrop = refineCardDocumentCrop(
        capturedPixels,
        width,
        height,
        detectedCrop,
        preserveCardTopEdge,
      );
      detectedCrop = refinedCrop || detectedCrop;
    }
    if (!isPlausibleCardCrop(detectedCrop, width, height, preserveCardTopEdge)) return null;
  }

  if (preferCardBounds && !preserveCardTopEdge && cardCropMarginMm > 0) {
    detectedCrop = insetCardCrop(
      detectedCrop,
      scanConfig.idCardWidthMm,
      scanConfig.idCardHeightMm,
      cardCropMarginMm,
    );
  }

  let croppedImage = await cropImageToBounds(dataUrl, detectedCrop);
  if (referenceImage && referencePixels && !preserveCardTopEdge && cardCropMarginMm === 0
    && (usedLargeCardCrop || (!preferCardBounds && !aspectRatio))) {
    const cropped = new Image();
    cropped.src = croppedImage;
    await cropped.decode();
    const edgeScale = Math.min(1, 1000 / cropped.naturalWidth, 800 / cropped.naturalHeight);
    const edgeWidth = Math.max(1, Math.round(cropped.naturalWidth * edgeScale));
    const edgeHeight = Math.max(1, Math.round(cropped.naturalHeight * edgeScale));
    const captureCanvas = document.createElement('canvas');
    captureCanvas.width = edgeWidth;
    captureCanvas.height = edgeHeight;
    const captureContext = captureCanvas.getContext('2d', { willReadFrequently: true });
    const referenceCanvas = document.createElement('canvas');
    referenceCanvas.width = edgeWidth;
    referenceCanvas.height = edgeHeight;
    const referenceContext = referenceCanvas.getContext('2d', { willReadFrequently: true });
    if (!captureContext || !referenceContext) throw new Error('Could not validate the document crop edges.');
    captureContext.drawImage(cropped, 0, 0, edgeWidth, edgeHeight);
    referenceContext.drawImage(
      referenceImage,
      detectedCrop.x * referenceImage.naturalWidth,
      detectedCrop.y * referenceImage.naturalHeight,
      detectedCrop.width * referenceImage.naturalWidth,
      detectedCrop.height * referenceImage.naturalHeight,
      0,
      0,
      edgeWidth,
      edgeHeight,
    );
    const edgeTrim = findReferenceBackgroundTrim(
      captureContext.getImageData(0, 0, edgeWidth, edgeHeight).data,
      referenceContext.getImageData(0, 0, edgeWidth, edgeHeight).data,
      edgeWidth,
      edgeHeight,
      estimateReferenceBackgroundOffset(capturedPixels, referencePixels, width, height, detectedCrop),
    );
    if (edgeTrim.x > 0 || edgeTrim.y > 0 || edgeTrim.width < 1 || edgeTrim.height < 1) {
      croppedImage = await cropImageToBounds(croppedImage, edgeTrim);
    }
  }
  return croppedImage;
}

export async function cropImageToBounds(dataUrl: string, crop: NormalizedCrop, aspectRatio?: number): Promise<string> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const left = Math.max(0, Math.min(1, crop.x));
  const top = Math.max(0, Math.min(1, crop.y));
  const right = Math.max(left, Math.min(1, crop.x + crop.width));
  const bottom = Math.max(top, Math.min(1, crop.y + crop.height));
  if (right - left < 0.01 || bottom - top < 0.01) throw new Error('Select a larger area of the image to crop.');
  let bounds = {
    left: left * image.naturalWidth,
    top: top * image.naturalHeight,
    right: right * image.naturalWidth,
    bottom: bottom * image.naturalHeight,
  };
  if (aspectRatio) bounds = expandToAspectRatio(bounds, image.naturalWidth, image.naturalHeight, aspectRatio);
  const sourceX = Math.max(0, Math.round(bounds.left));
  const sourceY = Math.max(0, Math.round(bounds.top));
  const sourceWidth = Math.max(1, Math.min(image.naturalWidth - sourceX, Math.round(bounds.right - bounds.left)));
  const sourceHeight = Math.max(1, Math.min(image.naturalHeight - sourceY, Math.round(bounds.bottom - bounds.top)));
  const outputCanvas = document.createElement('canvas');
  outputCanvas.width = sourceWidth;
  outputCanvas.height = sourceHeight;
  const outputContext = outputCanvas.getContext('2d');
  if (!outputContext) throw new Error('Could not create the cropped document image.');
  outputContext.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth, sourceHeight);
  return outputCanvas.toDataURL('image/png');
}

export async function cropImageToAspectRatio(dataUrl: string, aspectRatio: number): Promise<string> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const cropWidth = image.naturalWidth / image.naturalHeight > aspectRatio
    ? image.naturalHeight * aspectRatio
    : image.naturalWidth;
  const cropHeight = image.naturalWidth / image.naturalHeight > aspectRatio
    ? image.naturalHeight
    : image.naturalWidth / aspectRatio;
  const sourceX = Math.max(0, Math.round((image.naturalWidth - cropWidth) / 2));
  const sourceY = Math.max(0, Math.round((image.naturalHeight - cropHeight) / 2));
  const sourceWidth = Math.max(1, Math.min(image.naturalWidth - sourceX, Math.round(cropWidth)));
  const sourceHeight = Math.max(1, Math.min(image.naturalHeight - sourceY, Math.round(cropHeight)));
  const outputCanvas = document.createElement('canvas');
  outputCanvas.width = sourceWidth;
  outputCanvas.height = sourceHeight;
  const outputContext = outputCanvas.getContext('2d');
  if (!outputContext) throw new Error('Could not resize the scanned image crop.');
  outputContext.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth, sourceHeight);
  return outputCanvas.toDataURL('image/png');
}

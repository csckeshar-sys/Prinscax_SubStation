export async function enhanceScanImage(
  imageUrl: string,
  contrast: number,
  reducePaperShadows = false,
): Promise<string> {
  const image = new Image();
  image.src = imageUrl;
  await image.decode();

  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Could not prepare the image for local enhancement.');

  context.drawImage(image, 0, 0);
  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = imageData.data;
  const original = new Uint8ClampedArray(pixels);
  const contrastFactor = (259 * (contrast + 255)) / (255 * (259 - contrast));

  for (let index = 0; index < pixels.length; index += 4) {
    const red = original[index];
    const green = original[index + 1];
    const blue = original[index + 2];
    const brightness = (red * 299 + green * 587 + blue * 114) / 1000;
    const colorSpread = Math.max(red, green, blue) - Math.min(red, green, blue);
    let paperLift = 0;
    if (reducePaperShadows && brightness >= 160 && colorSpread <= 22) {
      const normalized = (brightness - 160) / 95;
      paperLift = Math.min(255, 160 + 95 * Math.pow(normalized, 0.55)) - brightness;
    }
    for (let channel = 0; channel < 3; channel += 1) {
      const value = original[index + channel] + paperLift;
      pixels[index + channel] = contrastFactor * (value - 128) + 128;
    }
  }

  context.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

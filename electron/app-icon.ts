import { nativeImage, type NativeImage } from 'electron';

// The app's icon, drawn in code (no image files): a teal rounded square with a white "H".
// `size` in pixels; drawn with 4 × 4 samples a pixel so the edges are smooth.
export function appIcon(size = 64): NativeImage {
  const samples = 4;
  const pixels = Buffer.alloc(size * size * 4);
  const s = size / 32; // Shapes on a 32 grid.
  const inSquare = (x: number, y: number) => {
    const dx = Math.max(Math.abs(x - 16) - 9, 0);
    const dy = Math.max(Math.abs(y - 16) - 9, 0);
    return Math.hypot(dx, dy) <= 6;
  };
  const inH = (x: number, y: number) => y >= 9 && y <= 23 && ((x >= 10 && x <= 13) || (x >= 19 && x <= 22) || (y >= 14.5 && y <= 17.5 && x >= 10 && x <= 22));
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let square = 0;
      let letter = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const x = (px + (sx + 0.5) / samples) / s;
          const y = (py + (sy + 0.5) / samples) / s;
          if (inSquare(x, y)) {
            square++;
            if (inH(x, y)) letter++;
          }
        }
      }
      const total = samples * samples;
      const alpha = square / total;
      const white = square ? letter / square : 0;
      // Teal (#1f9e9a) mixed toward white where the letter is.
      const [r, g, b] = [31, 158, 154].map((c) => c + (255 - c) * white);
      const at = (py * size + px) * 4;
      // BGRA, premultiplied.
      pixels[at] = Math.round(b * alpha);
      pixels[at + 1] = Math.round(g * alpha);
      pixels[at + 2] = Math.round(r * alpha);
      pixels[at + 3] = Math.round(255 * alpha);
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size });
}

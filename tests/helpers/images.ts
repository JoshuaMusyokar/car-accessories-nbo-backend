import sharp from 'sharp';

/** A real JPEG of the given size, for upload tests. */
export const jpeg = (width = 2000, height = 1200) =>
  sharp({ create: { width, height, channels: 3, background: '#c62828' } })
    .jpeg()
    .toBuffer();

export const png = (width = 300, height = 300) =>
  sharp({ create: { width, height, channels: 4, background: '#ffffff' } })
    .png()
    .toBuffer();

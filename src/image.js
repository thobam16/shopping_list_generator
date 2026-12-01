const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_DATA_URL_BYTES = 180 * 1024;

/** Prepare a browser-uploaded recipe photo without enlarging its original pixels. */
export async function compressRecipeImage(file) {
  if (!file || !/^image\/(jpeg|png|webp|gif|avif)$/i.test(file.type)) {
    throw new Error('Choose a JPG, PNG, WebP, GIF or AVIF photo.');
  }
  if (file.size > MAX_FILE_BYTES) throw new Error('Choose a photo smaller than 20 MB.');
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('This photo could not be opened.');
    let scale = Math.min(1, 1000 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Your browser could not prepare this photo.');
    for (let attempt = 0; attempt < 5; attempt += 1) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.82, 0.72, 0.62, 0.5]) {
        const result = canvas.toDataURL('image/jpeg', quality);
        if (result.length <= MAX_DATA_URL_BYTES) return result;
      }
      scale *= 0.76;
    }
    throw new Error('This photo is too large to save. Try a smaller photo.');
  } catch (error) {
    if (error.name === 'EncodingError') throw new Error('This photo could not be opened. Try a JPG or PNG.');
    throw error;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function safeImageSource(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  if (/^data:image\/(jpeg|png|webp|gif|avif);base64,[a-z0-9+/=\r\n]+$/i.test(value)) return value;
  try {
    const url = new URL(value, document.baseURI);
    return ['http:', 'https:', 'blob:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

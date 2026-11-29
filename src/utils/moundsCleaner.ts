import { cleanGreenSpillPixel } from './transitions';

/**
 * Loads the mounds cutout with crossOrigin="anonymous", cleans the green fringe left
 * by background removal in non-blocking row slices, writes the result to a WebP blob URL,
 * assigns it to both mound image elements, and waits for decode. Never rejects.
 */
export async function cleanAndAssignMounds(
  sourceUrl: string,
  leftImg: HTMLImageElement | null,
  rightImg: HTMLImageElement | null
): Promise<string | null> {
  if (!leftImg || !rightImg) return null;

  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Failed to load mounds image'));
      img.src = sourceUrl;
    });

    if (typeof img.decode === 'function') {
      await img.decode().catch(() => undefined);
    }

    const w = img.naturalWidth || 1344;
    const h = img.naturalHeight || 752;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;

    const totalBytes = data.length;
    const sliceBytes = Math.ceil(totalBytes / 4 / 4) * 4;
    for (let start = 0; start < totalBytes; start += sliceBytes) {
      const end = Math.min(totalBytes, start + sliceBytes);
      for (let i = start; i < end; i += 4) {
        const a = data[i + 3];
        if (a === 0) continue;
        const [nr, ng, nb, na] = cleanGreenSpillPixel(
          data[i],
          data[i + 1],
          data[i + 2],
          a
        );
        data[i] = nr;
        data[i + 1] = ng;
        data[i + 2] = nb;
        data[i + 3] = na;
      }
      if (end < totalBytes) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    ctx.putImageData(imageData, 0, 0);

    const webpBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.85)
    );
    const blob =
      webpBlob ??
      (await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      ));
    if (!blob) return null;

    const blobUrl = URL.createObjectURL(blob);
    leftImg.src = blobUrl;
    rightImg.src = blobUrl;

    await Promise.all([
      leftImg.decode?.().catch(() => undefined),
      rightImg.decode?.().catch(() => undefined),
    ]);

    return blobUrl;
  } catch {
    // Fallback cleanly to original URLs if canvas taint or decode fails
    return null;
  }
}

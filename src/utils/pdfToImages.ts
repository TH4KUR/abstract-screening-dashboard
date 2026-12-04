import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export interface RenderedPosterImage {
  pageNumber: number;
  totalPages: number;
  width: number;
  height: number;
  filename: string;
  pngBlob: Blob;
  objectUrl: string;
}

const TARGET_LONG_EDGE_PX = 2800;
const MIN_PDF_RENDER_SCALE = 2.25;
const MAX_PDF_RENDER_SCALE = 4.0;
const MAX_CANVAS_EDGE_PX = 3600;

function sanitizeBaseFilename(name: string): string {
  const stripped = name.replace(/\.[a-z0-9]{1,8}$/i, '').trim();
  const cleaned = stripped.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'submission';
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed encoding high-resolution PNG image'));
    }, 'image/png');
  });
}

/**
 * Renders every page of a PDF buffer into crisp high-resolution PNG Blobs using PDF.js.
 * Lazy-loads pdfjs-dist so standard routes pay zero bundle overhead.
 */
export async function renderPdfBytesToHighResImages(
  pdfBytes: Uint8Array,
  originalFilename: string,
): Promise<RenderedPosterImage[]> {
  const pdfjs = await import('pdfjs-dist');
  if (typeof window !== 'undefined' && pdfjs.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  }

  const baseName = sanitizeBaseFilename(originalFilename);
  const loadingTask = pdfjs.getDocument({ data: pdfBytes.slice() });
  const pdfDoc = await loadingTask.promise;

  try {
    const totalPages = pdfDoc.numPages;
    const pages: RenderedPosterImage[] = [];

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      try {
        const baseViewport = page.getViewport({ scale: 1 });
        const maxBaseEdge = Math.max(baseViewport.width, baseViewport.height, 1);
        const desiredScale = Math.max(
          MIN_PDF_RENDER_SCALE,
          Math.min(MAX_PDF_RENDER_SCALE, TARGET_LONG_EDGE_PX / maxBaseEdge),
        );
        const cappedScale = Math.min(desiredScale, MAX_CANVAS_EDGE_PX / maxBaseEdge);
        const viewport = page.getViewport({ scale: cappedScale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Canvas 2D context is unavailable in this browser');
        }
        // Paint crisp white poster paper backing before rendering transparent PDF objects
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvas,
          canvasContext: ctx,
          viewport,
        }).promise;

        const pngBlob = await canvasToPngBlob(canvas);
        const objectUrl = URL.createObjectURL(pngBlob);
        pages.push({
          pageNumber: pageNum,
          totalPages,
          width: canvas.width,
          height: canvas.height,
          filename: totalPages > 1 ? `${baseName}_page_${pageNum}.png` : `${baseName}.png`,
          pngBlob,
          objectUrl,
        });
      } finally {
        page.cleanup();
      }
    }

    return pages;
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

/**
 * Normalizes direct image uploads (.png/.jpg/.webp) to lossless same-origin PNG Blobs
 * for instant high-res display & clipboard copy-paste.
 */
export async function imageBytesToHighResPng(
  bytes: Uint8Array,
  contentType: string,
  originalFilename: string,
): Promise<RenderedPosterImage> {
  const baseName = sanitizeBaseFilename(originalFilename);
  const rawBlob = new Blob([bytes.slice()], { type: contentType || 'image/png' });
  const rawUrl = URL.createObjectURL(rawBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed decoding submitted image file'));
      el.src = rawUrl;
    });

    const width = Math.max(1, img.naturalWidth);
    const height = Math.max(1, img.naturalHeight);
    let pngBlob: Blob = rawBlob;

    if (rawBlob.type !== 'image/png') {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable');
      ctx.drawImage(img, 0, 0);
      pngBlob = await canvasToPngBlob(canvas);
    }

    return {
      pageNumber: 1,
      totalPages: 1,
      width,
      height,
      filename: `${baseName}.png`,
      pngBlob,
      objectUrl: URL.createObjectURL(pngBlob),
    };
  } finally {
    URL.revokeObjectURL(rawUrl);
  }
}

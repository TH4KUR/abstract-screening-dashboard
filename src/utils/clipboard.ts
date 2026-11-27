export async function copyPlainText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!ok) {
    throw new Error('Clipboard copy not permitted by browser');
  }
}

async function imageElementToPngBlob(url: string): Promise<Blob> {
  const resp = await fetch(url, { mode: 'cors' });
  if (!resp.ok) {
    throw new Error(`Unable to fetch image (${resp.status})`);
  }
  const rawBlob = await resp.blob();
  if (rawBlob.type === 'image/png') return rawBlob;

  const bitmapUrl = URL.createObjectURL(rawBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed decoding image for PNG conversion'));
      el.src = bitmapUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.drawImage(img, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('PNG conversion failed'));
      }, 'image/png');
    });
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export async function copyImageToClipboard(imageUrl: string): Promise<void> {
  if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
    throw new Error('Image clipboard copy is not supported in this browser; please use Download Image.');
  }
  const pngBlob = await imageElementToPngBlob(imageUrl);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
}


import { useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Image as ImageIcon, QrCode } from 'lucide-react';
import { StructuredContentBlock } from '../../types/domain';
import { copyImageToClipboard, copyPlainText } from '../../utils/clipboard';
import { buildDriveOpenUrl, buildDrivePreviewUrl } from '../../utils/driveUrl';

interface StructuredCopyReaderProps {
  blocks: StructuredContentBlock[] | null;
  status: 'not_applicable' | 'pending' | 'processing' | 'ready' | 'failed';
  driveFileId: string | null;
  previewUrl: string | null;
}

export function StructuredCopyReader({
  blocks,
  status,
  driveFileId,
  previewUrl,
}: StructuredCopyReaderProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  const originalPreviewHref =
    previewUrl && previewUrl !== 'about:blank'
      ? previewUrl
      : driveFileId
        ? buildDrivePreviewUrl(driveFileId)
        : driveFileId
          ? buildDriveOpenUrl(driveFileId)
          : null;

  useEffect(() => {
    let active = true;
    if (!originalPreviewHref) {
      setQrDataUrl(null);
      return;
    }
    import('qrcode')
      .then((mod) =>
        mod.default.toDataURL(originalPreviewHref, {
          width: 320,
          margin: 2,
          color: { dark: '#134252', light: '#ffffff' },
        }),
      )
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [originalPreviewHref]);

  const markCopied = (key: string) => {
    setCopiedId(key);
    setCopyError(null);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const handleCopyParagraph = async (idx: number, text: string) => {
    try {
      await copyPlainText(text);
      markCopied(`p-${idx}`);
    } catch (err) {
      setCopyError(err instanceof Error ? err.message : 'Unable to copy text');
    }
  };

  const handleCopyAllParagraphs = async () => {
    if (!blocks) return;
    const allText = blocks
      .filter((b) => b.type === 'paragraph')
      .map((b) => b.text)
      .join('\n\n');
    try {
      await copyPlainText(allText);
      markCopied('all');
    } catch (err) {
      setCopyError(err instanceof Error ? err.message : 'Unable to copy text');
    }
  };

  const handleCopyImage = async (key: string, url: string | null) => {
    if (!url) return;
    try {
      await copyImageToClipboard(url);
      markCopied(key);
    } catch (err) {
      setCopyError(
        err instanceof Error
          ? err.message
          : 'Browser blocked image clipboard write; please use Download Image.',
      );
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
          padding: '8px 12px',
          background: '#f2f8f9',
          borderRadius: '6px',
          border: '1px solid var(--border)',
        }}
      >
        <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text)' }}>
          Clean Copy-Paste Reader (Canva-ready plain paragraphs, extracted images & preview QR)
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {blocks && blocks.some((b) => b.type === 'paragraph') && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={handleCopyAllParagraphs}
            >
              {copiedId === 'all' ? <Check size={13} /> : <Copy size={13} />}
              {copiedId === 'all' ? 'All Copied!' : 'Copy All Paragraphs'}
            </button>
          )}
          {originalPreviewHref && (
            <a
              href={originalPreviewHref}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
            >
              <ExternalLink size={13} />
              Open Original Preview
            </a>
          )}
        </div>
      </div>

      {/* Drive Preview QR Code Card */}
      {originalPreviewHref && qrDataUrl && (
        <div className="qr-preview-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0, flex: '1 1 220px' }}>
            <img
              src={qrDataUrl}
              alt="Drive Preview QR Code"
              width={96}
              height={96}
              style={{
                width: '96px',
                height: '96px',
                border: '1px solid var(--border)',
                borderRadius: '6px',
                display: 'block',
                flexShrink: 0,
              }}
            />
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '13px',
                  fontWeight: 700,
                }}
              >
                <QrCode size={15} color="var(--primary)" />
                Drive Preview Link QR Code
              </div>
              <div
                style={{
                  fontSize: '11px',
                  color: 'var(--text-muted)',
                  marginTop: '4px',
                  wordBreak: 'break-all',
                }}
              >
                {originalPreviewHref}
              </div>
            </div>
          </div>

          <div className="qr-preview-actions">
            <button
              type="button"
              className={`btn btn-sm ${copiedId === 'qr' ? 'btn-primary' : ''}`}
              onClick={() => handleCopyImage('qr', qrDataUrl)}
            >
              {copiedId === 'qr' ? <Check size={13} /> : <Copy size={13} />}
              {copiedId === 'qr' ? 'Copied QR!' : 'Copy QR Image'}
            </button>
            <a href={qrDataUrl} download="drive-preview-qr.png" className="btn btn-sm">
              <Download size={13} />
              Download QR
            </a>
          </div>
        </div>
      )}

      {copyError && (
        <div className="alert warning" role="alert">
          {copyError}
        </div>
      )}

      {status === 'failed' || !blocks || blocks.length === 0 ? (
        <div className="alert info">
          Structured paragraph extraction is unavailable for this file. Use{' '}
          {originalPreviewHref ? (
            <a href={originalPreviewHref} target="_blank" rel="noopener noreferrer">
              Open Original Preview ↗
            </a>
          ) : (
            'the original file'
          )}{' '}
          to view the submission.
        </div>
      ) : (
        <div className="structured-reader">
          {blocks.map((block) => {
            if (block.type === 'paragraph') {
              const key = `p-${block.index}`;
              const isCopied = copiedId === key;
              return (
                <div key={key} className="structured-paragraph-card">
                  <div className="structured-paragraph-text">{block.text}</div>
                  <button
                    type="button"
                    className={`btn btn-sm ${isCopied ? 'btn-primary' : ''}`}
                    style={{ flexShrink: 0 }}
                    onClick={() => handleCopyParagraph(block.index, block.text)}
                  >
                    {isCopied ? <Check size={13} /> : <Copy size={13} />}
                    {isCopied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              );
            }

            const imgKey = `img-${block.index}`;
            const isImgCopied = copiedId === imgKey;
            const aspectRatio =
              block.width && block.height ? `${block.width} / ${block.height}` : '16 / 9';

            return (
              <div key={imgKey} className="structured-image-card">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      fontSize: '12px',
                      fontWeight: 600,
                      color: 'var(--text-muted)',
                    }}
                  >
                    <ImageIcon size={14} />
                    {block.filename}
                    {block.width && block.height ? ` (${block.width} × ${block.height})` : ''}
                  </span>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {block.viewUrl && (
                      <>
                        <button
                          type="button"
                          className={`btn btn-sm ${isImgCopied ? 'btn-primary' : ''}`}
                          onClick={() => handleCopyImage(imgKey, block.viewUrl)}
                        >
                          {isImgCopied ? <Check size={13} /> : <Copy size={13} />}
                          {isImgCopied ? 'Copied Image' : 'Copy Image'}
                        </button>
                        <a
                          href={block.viewUrl}
                          download={block.filename}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-sm"
                        >
                          <Download size={13} />
                          Download
                        </a>
                      </>
                    )}
                  </div>
                </div>
                {block.viewUrl && (
                  <div className="structured-image-stage" style={{ aspectRatio }}>
                    <img
                      src={block.viewUrl}
                      alt={block.filename}
                      width={block.width ?? undefined}
                      height={block.height ?? undefined}
                      loading="lazy"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

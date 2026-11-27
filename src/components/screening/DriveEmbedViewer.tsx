import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Maximize2, Minimize2, AlertCircle } from 'lucide-react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { buildDriveOpenUrl, buildDrivePreviewUrl } from '../../utils/driveUrl';

interface DriveEmbedViewerProps {
  previewUrl: string | null;
  fileId: string | null;
  title: string;
  isVideo?: boolean;
}

export function DriveEmbedViewer({
  previewUrl,
  fileId,
  title,
  isVideo = false,
}: DriveEmbedViewerProps) {
  const [loading, setLoading] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);

  useBodyScrollLock(fullscreen);

  const resolvedPreview = previewUrl ?? (fileId ? buildDrivePreviewUrl(fileId) : null);
  const openUrl = fileId ? buildDriveOpenUrl(fileId) : resolvedPreview;

  useEffect(() => {
    setLoading(true);
  }, [resolvedPreview]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen]);

  if (!resolvedPreview) {
    return (
      <div
        style={{
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '32px',
          textAlign: 'center',
          color: 'var(--text-muted)',
          gap: '10px',
        }}
      >
        <AlertCircle size={28} />
        <div>Unable to preview this submission. No Drive preview URL is available.</div>
      </div>
    );
  }

  const viewerContent = (
    <div className={`preview-frame-box ${fullscreen ? 'fullscreen' : ''}`}>
      {loading && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#f9f9f9',
            zIndex: 2,
            padding: '20px',
            textAlign: 'center',
            gap: '12px',
          }}
        >
          <div className="spinner" />
          <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
            {isVideo
              ? 'Loading Google Drive video player (processing delays may occur for newly uploaded videos)...'
              : 'Loading document preview...'}
          </p>
        </div>
      )}

      <div
        style={{
          position: 'absolute',
          top: '10px',
          right: '10px',
          zIndex: 5,
          display: 'flex',
          gap: '6px',
          flexWrap: 'wrap',
          maxWidth: 'calc(100% - 20px)',
        }}
      >
        {openUrl && (
          <a
            href={openUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-sm"
            style={{ background: 'rgba(255,255,255,0.96)' }}
            title="Open in Google Drive"
          >
            <ExternalLink size={13} />
            {isVideo ? 'Open in Drive' : 'Pop Out'}
          </a>
        )}
        <button
          type="button"
          className={`btn btn-sm ${fullscreen ? 'btn-primary' : ''}`}
          style={fullscreen ? undefined : { background: 'rgba(255,255,255,0.96)' }}
          onClick={() => setFullscreen((v) => !v)}
          aria-label={fullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
          title={fullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
        >
          {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          {fullscreen ? 'Exit Fullscreen' : null}
        </button>
      </div>

      <iframe
        key={resolvedPreview}
        src={resolvedPreview}
        title={title}
        allow="autoplay; fullscreen"
        onLoad={() => setLoading(false)}
      />
    </div>
  );

  if (fullscreen && typeof document !== 'undefined') {
    return createPortal(viewerContent, document.body);
  }
  return viewerContent;
}


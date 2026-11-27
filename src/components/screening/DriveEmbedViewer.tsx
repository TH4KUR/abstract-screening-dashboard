import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Maximize2, Minimize2, AlertCircle, Film, FileText } from 'lucide-react';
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
    <div
      className={`preview-frame-box${isVideo ? ' is-video' : ''}${fullscreen ? ' fullscreen' : ''}`}
    >
      <div className="preview-frame-toolbar">
        <div className="preview-frame-toolbar-label">
          {isVideo ? <Film size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
          <span>{isVideo ? 'Google Drive Video Preview' : 'Document Preview'}</span>
        </div>
        <div className="preview-frame-toolbar-actions">
          {openUrl && (
            <a
              href={openUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm"
              title="Open in Google Drive"
            >
              <ExternalLink size={13} aria-hidden="true" />
              {isVideo ? 'Open in Drive' : 'Pop Out'}
            </a>
          )}
          <button
            type="button"
            className={`btn btn-sm ${fullscreen ? 'btn-primary' : ''}`}
            onClick={() => setFullscreen((v) => !v)}
            aria-label={fullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            title={fullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          >
            {fullscreen ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
            {fullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          </button>
        </div>
      </div>

      <div className="preview-frame-stage">
        {loading && (
          <div className="preview-frame-loading">
            <div className="spinner" />
            <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
              {isVideo
                ? 'Loading Google Drive video player (processing delays may occur for newly uploaded videos)...'
                : 'Loading document preview...'}
            </p>
          </div>
        )}

        <iframe
          key={resolvedPreview}
          src={resolvedPreview}
          title={title}
          allow="autoplay; fullscreen"
          allowFullScreen
          onLoad={() => setLoading(false)}
        />
      </div>
    </div>
  );

  if (fullscreen && typeof document !== 'undefined') {
    return createPortal(viewerContent, document.body);
  }
  return viewerContent;
}


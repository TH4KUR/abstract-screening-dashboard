import { useCallback, useEffect, useRef, useState } from 'react';
import { Award, BookOpen, Sparkles } from 'lucide-react';
import { useEventContext } from '../../hooks/useEventContext';
import {
  fetchChroniclesSubmissions,
  triggerChroniclesExtraction,
} from '../../services/evaluationService';
import { ChroniclesSubmissionItem, SubmissionRound } from '../../types/domain';
import { StructuredCopyReader } from '../screening/StructuredCopyReader';

export function KakatiyaChroniclesPage() {
  const { events } = useEventContext();
  const chroniclesEvents = events.filter((ev) => ev.expose_in_chronicles);

  const [activeEventId, setActiveEventId] = useState<string>('');
  const [activeRound, setActiveRound] = useState<SubmissionRound>('prelims');
  const [items, setItems] = useState<ChroniclesSubmissionItem[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoExtractedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (chroniclesEvents.length === 0) {
      setActiveEventId('');
      return;
    }
    if (!chroniclesEvents.some((e) => e.id === activeEventId)) {
      setActiveEventId(chroniclesEvents[0].id);
      setActiveRound('prelims');
    }
  }, [chroniclesEvents, activeEventId]);

  const activeEvent = chroniclesEvents.find((e) => e.id === activeEventId) ?? null;

  useEffect(() => {
    if (activeEvent && activeEvent.round_mode === 'single_round' && activeRound !== 'prelims') {
      setActiveRound('prelims');
    }
  }, [activeEvent, activeRound]);

  const loadSubmissions = useCallback(async () => {
    if (!activeEventId) {
      setItems([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await fetchChroniclesSubmissions(activeEventId, activeRound);
      setItems(data);
      setSelectedIndex(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading Kakatiya Chronicles content');
    } finally {
      setLoading(false);
    }
  }, [activeEventId, activeRound]);

  useEffect(() => {
    loadSubmissions();
  }, [loadSubmissions]);

  const currentItem = items[selectedIndex] ?? null;

  const handleExtractOnDemand = useCallback(
    async (force = true) => {
      if (!currentItem) return;
      setExtracting(true);
      setError(null);
      try {
        await triggerChroniclesExtraction(currentItem.submission_id, force);
        await loadSubmissions();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Extraction failed');
      } finally {
        setExtracting(false);
      }
    },
    [currentItem, loadSubmissions],
  );

  // Auto-extract any unextracted or legacy v1 shortlisted entry as soon as it is viewed
  useEffect(() => {
    if (!currentItem || loading || extracting) return;
    const needsAutoExtract =
      currentItem.structured_status === 'not_applicable' ||
      currentItem.structured_status === 'pending' ||
      (currentItem.structured_status === 'ready' &&
        (currentItem.extraction_version ?? 1) < 2);
    if (!needsAutoExtract) return;
    if (autoExtractedIdsRef.current.has(currentItem.submission_id)) return;

    autoExtractedIdsRef.current.add(currentItem.submission_id);
    handleExtractOnDemand(false);
  }, [currentItem, loading, extracting, handleExtractOnDemand]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div className="card">
        <div className="section-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <BookOpen size={20} color="var(--primary)" aria-hidden="true" />
            <div>
              <h1 style={{ fontSize: 'clamp(1.05rem, 0.95rem + 0.45vw, 1.25rem)' }}>
                Kakatiya Chronicles — Shortlisted Editorial Workspace
              </h1>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 400 }}>
                Displays <strong>shortlisted participants only</strong> from events enabled by
                Administrator, with Canva-ready paragraph/image copy &amp; preview QR codes.
              </p>
            </div>
          </div>

          {chroniclesEvents.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', maxWidth: '100%', width: 'min(100%, 480px)' }}>
              <label htmlFor="chronicles-event-select" style={{ fontSize: '13px', fontWeight: 600 }}>
                Source Event:
              </label>
              <select
                id="chronicles-event-select"
                className="select chronicles-event-select"
                value={activeEventId}
                onChange={(e) => {
                  setActiveEventId(e.target.value);
                  setActiveRound('prelims');
                }}
              >
                {chroniclesEvents.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name}
                  </option>
                ))}
              </select>

              {activeEvent?.round_mode === 'prelims_and_finals' && (
                <select
                  aria-label="Chronicles Round"
                  className="select"
                  style={{ width: 'min(100%, 160px)' }}
                  value={activeRound}
                  onChange={(e) => setActiveRound(e.target.value as SubmissionRound)}
                >
                  <option value="prelims">Prelims Round</option>
                  <option value="finals">Finals Round</option>
                </select>
              )}
            </div>
          )}
        </div>

        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}

        {chroniclesEvents.length === 0 ? (
          <div className="alert info">
            No events are currently enabled for Kakatiya Chronicles. An Administrator can toggle{' '}
            <strong>"Display in Kakatiya Chronicles"</strong> on any document event under{' '}
            <strong>Admin → Events & Rubrics</strong>.
          </div>
        ) : loading ? (
          <div role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '14px 0' }}>
            <div className="spinner" aria-hidden="true" style={{ width: '22px', height: '22px' }} />
            <span>Loading shortlisted submissions...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="alert info">
            No shortlisted entries with submissions found for <strong>{activeEvent?.name}</strong> (
            {activeRound} round). Shortlist participants in <strong>Rankings & Finalists</strong>{' '}
            first.
          </div>
        ) : (
          <div className="chronicles-layout">
            <aside className="chronicles-sidebar" aria-label="Shortlisted entries">
              <div
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  color: 'var(--text-muted)',
                  padding: '2px 4px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <Award size={13} color="var(--primary)" aria-hidden="true" />
                Shortlisted Entries ({items.length})
              </div>
              {items.map((item, idx) => {
                const active = idx === selectedIndex;
                return (
                  <button
                    key={item.submission_id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedIndex(idx)}
                    style={{
                      width: '100%',
                      minWidth: 0,
                      overflow: 'hidden',
                      textAlign: 'left',
                      padding: '10px',
                      borderRadius: '6px',
                      border: active ? '2px solid var(--primary)' : '1px solid var(--border)',
                      background: active ? 'var(--primary-soft)' : '#ffffff',
                      cursor: 'pointer',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: '6px',
                        marginBottom: '4px',
                      }}
                    >
                      <strong style={{ fontSize: '13px' }}>
                        {item.team_name ? `${item.team_name} • ` : ''}
                        {item.participant_name}
                      </strong>
                      <code style={{ fontSize: '11px' }}>{item.blind_code}</code>
                    </div>
                    <div
                      style={{
                        fontSize: '12px',
                        color: 'var(--text-muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {item.title}
                    </div>
                  </button>
                );
              })}
            </aside>

            <section style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '12px',
                  flexWrap: 'wrap',
                  borderBottom: '1px solid var(--border)',
                  paddingBottom: '10px',
                }}
              >
                <div>
                  <h2 style={{ fontSize: '17px', fontWeight: 700 }}>{currentItem.title}</h2>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                    <strong>Shortlisted Delegate:</strong> {currentItem.participant_name} (
                    {currentItem.participant_email})
                    {currentItem.team_name && (
                      <>
                        {' '}
                        • <strong>Team:</strong> {currentItem.team_name}
                      </>
                    )}
                    {currentItem.college && (
                      <>
                        {' '}
                        • <strong>College:</strong> {currentItem.college}
                      </>
                    )}
                    {currentItem.department ? (
                      <>
                        {' '}
                        • <strong>Dept:</strong> {currentItem.department}
                      </>
                    ) : null}
                    {' '}
                    • <strong>Ref:</strong> <code>{currentItem.blind_code}</code> (
                    {currentItem.submission_round})
                  </div>
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${currentItem.structured_status !== 'ready' ? 'btn-primary' : ''}`}
                  disabled={extracting}
                  onClick={() => handleExtractOnDemand(true)}
                >
                  <Sparkles size={14} />
                  {extracting
                    ? 'Extracting...'
                    : currentItem.structured_status === 'ready'
                      ? 'Re-extract Paragraphs & Lists'
                      : 'Extract Paragraphs & Lists'}
                </button>
              </div>

              <StructuredCopyReader
                blocks={currentItem.structured_content}
                status={currentItem.structured_status}
                driveFileId={currentItem.drive_file_id}
                previewUrl={currentItem.drive_preview_url}
                submissionMeta={{
                  title: currentItem.title,
                  authorsText:
                    currentItem.team_members && currentItem.team_members.length > 0
                      ? Array.from(
                          new Set([
                            currentItem.participant_name,
                            ...currentItem.team_members.map((m) => m.full_name).filter(Boolean),
                          ]),
                        ).join(', ')
                      : currentItem.participant_name,
                  teamName: currentItem.team_name ?? null,
                  college:
                    currentItem.team_members && currentItem.team_members.length > 0
                      ? Array.from(
                          new Set(
                            [
                              currentItem.college,
                              ...currentItem.team_members.map((m) => m.college ?? null),
                            ].filter((c): c is string => Boolean(c && c.trim())),
                          ),
                        ).join(', ') || currentItem.college
                      : currentItem.college,
                  department: currentItem.department,
                }}
              />

              <div style={{ display: 'flex', gap: '10px' }}>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1 }}
                  disabled={selectedIndex === 0}
                  onClick={() => setSelectedIndex((i) => i - 1)}
                >
                  ← Previous
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1 }}
                  disabled={selectedIndex >= items.length - 1}
                  onClick={() => setSelectedIndex((i) => i + 1)}
                >
                  Next →
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  CheckSquare,
  Download,
  EyeOff,
  LockOpen,
  Megaphone,
  RotateCcw,
  Users,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useEventContext } from '../../hooks/useEventContext';
import { upsertEvent } from '../../services/eventService';
import {
  bulkExcludeIncompleteJudges,
  fetchEventRankings,
  fetchRankingJudgeStats,
  publishShortlistNotifications,
  revokeAllPublishedFinalists,
  revokeIndividualFinalist,
  setRankingJudgeExclusion,
  toggleIndividualFinalist,
  updateFinalistsBatchRange,
} from '../../services/rankingService';
import { RankingJudgeStat, RankingRow } from '../../types/domain';
import { downloadCsv } from '../../utils/exportCsv';
import { ConfirmModal } from '../common/ConfirmModal';
import { StatusBadge } from '../common/StatusBadge';

export function RankingDashboard() {
  const { profile, hasRoleForEvent } = useAuth();
  const { selectedEvent, selectedRound, refreshEvents } = useEventContext();
  const isAdmin = Boolean(profile?.is_platform_admin);
  const canViewRankings = selectedEvent
    ? isAdmin || hasRoleForEvent(selectedEvent.id, 'team_head')
    : false;

  const [rows, setRows] = useState<RankingRow[]>([]);
  const [judgeStats, setJudgeStats] = useState<RankingJudgeStat[]>([]);
  const [showJudgeStats, setShowJudgeStats] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Group shortlisting range controls (e.g., Rank 1 to 25)
  const [rankFrom, setRankFrom] = useState(1);
  const [rankTo, setRankTo] = useState(25);
  const [includeTies, setIncludeTies] = useState(true);
  const [previewActive, setPreviewActive] = useState(false);
  const [confirmBatchMode, setConfirmBatchMode] = useState<'add_range' | 'replace_with_range' | null>(
    null,
  );
  const [confirmPublishAction, setConfirmPublishAction] = useState<'publish' | 'revoke_all' | null>(
    null,
  );
  const [busyAction, setBusyAction] = useState(false);

  const loadRankings = useCallback(async () => {
    if (!selectedEvent) return;
    if (!canViewRankings) {
      setRows([]);
      setJudgeStats([]);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [data, stats] = await Promise.all([
        fetchEventRankings(selectedEvent.id, selectedRound),
        fetchRankingJudgeStats(selectedEvent.id, selectedRound),
      ]);
      setRows(data);
      setJudgeStats(stats);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading rankings');
    } finally {
      setLoading(false);
    }
  }, [selectedEvent, selectedRound, canViewRankings]);

  useEffect(() => {
    loadRankings();
    setPreviewActive(false);
  }, [loadRankings]);

  const previewMatchedIds = useMemo(() => {
    if (!previewActive) return new Set<string>();
    const ids = new Set<string>();
    rows.forEach((r, idx) => {
      if (r.avg_weighted_score === null) return;
      const inRange = includeTies
        ? r.rank_position >= rankFrom && r.rank_position <= rankTo
        : idx + 1 >= rankFrom && idx + 1 <= rankTo;
      if (inRange) ids.add(r.participant_id);
    });
    return ids;
  }, [rows, previewActive, rankFrom, rankTo, includeTies]);

  const finalistCount = useMemo(() => rows.filter((r) => r.is_finalist).length, [rows]);
  const publishedCount = useMemo(
    () => rows.filter((r) => r.is_finalist && r.finalist_published).length,
    [rows],
  );
  const excludedJudges = useMemo(
    () => judgeStats.filter((j) => j.is_excluded),
    [judgeStats],
  );
  const hasIncompleteIncludedJudge = useMemo(
    () => judgeStats.some((j) => !j.is_complete && !j.is_excluded),
    [judgeStats],
  );

  const handleToggleJudgeExclusion = async (stat: RankingJudgeStat) => {
    if (!selectedEvent) return;
    setBusyAction(true);
    setError(null);
    try {
      const nextExcluded = !stat.is_excluded;
      await setRankingJudgeExclusion({
        eventId: selectedEvent.id,
        round: selectedRound,
        judgeProfileId: stat.judge_profile_id,
        excluded: nextExcluded,
      });
      setStatusMsg(
        nextExcluded
          ? `Excluded ${stat.judge_name}'s scores from ranking averages & batch shortlisting (scores preserved in View Scores).`
          : `Re-included ${stat.judge_name}'s scores in ranking averages.`,
      );
      await loadRankings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update judge ranking inclusion');
    } finally {
      setBusyAction(false);
    }
  };

  const handleBulkExcludeIncomplete = async (excludeIncomplete: boolean) => {
    if (!selectedEvent) return;
    setBusyAction(true);
    setError(null);
    try {
      const count = await bulkExcludeIncompleteJudges({
        eventId: selectedEvent.id,
        round: selectedRound,
        excludeIncomplete,
      });
      setStatusMsg(
        excludeIncomplete
          ? `Excluded ${count} incomplete judge(s) from ranking calculations.`
          : 'Re-included all judges in ranking calculations.',
      );
      await loadRankings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update judge ranking exclusions');
    } finally {
      setBusyAction(false);
    }
  };

  const handleBatchConfirm = async () => {
    if (!selectedEvent || !confirmBatchMode) return;
    setBusyAction(true);
    setError(null);
    try {
      const res = await updateFinalistsBatchRange({
        eventId: selectedEvent.id,
        mode: confirmBatchMode,
        rankFrom,
        rankTo,
        includeTies,
      });
      setConfirmBatchMode(null);
      setPreviewActive(false);
      setStatusMsg(
        `Shortlist updated: ${res.selectedCount} participant(s) marked as finalists in range ${rankFrom}–${rankTo}.`,
      );
      await loadRankings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Shortlist update failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleIndividual = async (row: RankingRow) => {
    if (!selectedEvent) return;
    setBusyAction(true);
    setError(null);
    try {
      await toggleIndividualFinalist({
        eventId: selectedEvent.id,
        participantId: row.participant_id,
        isFinalist: !row.is_finalist,
      });
      setStatusMsg(
        `${row.participant_name} ${!row.is_finalist ? 'shortlisted in draft (click Publish Shortlist to notify delegates)' : 'removed from shortlist'}.`,
      );
      await loadRankings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update finalist status');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRevokeIndividual = async (row: RankingRow) => {
    if (!selectedEvent) return;
    setBusyAction(true);
    setError(null);
    try {
      await revokeIndividualFinalist(selectedEvent.id, row.participant_id);
      setStatusMsg(
        `Shortlist revoked for ${row.participant_name}. Their dashboard reverted to "Final submission received".`,
      );
      await loadRankings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke finalist');
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmPublishOrRevokeAll = async () => {
    if (!selectedEvent || !confirmPublishAction) return;
    setBusyAction(true);
    setError(null);
    try {
      if (confirmPublishAction === 'publish') {
        const res = await publishShortlistNotifications(selectedEvent.id);
        setStatusMsg(
          `Published Shortlist & "Evaluation Completed" status to ${res.publishedCount} shortlisted delegate(s). Non-shortlisted delegates remain on "Final submission received".`,
        );
      } else {
        const res = await revokeAllPublishedFinalists(selectedEvent.id);
        setStatusMsg(
          `Revoked published shortlist & evaluation status for ${res.revokedCount} delegate(s). Their dashboard reverted to "Final submission received".`,
        );
      }
      setConfirmPublishAction(null);
      await loadRankings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleFinalsWindow = async () => {
    if (!selectedEvent) return;
    setBusyAction(true);
    try {
      await upsertEvent({
        id: selectedEvent.id,
        finals_submission_open: !selectedEvent.finals_submission_open,
      });
      await refreshEvents();
      setStatusMsg(
        !selectedEvent.finals_submission_open
          ? 'Finals submission window is now OPEN for shortlisted finalists.'
          : 'Finals submission window is now CLOSED.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed updating finals status');
    } finally {
      setBusyAction(false);
    }
  };

  const handleExportCsv = () => {
    if (!selectedEvent) return;
    const headers = [
      'Rank',
      'Tied',
      'Blind Code',
      'Participant Name',
      'Email',
      'Department',
      'College',
      'Abstract Title',
      'Evaluations Count',
      'Average Score',
      'Min Score',
      'Max Score',
      'Finalist',
      'Selection Method',
    ];
    const csvRows = rows.map((r) => [
      r.rank_position,
      r.is_tied ? 'Yes' : 'No',
      r.blind_code,
      r.participant_name,
      r.participant_email,
      r.department ?? '',
      r.college ?? '',
      r.title,
      r.evaluations_count,
      r.avg_weighted_score ?? '',
      r.min_score ?? '',
      r.max_score ?? '',
      r.is_finalist ? 'Finalist' : 'No',
      r.finalist_selection_method ?? '',
    ]);
    downloadCsv(`${selectedEvent.slug}_${selectedRound}_rankings.csv`, headers, csvRows);
  };

  if (!selectedEvent) {
    return (
      <div className="card">
        <div className="alert info">Select an event from the top navigation to view rankings.</div>
      </div>
    );
  }

  if (!canViewRankings) {
    return (
      <div className="card">
        <div className="alert warning">
          Team Head or Administrator permission is required to view rankings for{' '}
          <strong>{selectedEvent.name}</strong>. Switch to an event where you are Team Head.
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div className="card">
        <div className="section-header">
          <div>
            <h1 style={{ fontSize: '18px' }}>
              Ranking & Finalist Selection — {selectedEvent.name} ({selectedRound})
            </h1>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 400 }}>
              Ranked by average weighted judge score. Draft/Selected:{' '}
              <strong>{finalistCount}</strong> • Published to Delegates:{' '}
              <strong>{publishedCount}</strong>.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {isAdmin && finalistCount > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={busyAction}
                onClick={() => setConfirmPublishAction('publish')}
              >
                <Megaphone size={14} /> Push Shortlist & Evaluation Status ({finalistCount})
              </button>
            )}
            {isAdmin && publishedCount > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={busyAction}
                onClick={() => setConfirmPublishAction('revoke_all')}
              >
                <RotateCcw size={14} /> Revoke Published Status ({publishedCount})
              </button>
            )}
            {isAdmin && selectedEvent.round_mode === 'prelims_and_finals' && (
              <button
                type="button"
                className={`btn btn-sm ${selectedEvent.finals_submission_open ? 'btn-warning' : 'btn-primary'}`}
                disabled={busyAction}
                onClick={handleToggleFinalsWindow}
              >
                <LockOpen size={14} />
                {selectedEvent.finals_submission_open
                  ? 'Close Finals Submissions'
                  : 'Open Finals Submissions'}
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={handleExportCsv}>
              <Download size={14} /> Export Rankings CSV
            </button>
          </div>
        </div>

        {statusMsg && <div className="alert success">{statusMsg}</div>}
        {error && <div className="alert error">{error}</div>}

        {excludedJudges.length > 0 && (
          <div className="alert warning" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <EyeOff size={16} style={{ flexShrink: 0 }} />
            <span>
              Rankings below currently <strong>exclude</strong>{' '}
              {excludedJudges.map((j) => `${j.judge_name} (${j.evaluated_count}/${j.total_submissions})`).join(', ')}.
              Their raw scores remain preserved in View Scores & Audit Logs.
            </span>
          </div>
        )}

        {/* Judge Completion Stats & Ranking Inclusion Controls */}
        {judgeStats.length > 0 && (
          <div
            style={{
              padding: '14px',
              borderRadius: '8px',
              background: '#ffffff',
              border: '1px solid var(--border)',
              marginBottom: '16px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
                marginBottom: showJudgeStats ? '12px' : 0,
              }}
            >
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowJudgeStats((v) => !v)}
              >
                <BarChart3 size={14} color="var(--primary)" />
                <strong>
                  Judge Scoring Coverage & Ranking Inclusion ({judgeStats.length - excludedJudges.length}/
                  {judgeStats.length} Included)
                </strong>
              </button>

              {isAdmin && (
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {hasIncompleteIncludedJudge && (
                    <button
                      type="button"
                      className="btn btn-sm btn-warning"
                      disabled={busyAction}
                      onClick={() => handleBulkExcludeIncomplete(true)}
                    >
                      <EyeOff size={13} /> Exclude All Incomplete Judges
                    </button>
                  )}
                  {excludedJudges.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busyAction}
                      onClick={() => handleBulkExcludeIncomplete(false)}
                    >
                      <RotateCcw size={13} /> Include All Judges
                    </button>
                  )}
                </div>
              )}
            </div>

            {showJudgeStats && (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Judge</th>
                      <th>Abstracts Scored</th>
                      <th>Coverage</th>
                      <th>Avg / Range</th>
                      <th>Ranking Status</th>
                      {isAdmin && <th>Include in Ranking</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {judgeStats.map((st) => (
                      <tr
                        key={st.judge_profile_id}
                        style={{ opacity: st.is_excluded ? 0.65 : 1 }}
                      >
                        <td>
                          <div style={{ fontWeight: 600 }}>{st.judge_name}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                            {st.judge_email}
                          </div>
                        </td>
                        <td>
                          <strong>
                            {st.evaluated_count} / {st.total_submissions}
                          </strong>
                        </td>
                        <td style={{ minWidth: '160px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <div
                              style={{
                                flex: 1,
                                height: '8px',
                                background: '#e5ecee',
                                borderRadius: '999px',
                                overflow: 'hidden',
                              }}
                            >
                              <div
                                style={{
                                  width: `${Math.min(100, st.completion_pct)}%`,
                                  height: '100%',
                                  background: st.is_complete ? '#2ecc71' : '#e67e22',
                                }}
                              />
                            </div>
                            <span style={{ fontSize: '12px', fontWeight: 600 }}>
                              {st.completion_pct}%
                            </span>
                            <span
                              className={`status-badge ${st.is_complete ? 'completed' : 'pending'}`}
                              style={{ fontSize: '10px' }}
                            >
                              {st.is_complete ? 'Complete' : 'Partial'}
                            </span>
                          </div>
                        </td>
                        <td style={{ fontSize: '12px' }}>
                          {st.avg_score_given !== null ? (
                            <>
                              <strong>{st.avg_score_given}</strong> ({st.min_score_given}–
                              {st.max_score_given})
                            </>
                          ) : (
                            <span style={{ color: 'var(--text-muted)' }}>No scores</span>
                          )}
                        </td>
                        <td>
                          <span
                            className={`status-badge ${st.is_excluded ? 'neutral' : 'completed'}`}
                          >
                            {st.is_excluded ? 'Excluded from Ranking' : 'Included in Ranking'}
                          </span>
                        </td>
                        {isAdmin && (
                          <td>
                            <button
                              type="button"
                              className={`btn btn-sm ${st.is_excluded ? 'btn-primary' : 'btn-warning'}`}
                              disabled={busyAction}
                              onClick={() => handleToggleJudgeExclusion(st)}
                            >
                              {st.is_excluded ? 'Include Scores' : 'Exclude Scores'}
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Group Range Shortlisting Panel */}
        {isAdmin && (
          <div
            style={{
              padding: '14px',
              borderRadius: '8px',
              background: '#f3f9fa',
              border: '1px solid var(--border)',
              marginBottom: '16px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, marginBottom: '10px', fontSize: '14px' }}>
              <Users size={16} color="var(--primary)" />
              Group Shortlist by Rank Range (Preserves Individual Selections)
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <label style={{ fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                Rank From
                <input
                  type="number"
                  min={1}
                  className="input"
                  style={{ width: '80px', padding: '6px 8px' }}
                  value={rankFrom}
                  onChange={(e) => setRankFrom(Math.max(1, Number(e.target.value)))}
                />
              </label>
              <label style={{ fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                To
                <input
                  type="number"
                  min={1}
                  className="input"
                  style={{ width: '80px', padding: '6px 8px' }}
                  value={rankTo}
                  onChange={(e) => setRankTo(Math.max(1, Number(e.target.value)))}
                />
              </label>
              <label style={{ fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <input
                  type="checkbox"
                  checked={includeTies}
                  onChange={(e) => setIncludeTies(e.target.checked)}
                />
                Include tied ranks at cutoff
              </label>

              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPreviewActive((v) => !v)}
              >
                <CheckSquare size={14} />
                {previewActive
                  ? `Hide Preview (${previewMatchedIds.size} matched)`
                  : 'Preview Range Selection'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={busyAction}
                onClick={() => setConfirmBatchMode('add_range')}
              >
                Add Ranks {rankFrom}–{rankTo} to Shortlist
              </button>
              <button
                type="button"
                className="btn btn-sm btn-warning"
                disabled={busyAction}
                onClick={() => setConfirmBatchMode('replace_with_range')}
              >
                Replace Shortlist with Ranks {rankFrom}–{rankTo}
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div
            style={{
              minHeight: '240px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '10px',
              color: 'var(--text-muted)',
            }}
          >
            <div className="spinner" style={{ width: '22px', height: '22px' }} />
            <span>Calculating rankings...</span>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Blind Code</th>
                  <th>Participant</th>
                  <th>Abstract Title</th>
                  <th>Evals</th>
                  <th>Avg Score</th>
                  <th>Min–Max</th>
                  <th>Finalist</th>
                  {isAdmin && <th>Individual Action</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const highlighted = previewActive && previewMatchedIds.has(r.participant_id);
                  return (
                    <tr
                      key={r.submission_id}
                      style={{
                        background: highlighted ? '#e4f6f8' : undefined,
                      }}
                    >
                      <td>
                        <strong>#{r.avg_weighted_score !== null ? r.rank_position : '—'}</strong>
                        {r.is_tied && (
                          <span
                            className="status-badge pending"
                            style={{ marginLeft: '6px', fontSize: '10px' }}
                          >
                            Tie
                          </span>
                        )}
                      </td>
                      <td>
                        <code>{r.blind_code}</code>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{r.participant_name}</div>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          {r.participant_email}
                          {r.department ? ` • ${r.department}` : ''}
                          {r.college ? ` • ${r.college}` : ''}
                        </div>
                        {r.team_name && (
                          <div style={{ fontSize: '11px', color: 'var(--primary)', fontWeight: 600, marginTop: '2px' }}>
                            Team: {r.team_name}
                            {r.team_members && r.team_members.length > 0
                              ? ` (${r.team_members.map((m) => m.full_name).filter(Boolean).join(', ')})`
                              : ''}
                          </div>
                        )}
                      </td>
                      <td>{r.title}</td>
                      <td>{r.evaluations_count}</td>
                      <td>
                        <strong>{r.avg_weighted_score ?? 'Unscored'}</strong>
                      </td>
                      <td style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                        {r.min_score !== null ? `${r.min_score} – ${r.max_score}` : '—'}
                      </td>
                      <td>
                        {r.is_finalist ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <span className={`status-badge ${r.finalist_published ? 'completed' : 'pending'}`}>
                              <Award size={12} />{' '}
                              {r.finalist_published ? 'Published to Delegate' : 'Draft Shortlist (Unpublished)'}
                            </span>
                            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                              via {r.finalist_selection_method ?? 'selected'}
                            </span>
                          </div>
                        ) : (
                          <StatusBadge status="not_submitted" />
                        )}
                      </td>
                      {isAdmin && (
                        <td>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            {!r.is_finalist ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                disabled={busyAction}
                                onClick={() => handleToggleIndividual(r)}
                              >
                                Shortlist
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-secondary"
                                  disabled={busyAction}
                                  onClick={() => handleToggleIndividual(r)}
                                >
                                  Remove
                                </button>
                                {r.finalist_published && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-danger"
                                    disabled={busyAction}
                                    onClick={() => handleRevokeIndividual(r)}
                                  >
                                    Revoke Status
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={isAdmin ? 9 : 8} style={{ textAlign: 'center', padding: '20px' }}>
                      No submitted abstracts found for this round yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmModal
        open={confirmBatchMode !== null}
        title={
          confirmBatchMode === 'replace_with_range'
            ? 'Replace Shortlist with Rank Range?'
            : 'Add Rank Range to Shortlist?'
        }
        description={
          confirmBatchMode === 'replace_with_range'
            ? `This will clear existing finalist selections for ${selectedEvent.name} and shortlist ranks ${rankFrom} through ${rankTo} (${includeTies ? 'including tied entries at the cutoff' : 'strict count'}) in draft state until published.`
            : `This will shortlist ranks ${rankFrom} through ${rankTo} (${includeTies ? 'including tied entries at the cutoff' : 'strict count'}) in draft state while keeping any previously shortlisted individual finalists.`
        }
        confirmLabel="Apply Shortlist"
        variant={confirmBatchMode === 'replace_with_range' ? 'warning' : 'primary'}
        busy={busyAction}
        onCancel={() => setConfirmBatchMode(null)}
        onConfirm={handleBatchConfirm}
      />

      <ConfirmModal
        open={confirmPublishAction !== null}
        title={
          confirmPublishAction === 'publish'
            ? 'Publish Shortlist & Evaluation Completed Status?'
            : 'Revoke Published Shortlist & Evaluation Status?'
        }
        description={
          confirmPublishAction === 'publish'
            ? `This will update ONLY the ${finalistCount} shortlisted delegate(s) in ${selectedEvent.name} to "Evaluation Completed" + "Shortlisted Finalist" (unlocking Finals once open). Non-shortlisted delegates will NOT be updated and will continue seeing "Final submission received".`
            : `This will hide the published shortlist & "Evaluation Completed" status from all ${publishedCount} delegate(s) in ${selectedEvent.name}, reverting their dashboard back to "Final submission received".`
        }
        confirmLabel={
          confirmPublishAction === 'publish'
            ? 'Publish Shortlist & Status'
            : 'Revoke Published Status'
        }
        variant={confirmPublishAction === 'publish' ? 'primary' : 'danger'}
        busy={busyAction}
        onCancel={() => setConfirmPublishAction(null)}
        onConfirm={handleConfirmPublishOrRevokeAll}
      />
    </div>
  );
}


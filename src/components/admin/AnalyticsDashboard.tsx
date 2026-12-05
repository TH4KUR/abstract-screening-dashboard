import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useEventContext } from '../../hooks/useEventContext';
import { useTheme } from '../../hooks/useTheme';
import { fetchEventAnalytics } from '../../services/rankingService';
import { EventAnalytics, SubmissionRound } from '../../types/domain';

export function AnalyticsDashboard() {
  const { events, selectedEventId, selectedEvent, selectedRound } = useEventContext();
  const { isDark } = useTheme();
  const [filterEventId, setFilterEventId] = useState<string>('all');
  const [round, setRound] = useState<SubmissionRound>('prelims');
  const [data, setData] = useState<EventAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const selectedFilterEvent =
    filterEventId === 'all' ? null : events.find((e) => e.id === filterEventId) ?? null;

  useEffect(() => {
    if (selectedFilterEvent && selectedFilterEvent.round_mode !== 'prelims_and_finals' && round === 'finals') {
      setRound('prelims');
    }
  }, [selectedFilterEvent, round]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const stats = await fetchEventAnalytics(
        filterEventId === 'all' ? undefined : filterEventId,
        round,
      );
      setData(stats);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading analytics');
    } finally {
      setLoading(false);
    }
  }, [filterEventId, round]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
      <div className="card">
        <div className="section-header">
          <h2 style={{ fontSize: 'clamp(1rem, 0.94rem + 0.35vw, 1.15rem)' }}>
            Platform &amp; Event Analytics (Live Database)
          </h2>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            {selectedEventId && filterEventId !== selectedEventId && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setFilterEventId(selectedEventId);
                  if (selectedEvent?.round_mode === 'prelims_and_finals') {
                    setRound(selectedRound);
                  } else {
                    setRound('prelims');
                  }
                }}
              >
                Use Active Event ({selectedEvent?.name})
              </button>
            )}
            <select
              aria-label="Filter analytics by event"
              className="select"
              style={{ width: 'auto', minWidth: 0, maxWidth: '100%' }}
              value={filterEventId}
              onChange={(e) => setFilterEventId(e.target.value)}
            >
              <option value="all">All Events</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                </option>
              ))}
            </select>
            {(filterEventId === 'all' || selectedFilterEvent?.round_mode === 'prelims_and_finals') && (
              <select
                aria-label="Filter analytics by round"
                className="select"
                style={{ width: 'auto', minWidth: 0, maxWidth: '100%' }}
                value={round}
                onChange={(e) => setRound(e.target.value as SubmissionRound)}
              >
                <option value="prelims">Prelims / Main Round</option>
                <option value="finals">Finals Round</option>
              </select>
            )}
          </div>
        </div>

        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        {loading || !data ? (
          <div
            role="status"
            aria-live="polite"
            style={{
              minHeight: '360px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '10px',
              color: 'var(--text-muted)',
              fontSize: '14px',
            }}
          >
            <div className="spinner" aria-hidden="true" style={{ width: '24px', height: '24px' }} />
            <span>Loading analytics...</span>
          </div>
        ) : (
          <>
            <div className="plasma-kpi-grid" style={{ marginBottom: '20px' }}>
              {[
                { label: 'Total Registered', value: data.total_registered },
                { label: 'Completed Submissions', value: data.completed_submissions },
                { label: 'Pending Submissions', value: data.pending_submissions },
                { label: 'Completed Evaluations', value: data.completed_evaluations },
                { label: 'Pending Evaluations', value: data.pending_evaluations },
                { label: 'Evaluation Completion', value: `${data.evaluation_completion_pct}%` },
                { label: 'Average Score', value: data.average_score },
              ].map((kpi) => (
                <div key={kpi.label} className="plasma-kpi-card">
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                    {kpi.label}
                  </div>
                  <div
                    style={{
                      fontSize: 'clamp(1.25rem, 1.1rem + 0.65vw, 1.5rem)',
                      fontWeight: 800,
                      color: 'var(--primary)',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {kpi.value}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid-auto-charts">
              <div style={{ border: '1px solid var(--border)', borderRadius: '8px', padding: '14px', background: 'var(--surface-subtle)' }}>
                <h3 style={{ fontSize: '14px', marginBottom: '12px' }}>Score Distribution</h3>
                <div className="analytics-chart-wrap">
                  <ResponsiveContainer>
                    <BarChart data={data.score_distribution}>
                      <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#2f3943' : '#dce4ea'} />
                      <XAxis dataKey="range" tick={{ fill: isDark ? '#9da8b3' : '#566873', fontSize: 12 }} stroke={isDark ? '#323d47' : '#d5dde3'} />
                      <YAxis allowDecimals={false} tick={{ fill: isDark ? '#9da8b3' : '#566873', fontSize: 12 }} stroke={isDark ? '#323d47' : '#d5dde3'} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: isDark ? '#242c34' : '#ffffff',
                          borderColor: isDark ? '#3a4652' : '#d5dde3',
                          color: isDark ? '#eff0f1' : '#1c2e38',
                          borderRadius: '8px',
                        }}
                      />
                      <Bar dataKey="count" fill={isDark ? '#299ead' : '#1f7e8c'} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div style={{ border: '1px solid var(--border)', borderRadius: '8px', padding: '14px', background: 'var(--surface-subtle)' }}>
                <h3 style={{ fontSize: '14px', marginBottom: '12px' }}>
                  Judge-Wise Evaluation Progress
                </h3>
                <div className="analytics-chart-wrap">
                  <ResponsiveContainer>
                    <BarChart data={data.judge_progress}>
                      <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#2f3943' : '#dce4ea'} />
                      <XAxis dataKey="judge_name" tick={{ fill: isDark ? '#9da8b3' : '#566873', fontSize: 12 }} stroke={isDark ? '#323d47' : '#d5dde3'} />
                      <YAxis allowDecimals={false} tick={{ fill: isDark ? '#9da8b3' : '#566873', fontSize: 12 }} stroke={isDark ? '#323d47' : '#d5dde3'} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: isDark ? '#242c34' : '#ffffff',
                          borderColor: isDark ? '#3a4652' : '#d5dde3',
                          color: isDark ? '#eff0f1' : '#1c2e38',
                          borderRadius: '8px',
                        }}
                      />
                      <Bar dataKey="completed_count" fill={isDark ? '#4cd4e2' : '#32b8c6'} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}


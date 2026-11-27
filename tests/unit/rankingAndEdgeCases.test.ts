import { describe, expect, it } from 'vitest';

function computeCompetitionRanks(
  items: Array<{ id: string; avgScore: number | null; submittedAt: string }>,
) {
  const sorted = [...items].sort((a, b) => {
    if (a.avgScore === null && b.avgScore === null) {
      return a.submittedAt.localeCompare(b.submittedAt);
    }
    if (a.avgScore === null) return 1;
    if (b.avgScore === null) return -1;
    if (b.avgScore !== a.avgScore) return b.avgScore - a.avgScore;
    return a.submittedAt.localeCompare(b.submittedAt);
  });

  let currentRank = 0;
  let prevScore: number | null | undefined = undefined;
  return sorted.map((item, idx) => {
    if (item.avgScore !== prevScore || idx === 0) {
      currentRank = idx + 1;
      prevScore = item.avgScore;
    }
    return { ...item, rank: currentRank, rowPosition: idx + 1 };
  });
}

describe('ranking & finalist cutoff edge cases', () => {
  it('assigns standard competition ranks and detects boundary ties', () => {
    const ranked = computeCompetitionRanks([
      { id: 'p1', avgScore: 38, submittedAt: '2026-01-01T10:00:00Z' },
      { id: 'p2', avgScore: 35, submittedAt: '2026-01-01T10:01:00Z' },
      { id: 'p3', avgScore: 35, submittedAt: '2026-01-01T10:02:00Z' },
      { id: 'p4', avgScore: 30, submittedAt: '2026-01-01T10:03:00Z' },
    ]);

    expect(ranked.map((r) => [r.id, r.rank])).toEqual([
      ['p1', 1],
      ['p2', 2],
      ['p3', 2],
      ['p4', 4],
    ]);

    // Range 1..2 including ties selects p1, p2, p3
    const withTies = ranked.filter((r) => r.rank >= 1 && r.rank <= 2);
    expect(withTies.map((r) => r.id)).toEqual(['p1', 'p2', 'p3']);

    // Strict top 2 selects p1, p2
    const strictTop = ranked.filter((r) => r.rowPosition >= 1 && r.rowPosition <= 2);
    expect(strictTop.map((r) => r.id)).toEqual(['p1', 'p2']);
  });
});


import { describe, expect, it } from 'vitest';
import { JudgingCriterion } from '../../src/types/domain';
import { computeWeightedTotal, validateRubricDraft } from '../../src/utils/scoring';

const CRITERIA: JudgingCriterion[] = [
  {
    id: 'c1',
    rubric_version_id: 'rv1',
    name: 'Relevance',
    description: null,
    criterion_type: 'numeric_scale',
    min_score: 1,
    max_score: 10,
    weight: 2,
    is_mandatory: true,
    comment_required: false,
    sort_order: 0,
  },
  {
    id: 'c2',
    rubric_version_id: 'rv1',
    name: 'Decision',
    description: null,
    criterion_type: 'binary_decision',
    min_score: 0,
    max_score: 1,
    weight: 5,
    is_mandatory: true,
    comment_required: true,
    sort_order: 1,
  },
];

describe('scoring utilities', () => {
  it('computes weighted total across numeric and binary criteria', () => {
    const total = computeWeightedTotal(CRITERIA, {
      c1: { score_numeric: 8 },
      c2: { score_label: 'Accept', comment: 'Strong paper' },
    });
    expect(total).toBe(21); // 8*2 + 1*5
  });

  it('enforces mandatory scores, numeric bounds, and required comments', () => {
    expect(validateRubricDraft(CRITERIA, { c1: { score_numeric: 8 } })).toMatch(/Accept or Reject/);
    expect(
      validateRubricDraft(CRITERIA, {
        c1: { score_numeric: 12 },
        c2: { score_label: 'Accept', comment: 'Good' },
      }),
    ).toMatch(/between 1 and 10/);
    expect(
      validateRubricDraft(CRITERIA, {
        c1: { score_numeric: 8 },
        c2: { score_label: 'Reject', comment: '' },
      }),
    ).toMatch(/enter a comment/);
    expect(
      validateRubricDraft(CRITERIA, {
        c1: { score_numeric: 8 },
        c2: { score_label: 'Accept', comment: 'Well structured' },
      }),
    ).toBeNull();
  });
});


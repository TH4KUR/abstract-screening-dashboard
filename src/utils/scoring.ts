import { JudgingCriterion } from '../types/domain';

export interface CriterionDraftValue {
  score_numeric?: number | null;
  score_label?: string | null;
  comment?: string;
}

export function computeWeightedTotal(
  criteria: JudgingCriterion[],
  drafts: Record<string, CriterionDraftValue>,
): number {
  let total = 0;
  for (const c of criteria) {
    const val = drafts[c.id];
    if (!val) continue;
    if (c.criterion_type === 'numeric_scale' && typeof val.score_numeric === 'number') {
      total += val.score_numeric * Number(c.weight);
    } else if (c.criterion_type === 'binary_decision' && val.score_label) {
      total += (val.score_label === 'Accept' ? 1 : 0) * Number(c.weight);
    }
  }
  return Number(total.toFixed(2));
}

export function validateRubricDraft(
  criteria: JudgingCriterion[],
  drafts: Record<string, CriterionDraftValue>,
): string | null {
  for (const c of criteria) {
    const val = drafts[c.id];
    if (c.criterion_type === 'numeric_scale') {
      const hasScore = val?.score_numeric !== undefined && val?.score_numeric !== null;
      if (c.is_mandatory && !hasScore) {
        return `Please select a score for "${c.name}".`;
      }
      if (
        hasScore &&
        (val!.score_numeric! < c.min_score || val!.score_numeric! > c.max_score)
      ) {
        return `Score for "${c.name}" must be between ${c.min_score} and ${c.max_score}.`;
      }
    } else {
      const hasLabel = val?.score_label === 'Accept' || val?.score_label === 'Reject';
      if (c.is_mandatory && !hasLabel) {
        return `Please select Accept or Reject for "${c.name}".`;
      }
    }

    if (c.comment_required && !(val?.comment ?? '').trim()) {
      return `Please enter a comment for "${c.name}".`;
    }
  }
  return null;
}


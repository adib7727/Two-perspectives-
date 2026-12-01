// Score = 10 × Positive / (Positive + 1.5 × Negative)
// Returns null ("Not Rated") when no adjectives are selected.
export function computeScore(positive, negative) {
  const p = Number(positive) || 0;
  const n = Number(negative) || 0;
  if (p + n === 0) return null;
  const raw = (10 * p) / (p + 1.5 * n);
  return Math.round(raw * 10) / 10;
}

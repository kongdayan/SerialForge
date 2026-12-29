import { verifyRule } from './RuleVerifier';
import { applyIntent } from './inference/intent';
import { counter, observe, binaryFields, type Observation } from './inference/structures';
import type { SampleSnapshot } from './SampleSnapshot';

export function verifyCandidate(field: Observation, snapshot: SampleSnapshot) {
  const stats = verifyRule(field.rule, snapshot.frames, field.expected);
  const { rule, warning } = field;
  const checked =
    stats.accepted &&
    !warning &&
    !counter.test(rule.name) &&
    (rule.mode !== 'csv-column' || stats.matchedFrames >= 3);
  return { ...field, stats, checked };
}
export type Candidate = ReturnType<typeof verifyCandidate>;
export function analyzeLogs(snapshot: SampleSnapshot, hint = '') {
  const fields = snapshot.format === 'hex' ? binaryFields(snapshot.frames) : observe(snapshot.frames);
  const { active, unknown } = applyIntent(
    fields.map((f) => f.rule),
    hint,
  );
  const candidates: Candidate[] = [];
  let rejected = 0;
  for (const field of fields) {
    if (!active.includes(field.rule)) continue;
    try {
      const candidate = verifyCandidate(field, snapshot);
      if (candidate.stats.accepted) {
        candidates.push(candidate);
        continue;
      }
    } catch {
      /* Malformed or oversized structures never enter live processing. */
    }
    rejected++;
  }
  return { candidates, unknown, rejected };
}

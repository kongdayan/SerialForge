import { z } from 'zod';
import {
  binaryTypes,
  CustomExtractorEngine,
  type ExtractorRule,
  type BinaryType,
} from './CustomExtractorEngine';
import type { SampleFrame } from './SampleSnapshot';

const label = z.string().trim().min(1).max(96),
  num = z.number().finite().optional();
const base = z
  .object({
    id: label,
    name: label,
    unit: z.string().max(32).optional(),
    precision: z.number().int().min(0).max(6).optional(),
    scale: num,
    offset: num,
    lowAlarm: num,
    highAlarm: num,
    plotInScope: z.boolean().optional(),
    numericOnly: z.boolean().optional(),
    preprocess: z
      .object({ stripAnsi: z.boolean(), stripTimestamp: z.boolean(), stripLogLevel: z.boolean() })
      .strict()
      .partial()
      .optional(),
  })
  .strict();
const token = z.string().min(1).max(512);
export const ruleSchema = z
  .discriminatedUnion('mode', [
    base.extend({ mode: z.literal('json-path'), path: token }),
    base.extend({ mode: z.literal('prefix'), prefix: token, keyBoundary: z.boolean().optional() }),
    base.extend({
      mode: z.literal('csv-column'),
      colIndex: z.number().int().min(1).max(32),
      delimiter: z.enum([',', ';', 'whitespace']),
      columns: z.number().int().min(2).max(32).optional(),
    }),
    base.extend({ mode: z.literal('pattern'), pattern: token, regex: z.boolean().optional() }),
    base.extend({
      mode: z.literal('binary-offset'),
      header: token.optional(),
      byteOffset: z.number().int().min(0).max(1024),
      dataType: z.enum(binaryTypes as [BinaryType, ...BinaryType[]]),
    }),
  ])
  .refine((r) => (r.lowAlarm ?? -Infinity) <= (r.highAlarm ?? Infinity), '报警上下限无效');
export type Expected = Map<number, string | number>;
export function verifyRule(input: unknown, frames: SampleFrame[], expected: Expected) {
  const rule: ExtractorRule = ruleSchema.parse(input);
  if (rule.mode === 'pattern' && rule.regex) {
    if (new RegExp('(?:' + rule.pattern + ')|').exec('')!.length !== 2) throw Error('仅支持单捕获组');
  }
  const engine = new CustomExtractorEngine([{ ...rule, plotInScope: false }], 16);
  const { stats } = engine.points.get(rule.id)!;
  const examples: (string | number)[] = [];
  let matchedFrames = 0,
    numericHits = 0,
    falseMatches = 0,
    totalFrames = 0;
  frames.forEach((frame, i) => {
    if (frame.direction !== 'rx') return;
    totalFrames++;
    const before = stats.count;
    if (rule.mode === 'binary-offset') {
      if (frame.bytes) engine.processBytes(frame.bytes);
    } else engine.processLine(frame.text);
    if (before === stats.count) return;
    matchedFrames++;
    const value = stats.value!,
      raw = expected.get(i);
    const wanted = typeof raw === 'number' ? raw * (rule.scale ?? 1) + (rule.offset ?? 0) : raw;
    if (value !== wanted || stats.count !== before + 1) falseMatches++;
    if (typeof value === 'number') numericHits++;
    if (examples.length < 4) examples.push(value);
    else examples[3] = value;
  });
  return {
    totalFrames,
    eligibleFrames: expected.size,
    matchedFrames,
    numericHits,
    falseMatches,
    examples,
    min: stats.min,
    max: stats.max,
    accepted: matchedFrames > 0 && matchedFrames === expected.size && !falseMatches,
  };
}

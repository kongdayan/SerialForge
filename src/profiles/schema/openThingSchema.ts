import { z } from 'zod';

export const dialectSchema = z.enum(['at', 'kv', 'cli', 'ndjson', 'hex']);
export const eolSchema = z.enum(['CRLF', 'LF', 'CR', 'NUL', 'NONE']);
const template = z.string().min(1).max(4096);
const templates = z.object({ get: template, set: template, exec: template });
export const dialectConfigSchema = z.object({ dialect: dialectSchema, templates });
const identifier = z.string().regex(/^[a-zA-Z][\w.-]*$/);
export const fieldSchema = z.object({
  key: identifier,
  label: z.string(),
  type: z.enum(['string', 'number']),
  required: z.boolean().optional(),
  secret: z.boolean().optional(),
  minLength: z.number().int().nonnegative().optional(),
  maxLength: z.number().int().positive().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
});
const completion = z.enum(['ack-only', 'value-and-ack', 'value-only']);
const operationOptions = z.object({ eol: eolSchema.optional(), completion: completion.optional() });
const transaction = z
  .object({
    completion,
    timeoutMs: z.number().int().positive(),
    idempotent: z.boolean(),
    retry: z.number().int().min(0).max(3),
  })
  .refine((t) => t.idempotent || t.retry === 0, '非幂等指令不可重试');
const item = z.object({
  id: identifier,
  key: identifier,
  reg: z.number().int().min(0).max(65535).optional(),
  legacyId: z.string().min(1),
  name: z.string().min(1),
  group: z.string(),
  tx: templates.partial().optional(),
  transaction,
  operations: z
    .object({
      get: operationOptions.optional(),
      set: operationOptions.optional(),
      exec: operationOptions.optional(),
    })
    .optional(),
  rx: z
    .object({
      pendingOnly: z.boolean().optional(),
      unsolicited: template.optional(),
      response: template.optional(),
      success: template.optional(),
      error: template.optional(),
      telemetry: z.object({ format: z.literal('json'), path: identifier }).optional(),
    })
    .optional(),
});
export const attributeSchema = item
  .extend({
    type: z.enum(['number', 'string', 'composite']),
    unit: z.string().optional(),
    access: z.array(z.enum(['get', 'set'])).nonempty(),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().positive().optional(),
    widget: z.string().optional(),
    fields: z.array(fieldSchema).optional(),
  })
  .refine((a) => a.type !== 'composite' || a.fields?.length, '缺少复合字段');
export const actionSchema = item;
export const channelSchema = z.object({
  id: identifier,
  name: z.string(),
  path: identifier,
  attributeId: identifier.optional(),
  unit: z.string(),
  color: z.string(),
  precision: z.number().int().min(0).max(8),
});
export const openThingSchema = z
  .object({
    schemaVersion: z.literal(2),
    version: z.string().min(1).optional(),
    id: identifier,
    name: z.string(),
    dialect: dialectSchema,
    encoding: z.enum(['utf-8', 'ascii', 'gbk']),
    templates: z.record(dialectSchema, templates).optional(),
    justFloatChannels: z.number().int().min(1).max(32).optional(),
    eol: eolSchema,
    enabledDemuxers: z.array(z.string()),
    attributes: z.array(attributeSchema).max(512),
    actions: z.array(actionSchema).max(512),
    channels: z.array(channelSchema).min(1).max(32),
  })
  .refine(
    (p) =>
      new Set([...p.attributes, ...p.actions].map((i) => i.id)).size ===
      p.attributes.length + p.actions.length,
    '重复物模型 ID',
  );
export type OpenThingProfile = z.infer<typeof openThingSchema>;
export type Attribute = z.infer<typeof attributeSchema>;
export type Action = z.infer<typeof actionSchema>;
export type CompositeField = z.infer<typeof fieldSchema>;
export type Channel = z.infer<typeof channelSchema>;
export type Dialect = z.infer<typeof dialectSchema>;
export type DialectConfig = z.infer<typeof dialectConfigSchema>;
export type Operation = keyof DialectConfig['templates'];
export type Value = string | number | Record<string, string | number>;

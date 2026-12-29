import { z } from 'zod';
import { validateItems } from './profileValidation';
import { openThingSchema } from './schema/openThingSchema';
import { CustomExtractorEngine, type ExtractorRule } from '../core/extractor/CustomExtractorEngine';

export type ProfileOrigin =
  'builtin-demo' | 'blank' | 'shared' | 'saved' | 'imported' | 'discovered' | 'capture';
const binding = z.object({
  id: z.string().regex(/^[a-zA-Z][\w.-]*$/),
  ruleId: z.string().min(1),
  name: z.string().trim().min(1),
  group: z.string(),
  unit: z.string().optional(),
  type: z.enum(['string', 'number']),
});
export type PassiveBinding = z.infer<typeof binding>;
export function checkBindings(items: { id: string }[], bindings: PassiveBinding[]) {
  const seen = new Set(items.map((i) => i.id));
  for (const b of bindings) {
    binding.parse(b);
    if (seen.has(b.id)) throw Error('重复标识 ' + b.id);
    seen.add(b.id);
  }
}
const saved = z.object({
  id: z.string(),
  name: z.string().trim().min(1).max(100),
  source: z.enum(['serial', 'usb', 'ble', 'websocket']),
  profile: openThingSchema,
  bindings: z.array(binding),
  rules: z.array(z.custom<ExtractorRule>()).max(32).default([]),
  updatedAt: z.number(),
});
export type SavedHardwareProfile = z.infer<typeof saved>;
const key = 'serialforge.hardwareProfiles.v1',
  assignments = 'serialforge.hardwareAssignments.v1';
let fallback: SavedHardwareProfile[] | undefined;
export function hardwareProfiles() {
  if (fallback) return fallback;
  try {
    return saved.array().parse(JSON.parse(localStorage.getItem(key) ?? '[]'));
  } catch {
    return [];
  }
}
function persist(list: SavedHardwareProfile[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
    fallback = undefined;
    return true;
  } catch {
    fallback = list;
    return false;
  }
}
export function saveHardwareProfile(input: SavedHardwareProfile) {
  const entry = saved.parse(input);
  validateItems(entry.profile);
  checkBindings([...entry.profile.attributes, ...entry.profile.actions], entry.bindings);
  new CustomExtractorEngine(entry.rules, 16);
  return persist([...hardwareProfiles().filter((p) => p.id !== entry.id), entry]);
}
export function deleteHardwareProfile(id: string) {
  return persist(hardwareProfiles().filter((p) => p.id !== id));
}
export function assignHardwareProfile(source: string, id: string) {
  const current = JSON.parse(localStorage.getItem(assignments) ?? '{}');
  localStorage.setItem(assignments, JSON.stringify({ ...current, [source]: id }));
}
export function assignedProfile(source: string) {
  try {
    const id = JSON.parse(localStorage.getItem(assignments) ?? '{}')[source];
    return id ? hardwareProfiles().find((p) => p.source === source && p.id === id) : undefined;
  } catch {
    return;
  }
}

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import legacyAttributes from '../../src/profiles/legacy/deviceAttributes.json';
import legacyActions from '../../src/profiles/legacy/deviceActions.json';
import { migrateLegacyProfile } from '../../src/profiles/migrations/migrateLegacyProfile';
import { openThingSchema } from '../../src/profiles/schema/openThingSchema';

describe('OpenThing v2 Legacy Profile Migration & Schema Guards', () => {
  it('migrates all 15 legacy attributes (7 writable, 8 read-only) and 5 actions with zero data loss', () => {
    const profile = migrateLegacyProfile();
    expect(profile.schemaVersion).toBe(2);
    expect(profile.attributes).toHaveLength(15);
    expect(profile.actions).toHaveLength(5);

    const writable = profile.attributes.filter((a) => a.access.includes('set'));
    const readOnly = profile.attributes.filter((a) => !a.access.includes('set'));
    expect(writable).toHaveLength(7);
    expect(readOnly).toHaveLength(8);

    // Strip #TODO comments from legacyId and canonical id
    for (const item of [...profile.attributes, ...profile.actions]) {
      expect(item.id).not.toContain('#TODO');
      expect(item.legacyId).not.toContain('#TODO');
      expect(item.id).not.toMatch(/^(cmd|attr)[:.]/);
    }

    // Verify every original item is accounted for
    expect(profile.attributes.map((a) => a.name)).toEqual(legacyAttributes.map((a) => a.name.trim()));
    expect(profile.actions.map((a) => a.name)).toEqual(legacyActions.map((a) => a.name.trim()));
  });

  it('marks wifi.config password field as secret and forbids automatic retries on non-idempotent items', () => {
    const profile = migrateLegacyProfile();
    const wifi = profile.attributes.find((a) => a.id === 'wifi.config');
    expect(wifi?.type).toBe('composite');
    const pwdField = wifi?.fields?.find((f) => f.key === 'pwd');
    expect(pwdField?.secret).toBe(true);
    expect(wifi?.transaction.idempotent).toBe(false);
    expect(wifi?.transaction.retry).toBe(0);

    for (const action of profile.actions) {
      expect(action.transaction.idempotent).toBe(false);
      expect(action.transaction.retry).toBe(0);
    }
  });

  it('rejects invalid schema invariants (duplicate IDs or retrying non-idempotent commands)', () => {
    const base = migrateLegacyProfile();
    expect(() =>
      openThingSchema.parse({
        ...base,
        actions: [
          ...base.actions.slice(0, 4),
          {
            ...base.actions[0]!,
          },
        ],
      }),
    ).toThrow(/重复物模型 ID/);

    expect(() =>
      openThingSchema.parse({
        ...base,
        actions: [
          {
            ...base.actions[0]!,
            transaction: {
              ...base.actions[0]!.transaction,
              idempotent: false,
              retry: 2,
            },
          },
        ],
      }),
    ).toThrow(/非幂等指令不可重试/);
  });
});

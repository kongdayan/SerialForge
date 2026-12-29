import { it, expect } from 'vitest';
import { atProfileCandidates } from '../../src/core/at/AtProfileConverter';
import { bluetoothAtLibrary } from '../../src/core/at/bluetoothAtLibrary';
import { inferCommands, mergeCommands, parseProbeResponses } from '../../src/core/discovery/CommandInference';
import {
  ProtocolTemplateEngine,
  compileManual,
} from '../../src/core/protocol/template/ProtocolTemplateEngine';
import { createBlankHardwareProfile } from '../../src/profiles/builtin/blankHardwareProfile';
import { agentOwner, type SampleFrame } from '../../src/core/extractor/SampleSnapshot';
import { useBench } from '../../src/stores/workbench';
import { validateItems } from '../../src/profiles/profileValidation';
import { cleanProfile } from '../../src/profiles/urlCodec';
import { simulateRx } from '../../src/features/protocol-playground/ProtocolPlaygroundModal';

const engine = new ProtocolTemplateEngine();
it.each(bluetoothAtLibrary)(
  'reproduces every non-sensitive catalogue command byte for byte for $id',
  (module) => {
    const rows = atProfileCandidates(module);
    const blank = createBlankHardwareProfile();
    const profile = cleanProfile({ ...blank, ...mergeCommands(blank, rows) });
    validateItems(profile);
    expect(rows.filter((c) => c.checked).every((c) => c.operation === 'get' && !c.warning)).toBe(true);
    for (const entry of module.commands) {
      if (/PIN|PASS|PSWD/.test(entry.command)) continue;
      const row = rows.find((r) =>
        r.evidence.split('\n').some((line) => line.startsWith(entry.command + ' · ')),
      )!;
      const { operation } = row;
      const item = [...profile.attributes, ...profile.actions].find((a) => a.id === row.item.id)!;
      const template = item.tx![operation]!;
      const value = entry.command.slice(template.split('{{')[0]!.length);
      const packet = engine.compile({ item, operation, value, dialect: 'at' });
      expect(packet.bytes, entry.command).toEqual(
        compileManual(entry.command, 'ASCII', entry.eol ?? module.defaultEol).bytes,
      );
      expect(
        simulateRx(profile, item, entry.response ?? 'OK', undefined, operation).status,
        entry.command,
      ).toBe(operation === 'get' ? 'Verified' : 'Ack');
    }
  },
);
it('handles unquoted names, query exceptions and risky commands without enabling writes by default', () => {
  const rows = atProfileCandidates(bluetoothAtLibrary[0]!);
  const name = rows.find((r) => r.item.tx?.set === 'AT+NAME{{raw:value}}')!;
  const compile = (value: string) =>
    engine.compile({ item: name.item, dialect: 'at', operation: 'set', value });
  expect(compile('HMSoft').previewText).toBe('AT+NAMEHMSoft');
  for (const bad of ['one\nAT', 'bad\r', 'a\0', 'ab\u2028c']) expect(() => compile(bad)).toThrow();
  expect(rows.find((r) => r.item.tx?.exec === 'AT+DISC?')?.checked).toBe(false);
  expect(rows.find((r) => r.item.tx?.exec === 'AT+RESET')?.warning).toBeTruthy();
  expect(
    atProfileCandidates(bluetoothAtLibrary.find((m) => m.id === 'hc06')!).find(
      (r) => r.item.tx?.get === 'AT+VERSION',
    )?.checked,
  ).toBe(true);
});
it('separates correlated query, confirmed write, CLI and JSON from passive observations', () => {
  const rx = (text: string): SampleFrame => ({ direction: 'rx', text });
  const tx = (text: string, written = true): SampleFrame => ({
    direction: 'tx',
    text: text + '\r\n',
    written,
  });
  const frames = [
    rx('TEMP=24.5C'),
    tx('AT+VER?'),
    rx('AT+VER?'),
    rx('+VER:1.0.4'),
    rx('OK'),
    tx('AT+BAUD=115200'),
    rx('OK'),
    tx('get temp'),
    rx('25.4'),
    tx('{"cmd":"reboot"}'),
    tx('AT+BAD=2', false),
    rx('OK'),
    tx('AT+FAKE?'),
    rx('OK'),
  ];
  const result = inferCommands({
    owner: agentOwner(useBench.getState()),
    frames,
    format: 'text',
    truncated: false,
  });
  expect(result.commands.map((c) => c.operation)).toEqual(['get', 'set', 'get', 'exec']);
  expect(result.commands[0]?.item).toMatchObject({
    access: ['get'],
    rx: { response: '+VER:{{rest:value}}' },
  });
  expect(result.commands[1]?.item).toMatchObject({ access: ['set'], tx: { set: 'AT+BAUD={{raw:value}}' } });
  expect(result.passive.map((c) => c.rule.name)).toEqual(['TEMP']);
  expect(
    inferCommands({
      owner: agentOwner(useBench.getState()),
      frames: [rx('T=32')],
      format: 'text',
      truncated: false,
    }).commands,
  ).toEqual([]);
  expect(parseProbeResponses(['+VER?', '+RESET', 'OK'], 'LF').map((c) => [c.operation, c.checked])).toEqual([
    ['get', false],
    ['exec', false],
  ]);
});

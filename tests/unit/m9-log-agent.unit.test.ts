import { expect, it, vi, afterEach } from 'vitest';
import { agentOwner, freezeSamples } from '../../src/core/extractor/SampleSnapshot';
import { analyzeLogs } from '../../src/core/extractor/LogRuleAgent';
import { verifyRule } from '../../src/core/extractor/RuleVerifier';
import { useBench } from '../../src/stores/workbench';
import {
  CustomExtractorEngine,
  loadExtractorRules,
  saveExtractorRules,
} from '../../src/core/extractor/CustomExtractorEngine';
import {
  OpenAICompatibleClient,
  ollama,
  parseEnhancement,
  loadTabKey,
  saveTabKey,
} from '../../src/core/agent/OpenAICompatibleClient';
import { agentPreview } from '../../src/core/agent/AgentRedactor';

const paste = (text: string, hex = false) =>
  freezeSamples(agentOwner(useBench.getState()), { paste: text, hex });
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it('normalizes live NDJSON consistently, limits depth, skips unstable arrays and deprioritizes counters', () => {
  const sample = paste(
    '[INF] {"ts":10,"imu":{"adc":[1,2],"status":true},"x":[1],"a":{"b":{"c":{"d":{"e":4}}}}}\n{"ts":11,"imu":{"adc":[3,4],"status":false},"x":[2,3]}',
  );
  const { candidates } = analyzeLogs(sample);
  expect(candidates.map((c) => c.rule.name)).toEqual(['imu.adc.0', 'imu.adc.1', 'imu.status', 'ts']);
  expect(candidates[0]?.stats).toMatchObject({
    matchedFrames: 2,
    numericHits: 2,
    min: 1,
    max: 3,
    falseMatches: 0,
  });
  expect(candidates.at(-1)?.checked).toBe(false);
});
it('uses independent observations to reject a 100% hit rate on the wrong key', () => {
  const snapshot = paste('BAT=4.2 T=25.4C State=ready\nBAT=4.3 T=25.6C State=idle');
  const c = analyzeLogs(snapshot).candidates.find((c) => c.rule.name === 'T')!;
  expect(c.rule).toMatchObject({ mode: 'pattern', unit: 'C' });
  expect(c.stats.examples).toEqual([25.4, 25.6]);
  expect(
    verifyRule({ name: 'T', id: 't', mode: 'prefix', prefix: 'T=' }, snapshot.frames, c.expected),
  ).toMatchObject({ accepted: false, matchedFrames: 2, falseMatches: 2 });
  expect(analyzeLogs(snapshot).candidates.find((c) => c.rule.name === 'State')?.stats.examples).toEqual([
    'ready',
    'idle',
  ]);
});
it('replays typed tagged samples including checksums and ignores unrelated logs', () => {
  const { candidates } = analyzeLogs(paste('$ENV,25.4,61.2*4A\n$ENV,25.6,45*2A\nOK'));
  expect(candidates[1]?.rule).toMatchObject({
    mode: 'pattern',
    pattern: '$ENV,{{number:v0}},{{number:value}}*{{hex:crc}}',
  });
  expect(candidates[1]?.stats.examples).toEqual([61.2, 45]);
});
it.each([', ', '\t', '   ', ';'])(
  'requires three numeric rows with delimiter %j and refuses mixed input',
  (sep) => {
    const row = ['1', '-3.1', '9.8'].join(sep);
    expect(analyzeLogs(paste(row + '\n' + row)).candidates[0]?.checked).toBe(false);
    const c = analyzeLogs(paste([row, row, 'T=2,H=3', row].join('\n'))).candidates[1]!;
    expect(c.rule).toMatchObject({ mode: 'csv-column', colIndex: 2 });
    expect(c.checked).toBe(true);
    expect(c.stats.numericHits).toBe(3);
  },
);
it('compiles multiple timestamped printf clusters against live ANSI text', () => {
  const snapshot = paste(
    '\x1b[31m[1204] Motor speed is 3120 rpm\x1b[0m\n[1205] Motor speed is 3180 rpm\n[12:00:01.123] [INF] Supply 3.3 V',
  );
  const { candidates } = analyzeLogs(snapshot);
  expect(candidates[0]?.rule).toMatchObject({
    mode: 'pattern',
    pattern: 'Motor speed is {{number:value}} rpm',
    unit: 'rpm',
  });
  expect(candidates[0]?.stats.examples).toEqual([3120, 3180]);
  expect(candidates[1]?.stats.examples).toEqual([3.3]);
});
it('interprets scoped alarms, scale, plotting and precision and surfaces unknown hints', () => {
  const snapshot = paste('Voltage: 3100 mV TEMP=30°C\nVoltage: 4200 mV TEMP=31°C');
  const { candidates, unknown } = analyzeLogs(
    snapshot,
    '只提取电压，毫伏转伏，电压低于3.2报警，超过4报警，画波形，保留两位小数，随意猜测',
  );
  expect(unknown).toEqual(['随意猜测']);
  expect(candidates).toHaveLength(1);
  expect(candidates[0]?.rule).toMatchObject({
    unit: 'V',
    scale: 0.001,
    lowAlarm: 3.2,
    highAlarm: 4,
    plotInScope: true,
    precision: 2,
  });
  expect(candidates[0]?.stats.examples).toEqual([3.1, 4.2]);
});
it('never auto-selects binary offsets and requires consistent headers and lengths', () => {
  const c = analyzeLogs(paste('AA 55 01 02\nAA 55 02 03', true)).candidates;
  expect(c[0]).toMatchObject({
    checked: false,
    rule: { header: 'AA 55', byteOffset: 2 },
    stats: { examples: [513, 770] },
  });
  expect(analyzeLogs(paste('AA 55 00\nAB 55 02', true)).candidates).toHaveLength(0);
});
it('caps snapshots and rejects invalid schema, extra keys and unsupported templates', () => {
  expect(paste('X=1\n'.repeat(510)).frames.length).toBe(500);
  expect(paste('测'.repeat(100000)).truncated).toBe(true);
  for (const rule of [
    { mode: 'fake' },
    { mode: 'pattern', pattern: '{{float:value}}' },
    { mode: 'prefix', prefix: 'X=', raw: true },
    { mode: 'pattern', regex: true, pattern: '(1)(2)' },
  ])
    expect(() => verifyRule({ name: 'test', id: 'x', ...rule }, [], new Map())).toThrow();
});
it('preserves append stats, traces and empty lists, rejects a whole invalid batch', () => {
  const rule = { name: 'v', id: 'v', mode: 'prefix' as const, prefix: 'V=', plotInScope: true };
  const engine = new CustomExtractorEngine([rule]);
  engine.processLine('V=1');
  const point = engine.points.get('v');
  engine.applyBatch([{ ...rule, id: 'v2' }], 'append');
  expect(engine.points.get('v')).toBe(point);
  expect(point?.stats.count).toBe(1);
  expect(point?.trace?.length).toBe(1);
  expect(() => engine.applyBatch([{ ...rule, id: 'v3' }, rule], 'append')).toThrow();
  expect(() =>
    engine.applyBatch(
      Array.from({ length: 31 }, (_, i) => ({ ...rule, id: 'c' + i })),
      'append',
    ),
  ).toThrow();
  expect(engine.points.size).toBe(2);
  saveExtractorRules([]);
  expect(loadExtractorRules()).toEqual([]);
});
it('sends exactly the preview with no TX, keys, PINs or credentials and replays descriptors', async () => {
  const snap = paste(
    'T=23\nOK+Get:123456\nwifi_pwd=abcdef\nsecret=xyz\nBearer topsecret\nPIN:9988\n{"token":"dontsend"}',
  );
  snap.frames.push({ direction: 'tx', text: 'privateTX' });
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => ({
    ok: true,
    json: async () => ({
      choices: [
        {
          message: {
            content:
              '```json\n' +
              JSON.stringify({
                fields: [{ field: 'T', name: '温度', template: 'T={{number:value}}' }],
              }) +
              '\n```',
          },
        },
      ],
    }),
  }));
  vi.stubGlobal('fetch', fetch);
  const client = new OpenAICompatibleClient();
  expect(fetch).not.toHaveBeenCalled();
  const hint = 'api_key=badkey';
  const [candidate] = await client.enhance(snap, hint, { baseUrl: ollama, model: 'test', key: 'headerOnly' });
  expect(candidate?.stats.examples).toEqual([23]);
  const [url, options] = fetch.mock.calls[0]!;
  expect(url).toBe(ollama + '/chat/completions');
  expect(JSON.parse(String(options.body)).messages[1].content).toBe(agentPreview(snap, hint));
  expect(String(options.body)).not.toMatch(
    /123456|abcdef|xyz|topsecret|9988|dontsend|privateTX|badkey|headerOnly/,
  );
  expect(localStorage.length + sessionStorage.length).toBe(0);
  saveTabKey(ollama, 'tab', true);
  expect(loadTabKey().key).toBe('tab');
  saveTabKey('https://example.com', '', false);
  expect(loadTabKey().key).toBe('');
});
it('rejects malformed, unsafe and semantically wrong model responses and supports cancellation', async () => {
  const snap = paste('T=1 H=2');
  for (const input of [
    'bad',
    ...['{"regex":"(.*)"}', '{"mode":"fake"}', '{"template":"T={{number:other}} H={{number:value}}"}'].map(
      (s) => JSON.stringify({ fields: [{ field: 'T', name: 't', ...JSON.parse(s) }] }),
    ),
  ])
    expect(() => parseEnhancement(input, snap)).toThrow();
  vi.stubGlobal(
    'fetch',
    (_url: string, o: RequestInit) =>
      new Promise((_, reject) => o.signal?.addEventListener('abort', () => reject(o.signal?.reason))),
  );
  const client = new OpenAICompatibleClient();
  const pending = client.enhance(snap, '', { baseUrl: ollama, key: '', model: 'test' });
  client.cancel();
  await expect(pending).rejects.toThrow();
  await expect(
    client.enhance(snap, '', { baseUrl: ollama, key: '', model: 'test', timeoutMs: 5 }),
  ).rejects.toThrow('超时');
});

it('detects pasted byte dumps, preserves single-element JSON arrays and suppresses future prefix collisions', () => {
  expect(paste('AA 55 01 02\nAA 55 03 04').format).toBe('hex');
  expect(analyzeLogs(paste('[4]\n[6]')).candidates[0]?.stats.examples).toEqual([4, 6]);
  const c = analyzeLogs(paste('T=25C\nT=ERROR\nT=27C')).candidates[0]!;
  expect(c.stats.examples).toEqual([25, 27]);
  const engine = new CustomExtractorEngine([c.rule]);
  engine.processLine('BAT=4.1 T=28C');
  expect(engine.points.get(c.rule.id)?.stats.value).toBe(28);
  // Boot MAC / IPv4 banner lines must never be shredded into fake numeric readings
  expect(
    analyzeLogs(paste('device/00:1A:2B:3C:4D:5E\nConnected to 192.168.1.100')).candidates,
  ).toHaveLength(0);
});

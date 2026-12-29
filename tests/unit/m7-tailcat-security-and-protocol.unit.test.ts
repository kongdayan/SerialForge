import coiServiceWorkerSource from '../../public/coi-serviceworker.js?raw';
import { describe, expect, it, vi } from 'vitest';
import { scrubTerminalLine } from '../../src/core/tailcat/TailcatRedactor';
import {
  FrameType as F,
  HOST_ALLOWED_TYPES,
  MAX_TAILCAT_FRAME_BYTES,
  PROTOCOL,
  TailcatFrameReader,
  VIEWER_ALLOWED_TYPES,
  WINDOW_BYTES,
  encodeFrame,
  validateTailcatShareToken,
} from '../../src/core/tailcat/TailcatProtocol';
import { InMemoryTailcatHub } from '../../src/core/tailcat/InMemoryTailcatHub';
import { setTailcatBackendFactoryForTests } from '../../src/core/tailcat/TailcatWorkerClient';
import { RemoteViewerSession } from '../../src/core/tailcat/RemoteViewerSession';
import { defaultDisclosure, startShare, stopShare } from '../../src/core/tailcat/TailcatShareHost';
import { SessionRuntime } from '../../src/core/session/SessionRuntime';
import { GenericSerialSimulatorTransport } from '../../src/core/transport/simulator/GenericSerialSimulatorTransport';
import { genericSerialProfile } from '../../src/profiles/builtin/genericSerialProfile';

describe('M7 Tailcat security, redaction & protocol boundary unit tests', () => {
  describe('TailcatRedactor.scrubTerminalLine', () => {
    it('redacts JSON secrets while preserving surrounding telemetry fields and non-secret identifiers', () => {
      const jsonLine = '{"ssid":"Lab-IoT-5G","password":"my\\"Secret\\"123","rssi":-48,"ch1":3.31}';
      const scrubbed = scrubTerminalLine(jsonLine);
      expect(scrubbed).not.toContain('Secret');
      expect(scrubbed).toContain('"ssid":"Lab-IoT-5G"');
      expect(scrubbed).toContain('"rssi":-48');
      expect(scrubbed).toContain('"ch1":3.31');
      expect(() => JSON.parse(scrubbed)).not.toThrow();

      // Must NOT false-positive on words merely containing "token" or "auth" substrings.
      const safeTelemetry = '{"max_tokens":128,"unauth":0,"ch1":1.25,"author":"bench"}';
      expect(scrubTerminalLine(safeTelemetry)).toBe(safeTelemetry);
    });

    it('redacts Bluetooth/BLE AT credentials, Bearer tokens, multiple inline keys and unclosed quotes', () => {
      expect(scrubTerminalLine('AT+PSWD="1234"')).toBe('AT+PSWD="[已脱敏]"');
      expect(scrubTerminalLine('+PIN:888888')).toBe('+PIN:[已脱敏]');
      expect(scrubTerminalLine('AT+PIN654321')).toBe('AT+PIN[已脱敏]');
      expect(scrubTerminalLine('AT+PIN?')).toBe('AT+PIN?');
      expect(scrubTerminalLine('AT+CWJAP="OfficeAP","TopSecretWifi!"')).toBe(
        'AT+CWJAP="OfficeAP","[已脱敏]"',
      );
      expect(scrubTerminalLine('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig')).not.toContain(
        'eyJhbGciOiJIUzI1NiJ9',
      );
      const multi = 'user=admin pwd=alpha_secret api_key="beta_secret" mode=ok';
      const out = scrubTerminalLine(multi);
      expect(out).not.toContain('alpha_secret');
      expect(out).not.toContain('beta_secret');
      expect(out).toContain('user=admin');
      expect(out).toContain('mode=ok');

      const unterminated = 'Connecting wifi_pass="half-transmitted-secret-without-closing-quote';
      expect(scrubTerminalLine(unterminated)).not.toContain('half-transmitted-secret');
    });
  });

  describe('TailcatProtocol binary framing & validation invariants', () => {
    it('validates share token length and charset bounds strictly', () => {
      expect(validateTailcatShareToken('tc' + 'A'.repeat(14)).ok).toBe(true);
      expect(validateTailcatShareToken('tc' + 'a_-9'.repeat(120)).ok).toBe(true);
      expect(validateTailcatShareToken('tcshort').ok).toBe(false);
      expect(validateTailcatShareToken('xx' + 'A'.repeat(24)).ok).toBe(false);
      expect(validateTailcatShareToken('tc' + 'A'.repeat(511)).ok).toBe(false);
      expect(validateTailcatShareToken('tc' + 'A'.repeat(20) + '/evil').ok).toBe(false);
    });

    it('preserves NaN sparse channels and rejects Infinity, non-monotonic clocks, and duplicate IDs', () => {
      const reader = new TailcatFrameReader(HOST_ALLOWED_TYPES);
      const encoded = encodeFrame(F.SAMPLES, {
        rev: 1,
        seq: 7,
        channelCount: 3,
        baseTimeUs: 1000,
        stepTimeUs: 500,
        values: Float32Array.of(1.25, Number.NaN, -3.5, 2.5, 0, Number.NaN),
      });
      const [decoded] = reader.push(encoded);
      expect(decoded?.type).toBe(F.SAMPLES);
      if (decoded?.type === F.SAMPLES) {
        expect(decoded.payload.values[0]).toBeCloseTo(1.25);
        expect(Number.isNaN(decoded.payload.values[1]!)).toBe(true);
        expect(decoded.payload.values[2]).toBeCloseTo(-3.5);
        expect(Number.isNaN(decoded.payload.values[5]!)).toBe(true);
      }

      expect(() =>
        encodeFrame(F.SAMPLES, {
          rev: 1,
          seq: 8,
          channelCount: 1,
          baseTimeUs: 1000,
          stepTimeUs: 0,
          timestamps: Float64Array.of(2000, 1999),
          values: Float32Array.of(1, 2),
        }),
      ).toThrow();

      expect(() =>
        encodeFrame(F.SAMPLES, {
          rev: 1,
          seq: 9,
          channelCount: 1,
          baseTimeUs: 1000,
          stepTimeUs: 100,
          values: Float32Array.of(Number.POSITIVE_INFINITY),
        }),
      ).toThrow();

      expect(() =>
        encodeFrame(F.WELCOME, {
          protocol: PROTOCOL,
          version: 1,
          shareGeneration: 'gen-1',
          revision: 1,
          hostTitle: 'Host',
          sourceLabel: 'Sim',
          expiresAtMs: Date.now() + 60000,
          disclosure: defaultDisclosure,
          channels: [
            { id: 'dup', name: 'A', unit: 'V', precision: 2, color: 'cyan' },
            { id: 'dup', name: 'B', unit: 'V', precision: 2, color: 'amber' },
          ],
          metricSchema: [],
        }),
      ).toThrow();
    });

    it('rejects oversized 24-bit frame headers immediately before payload allocation and enforces direction sets', () => {
      const oversizeHeader = new Uint8Array([
        0x53,
        0x46,
        F.TEXT,
        ((MAX_TAILCAT_FRAME_BYTES + 1) >>> 16) & 0xff,
        ((MAX_TAILCAT_FRAME_BYTES + 1) >>> 8) & 0xff,
        (MAX_TAILCAT_FRAME_BYTES + 1) & 0xff,
      ]);
      expect(() => new TailcatFrameReader(HOST_ALLOWED_TYPES).push(oversizeHeader)).toThrow();

      const hello = encodeFrame(F.HELLO, {
        protocol: PROTOCOL,
        version: 1,
        initialCredits: WINDOW_BYTES,
      });
      expect(() => new TailcatFrameReader(HOST_ALLOWED_TYPES).push(hello)).toThrow();
      expect(new TailcatFrameReader(VIEWER_ALLOWED_TYPES).push(hello)).toHaveLength(1);
    });

    it('chunks >64 burst lines and 16-channel waveform bursts cleanly without exceeding frame bounds', async () => {
      vi.useFakeTimers();
      const hub = new InMemoryTailcatHub();
      setTailcatBackendFactoryForTests(hub.factory);
      const sixteenChannels = Array.from({ length: 16 }, (_, i) => ({
        id: 'ch' + (i + 1),
        name: 'CH' + (i + 1),
        path: 'ch' + (i + 1),
        unit: 'V',
        precision: 2,
        color: 'cyan' as const,
      }));
      const runtime = new SessionRuntime(new GenericSerialSimulatorTransport(), {
        ...genericSerialProfile,
        channels: sixteenChannels,
      });
      try {
        const share = await startShare({
          slotIndex: 0,
          runtime,
          disclosure: { metrics: true, waveforms: true, sanitizedTerminal: true },
        });
        const viewer = new RemoteViewerSession(share.listener!.addr);
        await viewer.connect();
        await vi.advanceTimersByTimeAsync(10);
        expect(viewer.state).toBe('connected');

        for (let i = 0; i < 95; i++) runtime.timeline('connect', 'burst-line-' + i);
        await vi.advanceTimersByTimeAsync(60);
        expect(share.stage).toBe('active');
        expect(viewer.logs.view().length).toBe(95);
        viewer.dispose();
      } finally {
        stopShare();
        setTailcatBackendFactoryForTests();
        vi.useRealTimers();
      }
    });
  });

  describe('coi-serviceworker.js cross-origin & HTTP 304 isolation regression guard', () => {
    it('bypasses cross-origin DERP map fetches and handles same-origin 304 null-body responses safely', async () => {
      const source = coiServiceWorkerSource;
      const listeners = new Map<string, (event: unknown) => void>();
      const fetchMock = vi.fn();
      const sandboxSelf = {
        location: new URL('https://kongdayan.github.io/SerialForge/coi-serviceworker.js'),
        skipWaiting: vi.fn(),
        clients: { claim: vi.fn() },
        addEventListener: (type: string, handler: (event: unknown) => void) => {
          listeners.set(type, handler);
        },
      };
      const runner = new Function('self', 'fetch', source);
      runner(sandboxSelf, fetchMock);
      const onFetch = listeners.get('fetch')!;
      expect(onFetch).toBeTypeOf('function');

      // 1. Cross-origin conditional GET (https://tailcat.dev/derpmap.json) MUST NOT be intercepted.
      const crossRespondWith = vi.fn();
      onFetch({
        request: new Request('https://tailcat.dev/derpmap.json', {
          headers: { 'If-None-Match': '"etag-1"', 'Tailcat-Mode': 'server' },
        }),
        respondWith: crossRespondWith,
      });
      expect(crossRespondWith).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();

      // 2. Same-origin HTTP 304 response MUST pass null body without throwing TypeError.
      fetchMock.mockResolvedValueOnce({
        status: 304,
        statusText: 'Not Modified',
        type: 'basic',
        headers: new Headers({ ETag: '"v1"' }),
        body: new ReadableStream(),
      });
      let rewrittenPromise: Promise<Response> | undefined;
      onFetch({
        request: new Request('https://kongdayan.github.io/SerialForge/index.html'),
        respondWith: (p: Promise<Response>) => {
          rewrittenPromise = p;
        },
      });
      const res304 = await rewrittenPromise!;
      expect(res304.status).toBe(304);
      expect(res304.body).toBeNull();
      expect(res304.headers.get('Cross-Origin-Embedder-Policy')).toBe('credentialless');
      expect(res304.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    });
  });
});

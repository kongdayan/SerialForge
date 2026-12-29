// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { normalizeUuid } from '../../src/core/transport/ble/WebBluetoothTransport';
import { checkBridgeUrl } from '../../src/core/transport/websocket/WebSocketBridgeTransport';

describe('M3 BLE UUID Normalizer & WebSocket Mixed-Content Security Guard', () => {
  it('normalizes 16-bit and 128-bit BLE UUIDs and rejects malformed identifiers', () => {
    expect(normalizeUuid('FFE0')).toBe('0000ffe0-0000-1000-8000-00805f9b34fb');
    expect(normalizeUuid('  6E400001-B5A3-F393-E0A9-E50E24DCCA9E ')).toBe(
      '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
    );
    expect(() => normalizeUuid('123')).toThrow(/BLE UUID/);
    expect(() => normalizeUuid('not-a-uuid')).toThrow(/BLE UUID/);
  });

  it('enforces HTTPS Mixed-Content rules while permitting loopback ws:// and remote wss://', () => {
    expect(checkBridgeUrl('ws://127.0.0.1:8787', 'https:')).toBe('ws://127.0.0.1:8787/');
    expect(checkBridgeUrl('ws://localhost:8787', 'https:')).toBe('ws://localhost:8787/');
    expect(checkBridgeUrl('ws://[::1]:8787', 'https:')).toBe('ws://[::1]:8787/');
    expect(checkBridgeUrl('wss://192.168.31.104:8443/serial', 'https:')).toBe(
      'wss://192.168.31.104:8443/serial',
    );

    // Non-loopback ws:// from an HTTPS GitHub Pages origin must be blocked with clear guidance
    expect(() => checkBridgeUrl('ws://192.168.31.104:8787', 'https:')).toThrow(/Mixed Content/);
    // HTTP / file: local origin allows LAN ws://
    expect(checkBridgeUrl('ws://192.168.31.104:8787', 'http:')).toBe('ws://192.168.31.104:8787/');

    // Reject non-websocket schemes, embedded credentials, and URL fragments
    expect(() => checkBridgeUrl('https://127.0.0.1:8787', 'https:')).toThrow(/有效的 ws/);
    expect(() => checkBridgeUrl('ws://admin:secret@127.0.0.1:8787', 'http:')).toThrow(/有效的 ws/);
    expect(() => checkBridgeUrl('ws://127.0.0.1:8787#frag', 'http:')).toThrow(/有效的 ws/);
  });
});

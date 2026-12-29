import { FrameStore, RingBuffer } from '../telemetry/RingBuffer';
import {
  FrameType as F,
  HOST_ALLOWED_TYPES,
  PROTOCOL,
  TailcatFrameReader,
  WINDOW_BYTES,
  encodeFrame,
  consumesCredit,
  validateTailcatShareToken,
  type TailcatFrame,
  type TailcatWelcome,
  type TailcatMetricsFrame,
} from './TailcatProtocol';
import {
  createTailcatBackend,
  OFFLINE_MESSAGE,
  type BackendEvent,
  type ITailcatTransportBackend,
} from './TailcatWorkerClient';

export function takeRemoteViewerRoute() {
  if (!location.hash.startsWith('#tc=')) return;
  const token = location.hash.slice(4);
  try {
    history.replaceState(null, '', location.pathname + location.search);
  } catch {
    // Opaque file origins may disallow the History API even for a hash change.
    location.replace('#');
  }
  return new RemoteViewerSession(token);
}

export class RemoteViewerSession {
  state: 'confirm' | 'connecting' | 'connected' | 'error' | 'closed' = 'confirm';
  error = '';
  readonly fingerprint: string;
  readonly logs = new FrameStore(10000, 4 * 1024 * 1024, true);
  ring = new RingBuffer([], 1);
  welcome?: TailcatWelcome;
  latest?: TailcatMetricsFrame;
  gapCount = 0;
  droppedSamples = 0;
  droppedRecords = 0;
  rxBytes = 0;
  rxBytesPerSec = 0;
  lastPacketAtMs = 0;
  scopeBackend: 'Canvas2D' | 'WebGL2' = 'Canvas2D';
  private backend?: ITailcatTransportBackend;
  private connId?: number;
  private reader = new TailcatFrameReader(HOST_ALLOWED_TYPES);
  private timer?: ReturnType<typeof setInterval>;
  private pendingCredit = 0;
  private creditBusy = false;
  constructor(private token: string) {
    const valid = validateTailcatShareToken(token);
    this.fingerprint = valid.ok ? 'tc••••…' + token.slice(-4) : 'tc••••…••••';
    if (__SERIALFORGE_SINGLEFILE__ || !valid.ok) {
      this.state = 'error';
      this.error = !__SERIALFORGE_SINGLEFILE__ && !valid.ok ? valid.error : OFFLINE_MESSAGE;
      this.token = '';
    }
  }
  get hostStale() {
    return this.state === 'connected' && Date.now() - this.lastPacketAtMs > 5000;
  }
  get metricsRows() {
    return (
      this.welcome?.metricSchema.map((c) => ({
        ...c,
        status: '等待',
        count: 0,
        ...this.latest?.rows.find((r) => r.id === c.id),
      })) ?? []
    );
  }
  get channels() {
    return this.welcome?.channels.map((c) => ({ ...c, path: c.id })) ?? [];
  }
  freeze(hold: boolean) {
    return hold ? this.ring.snapshot() : null;
  }
  clearLogs() {
    this.logs.clear();
  }
  clearTelemetry() {
    this.ring.clear();
  }
  async connect() {
    if (this.state !== 'confirm') return;
    this.state = 'connecting';
    try {
      const backend = (this.backend = createTailcatBackend((e) => this.event(e)));
      await backend.init();
      if (!this.backend) return;
      const addr = this.token;
      this.token = '';
      if (await backend.validateAddr(addr)) return this.fail('无效的 Tailcat 地址或不受信任的中继');
      if (!this.backend) return;
      const { connId } = await backend.dial(addr);
      if (!this.backend) return;
      this.connId = connId;
      let then = Date.now(),
        prev = 0;
      this.lastPacketAtMs = then;
      this.timer = setInterval(() => {
        const now = Date.now();
        this.rxBytesPerSec = Math.round(((this.rxBytes - prev) * 1000) / Math.max(1, now - then));
        then = now;
        prev = this.rxBytes;
        if (this.welcome && now >= this.welcome.expiresAtMs) this.fail('分享已到期');
        else if (now - this.lastPacketAtMs >= (this.welcome ? 45000 : 10000)) this.fail('等待主机响应超时');
      }, 1000);
      await backend.write(
        connId,
        encodeFrame(F.HELLO, { protocol: PROTOCOL, version: 1, initialCredits: WINDOW_BYTES }),
      );
    } catch {
      if (this.state === 'connecting') this.fail('无法连接主机，请检查分享链接是否仍有效');
    }
  }
  private event(e: BackendEvent) {
    if (!this.backend) return;
    if (e.type === 'fatal') return this.fail(e.error);
    if (e.type === 'accept') return this.fail('链路方向错误');
    if (e.type === 'closed') return this.fail('远程链路已断开');
    if (e.connId !== this.connId) return;
    this.rxBytes += e.bytes.length;
    try {
      for (const frame of this.reader.push(e.bytes)) {
        this.apply(frame);
        if (consumesCredit(frame.type)) this.pendingCredit += frame.wireBytes;
        if (!this.backend) return;
        this.lastPacketAtMs = Date.now();
      }
      this.credit();
    } catch {
      this.fail('主机发送了无效的分享数据');
    }
  }
  private credit() {
    if (!this.backend || this.creditBusy || !this.pendingCredit) return;
    const amount = Math.min(this.pendingCredit, WINDOW_BYTES);
    this.pendingCredit -= amount;
    this.creditBusy = true;
    void this.backend.write(this.connId!, encodeFrame(F.CREDIT, amount)).then(
      () => {
        this.creditBusy = false;
        this.credit();
      },
      () => this.fail('远程链路已断开'),
    );
  }
  private apply(f: TailcatFrame) {
    if (f.type === F.END) return this.fail(f.payload.reason);
    if (f.type === F.WELCOME && !this.welcome) {
      this.welcome = f.payload;
      this.ring = new RingBuffer(
        f.payload.channels.map((c) => c.id),
        60000,
      );
      this.state = 'connected';
      return;
    }
    const w = this.welcome;
    if (!w) throw Error();
    switch (f.type) {
      case F.CONFIG: {
        const { rev, channels, metricSchema, disclosure, expiresAtMs, clearHistory } = f.payload;
        if (rev <= w.revision) throw Error();
        if (clearHistory || !disclosure.sanitizedTerminal) this.logs.clear();
        if (clearHistory || !disclosure.metrics) this.latest = undefined;
        if (JSON.stringify(channels) !== JSON.stringify(w.channels))
          this.ring = new RingBuffer(
            channels.map((c) => c.id),
            60000,
          );
        else if (clearHistory || !disclosure.waveforms) this.ring.clear();
        this.welcome = { ...w, revision: rev, channels, metricSchema, disclosure, expiresAtMs };
        return;
      }
      case F.PING:
        void this.backend!.write(this.connId!, encodeFrame(F.PONG, f.payload)).catch(() =>
          this.fail('链路中断'),
        );
        return;
      case F.PONG:
        return;
      case F.METRICS:
        if (
          !w.disclosure.metrics ||
          f.payload.rev !== w.revision ||
          f.payload.rows.some((r) => !w.metricSchema.some((c) => c.id === r.id))
        )
          throw Error();
        this.latest = f.payload;
        return;
      case F.TEXT:
        if (!w.disclosure.sanitizedTerminal || f.payload.rev !== w.revision) throw Error();
        for (const r of f.payload.records)
          this.logs.push({
            ...r,
            kind: r.kind === 'event' ? 'log' : r.kind,
            rawBytes: new TextEncoder().encode(r.text),
          });
        return;
      case F.SAMPLES: {
        const { channelCount, baseTimeUs, stepTimeUs, timestamps, values, rev } = f.payload;
        if (!w.disclosure.waveforms || rev !== w.revision || channelCount !== w.channels.length)
          throw Error();
        const row: Record<string, number> = Object.create(null);
        for (let i = 0; i < values.length / channelCount; i++) {
          const t = timestamps?.[i] ?? baseTimeUs + i * stepTimeUs;
          if (this.ring.length && t < this.ring.time(this.ring.total - 1)) throw Error();
          for (let c = 0; c < channelCount; c++) row[w.channels[c]!.id] = values[i * channelCount + c]!;
          this.ring.push(t, row);
        }
        return;
      }
      case F.GAP:
        if (f.payload.rev !== w.revision) throw Error();
        // Break the trace instead of drawing a line across a lost batch.
        if (f.payload.droppedSamples && this.ring.length)
          this.ring.push(this.ring.time(this.ring.total - 1), {});
        this.gapCount++;
        this.droppedSamples += f.payload.droppedSamples;
        this.droppedRecords += f.payload.droppedRecords;
        return;
      default:
        throw Error();
    }
  }
  private fail(reason: string) {
    if (this.state === 'closed' || this.state === 'error') return;
    this.dispose();
    this.error = reason;
    this.state = 'error';
  }
  dispose() {
    clearInterval(this.timer);
    this.token = '';
    this.state = 'closed';
    this.backend?.dispose();
    this.backend = undefined;
    this.logs.clear();
    this.ring.clear();
    this.latest = undefined;
  }
}

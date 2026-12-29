import { decodeRpc, encodeRpc, type ImprovPacket } from './ImprovCodec';

export class ImprovClient {
  detected = false;
  state = 0;
  url = '';
  private pending?: {
    command: number;
    rows: string[][];
    finish: (error?: unknown) => void;
  };
  constructor(
    private write: (rpc: Uint8Array) => Promise<unknown>,
    private ble = false,
  ) {}
  reset() {
    this.pending?.finish(Error('Improv 连接已关闭'));
    this.detected = false;
    this.state = 0;
    this.url = '';
  }
  receive({ type, payload }: ImprovPacket) {
    if (type === 3) return; // Never retain echoed credentials.
    this.detected = true;
    const p = this.pending;
    if (type === 1) {
      this.state = payload[0] ?? 0;
      if (p?.command === 2) p.finish();
    }
    if (type === 2 && payload[0]) p?.finish(Error('Improv 错误 ' + payload[0]));
    if (type !== 4) return;
    try {
      const { command, fields } = decodeRpc(payload);
      if (command === 1) this.url = fields[0] ?? '';
      if (p?.command !== command) return;
      if (fields.length) {
        if (p.rows.length >= 256) throw Error('扫描结果过多');
        p.rows.push(fields);
      }
      if (this.ble || command !== 4 || !fields.length) p.finish();
    } catch (e) {
      p?.finish(e);
    }
  }
  request(command: 1 | 2 | 3 | 4, fields: string[] = []) {
    if (this.pending) return Promise.reject(Error('Improv 请求进行中'));
    const rpc = encodeRpc(command, fields);
    if (command === 1) this.url = '';
    return new Promise<string[][]>((resolve, reject) => {
      const rows: string[][] = [];
      const finish = (error?: unknown) => {
        if (this.pending?.finish !== finish) return;
        this.pending = undefined;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(rows);
      };
      const timer = setTimeout(() => finish(Error('Improv 响应超时')), 30000);
      this.pending = { command, rows, finish };
      this.write(rpc).catch(finish);
    });
  }
}

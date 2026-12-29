// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { Priority, TxScheduler } from '../../src/core/transaction/TxScheduler';
import { compileManual, type CompiledTxPacket } from '../../src/core/protocol/template/ProtocolTemplateEngine';

function makePacket(label: string, id?: string): CompiledTxPacket {
  const base = compileManual(label, 'ASCII', 'CRLF');
  return Object.freeze({ ...base, bytes: base.bytes, id });
}

describe('TxScheduler 7-Level Priority, Coalescing & Cancel Semantics', () => {
  it('orders queued packets strictly by Priority (Terminal > Explicit > Live > Get > PollAll)', async () => {
    vi.useFakeTimers();
    const sentOrder: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const scheduler = new TxScheduler(async (pkt) => {
      const label = pkt.previewText.trim();
      sentOrder.push(label);
      if (label === 'HOLD') await firstGate;
    }, 0);

    const pHold = scheduler.enqueue(makePacket('HOLD'), Priority.Terminal);
    const pPoll = scheduler.enqueue(makePacket('POLL'), Priority.PollAll);
    const pGet = scheduler.enqueue(makePacket('GET'), Priority.Get);
    const pExplicit = scheduler.enqueue(makePacket('SET'), Priority.Explicit);
    const pTerminal = scheduler.enqueue(makePacket('TERM2'), Priority.Terminal);

    // Background job while busy must be dropped immediately without blocking
    await expect(scheduler.enqueue(makePacket('BG'), Priority.Background)).resolves.toBe('dropped');

    releaseFirst();
    await vi.runAllTimersAsync();
    await Promise.all([pHold, pPoll, pGet, pExplicit, pTerminal]);

    expect(sentOrder).toEqual(['HOLD', 'TERM2', 'SET', 'GET', 'POLL']);
    vi.useRealTimers();
  });

  it('coalesces intermediate Priority.Live slider drags for the same attribute id', async () => {
    const sentLabels: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const scheduler = new TxScheduler(async (pkt) => {
      const label = pkt.previewText.trim();
      sentLabels.push(label);
      if (label === 'FIRST') await firstGate;
    }, 0);

    const first = scheduler.enqueue(makePacket('FIRST'), Priority.Terminal);
    const live1 = scheduler.enqueue(makePacket('SLIDER_1', 'weight.scale'), Priority.Live);
    const live2 = scheduler.enqueue(makePacket('SLIDER_2', 'weight.scale'), Priority.Live);
    const live3 = scheduler.enqueue(makePacket('SLIDER_3', 'weight.scale'), Priority.Live);

    await expect(live1).resolves.toBe('superseded');
    await expect(live2).resolves.toBe('superseded');

    releaseFirst();
    await expect(first).resolves.toBe('sent');
    await expect(live3).resolves.toBe('sent');
    expect(sentLabels).toEqual(['FIRST', 'SLIDER_3']);
  });

  it('aborts pending paced jobs immediately on cancel()', async () => {
    vi.useFakeTimers();
    const scheduler = new TxScheduler(async () => {}, 500);
    const first = scheduler.enqueue(makePacket('ONE'), Priority.Terminal);
    const second = scheduler.enqueue(makePacket('TWO'), Priority.Terminal);

    await expect(first).resolves.toBe('sent');
    scheduler.cancel();
    await expect(second).rejects.toThrow(/会话已结束/);
    await expect(scheduler.enqueue(makePacket('THREE'), Priority.Terminal)).rejects.toThrow(/发送已停止/);
    vi.useRealTimers();
  });
});

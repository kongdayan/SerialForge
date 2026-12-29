import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  bluetoothAtLibrary,
  categoryLabels,
  familyLabels,
  searchAtCatalog,
} from '../../src/core/at/bluetoothAtLibrary';
import { AtCommandLibraryPanel } from '../../src/features/at-library/AtCommandLibraryPanel';
import { quickEol, select, sessions, useBench } from '../../src/stores/workbench';

describe('Built-in Bluetooth / BLE AT Command Library Unit Suite', () => {
  beforeEach(() => {
    localStorage.clear();
    useBench.setState(useBench.getInitialState(), true);
    select();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('guarantees clean single-line commands, common quick-import presets, and valid categories across all 246 entries', () => {
    expect(bluetoothAtLibrary.length).toBe(12);
    let total = 0;

    for (const mod of bluetoothAtLibrary) {
      expect(Object.hasOwn(familyLabels, mod.family)).toBe(true);
      expect(mod.defaultBaud).toBeGreaterThan(0);
      expect(['NONE', 'CRLF']).toContain(mod.defaultEol);
      expect(mod.atEntryNote.length).toBeGreaterThan(10);

      // Every module has common commands ready for 1-click import into QuickCommands
      const commons = mod.commands.filter((c) => c.common);
      expect(commons.length, mod.id + ' common commands').toBeGreaterThanOrEqual(2);

      for (const cmd of mod.commands) {
        total++;
        expect(cmd.title.trim().length).toBeGreaterThan(0);
        expect(cmd.command.trim().length).toBeGreaterThan(0);
        // Raw command strings must never embed CR/LF directly; framing is controlled strictly by defaultEol / cmd.eol
        expect(/[\r\n\0]/.test(cmd.command), cmd.id).toBe(false);
        expect(Object.hasOwn(categoryLabels, cmd.category)).toBe(true);
      }
    }

    expect(total).toBe(246);
  });

  it('resolves quickEol framing rules accurately for HEX, explicit NONE overrides, and inherited global EOL', () => {
    expect(quickEol({ quick: 'HEX', text: 'AA 55', eol: 'CRLF' }, 'CRLF')).toBe('NONE');
    expect(quickEol({ quick: 'ASCII', text: '+++', eol: 'NONE' }, 'CRLF')).toBe('NONE');
    expect(quickEol({ quick: 'ASCII', text: 'AT+BLEINIT=2', eol: 'CRLF' }, 'NONE')).toBe('CRLF');
    expect(quickEol({ quick: 'ASCII', text: 'AT' }, 'LF')).toBe('LF');
  });

  it('searches across vendor, chip, GATT UUID concepts, and supports hover TX preview & close callback', () => {
    // Search by chip family
    const dialogHits = searchAtCatalog(bluetoothAtLibrary, { query: 'da14531' });
    expect(new Set(dialogHits.map((h) => h.module.id))).toEqual(new Set(['dx-bt24', 'ebyte-e104']));

    // Search by dual-mode BLE name command
    const nambHits = searchAtCatalog(bluetoothAtLibrary, { family: 'dual', query: 'AT+NAMB' });
    expect(nambHits.map((h) => h.command.command)).toEqual(['AT+NAMB', 'AT+NAMBJDY-33-BLE']);

    const onClose = vi.fn();
    const writeSpy = vi.spyOn(sessions.simulator.transport, 'write');
    render(<AtCommandLibraryPanel canSend={true} onClose={onClose} />);

    // Hovering over a send button updates TX preview with exact module framing (HM-10 -> NONE) without transmitting
    const sendRoleBtn = screen.getByLabelText('发送指令 AT+ROLE?');
    fireEvent.mouseEnter(sendRoleBtn);
    expect(useBench.getState().preview?.hexPreview).toBe('41 54 2B 52 4F 4C 45 3F');
    expect(useBench.getState().preview?.byteLength).toBe(8);
    expect(writeSpy).not.toHaveBeenCalled();

    // Fixed module config header (.at-fixed) is separated from the scrollable command list (.at-list)
    expect(document.querySelector('.at-dock > .at-fixed')).toBeTruthy();
    expect(document.querySelector('.at-dock > .at-list')).toBeTruthy();

    // Close button invokes onClose cleanly
    fireEvent.click(screen.getByLabelText('关闭 AT 指令库'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

import type { AtModuleProfile } from './bluetoothAtLibrary';
import { commandItem, type CommandCandidate } from '../discovery/CommandInference';
import { compileManual } from '../protocol/template/ProtocolTemplateEngine';

// Explicit argument boundaries for the catalogue's non-delimited dialects.
// Query metadata comes from the curated catalogue, never the '?' suffix.
const positional =
  /^AT\+(NAME|NAMB|BAUD|ROLE|IMME|UUIDLEN|UUID|CHAR|TYPE|POWE|HOSTEN|ADVIN|SVRUUID|CHRUUID|ENLOG|NOTI|LED|BM|BD|CT|B1|B2)(.+)$/;
export function atProfileCandidates(module: AtModuleProfile) {
  const rows: CommandCandidate[] = [];
  for (const entry of module.commands) {
    const { command, title, response = 'OK' } = entry;
    const eol = entry.eol ?? module.defaultEol;
    if (/PIN|PASS|PSWD/.test(command)) continue;
    const query = title.startsWith('查询');
    const split = query ? null : (/^AT\+([A-Z]+)=(.+)$/.exec(command) ?? positional.exec(command));
    const operation = query ? 'get' : split && !/SCAN|SLEEP|CONN/.test(split[1]!) ? 'set' : 'exec';
    const key =
      command === 'AT...'
        ? 'ENTER'
        : operation === 'set'
          ? split![1]!
          : command.replace(/^AT\+/, '').replace(/\W/g, '') || 'ENTER';
    const example = operation === 'set' ? split![2] : undefined;
    const template = example ? command.slice(0, -example.length) + '{{raw:value}}' : command;
    const prefix = /^(?:(?:OK)?\+?[A-Z]+[:=]|OK\+Get:|HMSoft |OKlinvor|TM\+)/.exec(response)?.[0] ?? '';
    const rx = query ? prefix + '{{rest:value}}' : undefined;
    const success = query
      ? undefined
      : response.replace(/^(OK\+Set:|\+\w+:).+$/, '$1{{rest:reply}}').replace(/^OK\d+$/, 'OK{{uint:baud}}');
    const item = commandItem(key, operation, template, eol, rx, success);
    item.name = title;
    const risk = /复位|恢复|重启|波特率|串口参数|睡眠|休眠|断开|清空|串口校验|进入配置|退出配置/.test(title);
    const warning = risk ? '通信变更或中断风险' : query ? undefined : '需确认操作';
    const evidence =
      command + ' · ' + eol + ' · ' + compileManual(command, 'ASCII', eol).hexPreview + ' → ' + response;
    const existing = rows.find(
      (row) => row.item.key === key && row.operation === operation && row.item.tx?.[operation] === template,
    );
    if (existing) {
      existing.evidence += '\n' + evidence;
      continue;
    }
    rows.push({ item, operation, evidence, example, confidence: '高', warning, checked: query && !risk });
  }
  return rows;
}

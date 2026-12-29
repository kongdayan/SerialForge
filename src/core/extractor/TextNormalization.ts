export interface TextPreprocess {
  stripAnsi?: boolean;
  stripTimestamp?: boolean;
  stripLogLevel?: boolean;
}
export const standardText = { stripAnsi: true, stripTimestamp: true, stripLogLevel: true };
export function normalizeText(line: string, options: TextPreprocess = standardText) {
  if (options.stripAnsi)
    line = line
      .replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g, '')
      .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
  if (options.stripTimestamp)
    line = line.replace(
      /^\s*(?:\[(?:\d{4}-\d\d-\d\d[ T])?\d+(?:[:.]\d+)*\](?=\s*\S)|(?:\d{4}-\d\d-\d\d[ T])?\d\d:\d\d:\d\d(?:\.\d+)?Z?\s+)\s*/,
      '',
    );
  if (options.stripLogLevel)
    line = line.replace(
      /^\s*(?:\[(?:INF[O]?|DEBUG|DBG|WARN(?:ING)?|ERR(?:OR)?|TRACE|[DIWE])\]|(?:INFO|DEBUG|WARN|ERROR|TRACE)[: ])\s*/i,
      '',
    );
  return line;
}

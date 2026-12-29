const colors = [
  '#545b66',
  '#ef5350',
  '#32bc79',
  '#e8b230',
  '#498af5',
  '#bc67da',
  '#21b6ca',
  '#b9c1cc',
  '#848d99',
  '#ff7777',
  '#73de98',
  '#ffe188',
  '#85b6ff',
  '#df9aff',
  '#72e3f5',
  '#ffffff',
];
export function parseAnsi(input: string) {
  const spans: { text: string; color?: string; bold: boolean }[] = [];
  let bold = false,
    color: string | undefined;
  let text = '';
  const flush = () => {
    if (text) spans.push({ text, color, bold });
    text = '';
  };
  // Consume whole OSC/DCS strings (including hyperlinks), CSI controls and
  // their C1 forms. Only the foreground/bold SGR subset can affect rendering.
  for (let i = 0; i < input.length;) {
    let code = input.charCodeAt(i++);
    if (code === 27) {
      const next = input.charCodeAt(i++);
      if (next >= 64 && next <= 95) code = next + 64;
      else {
        if (next >= 32 && next <= 47) {
          while (input.charCodeAt(i) >= 32 && input.charCodeAt(i) <= 47) i++;
          i++;
        }
        continue;
      }
    }
    if ([144, 152, 157, 158, 159].includes(code)) {
      while (i < input.length) {
        const end = input.charCodeAt(i++);
        if (end === 7 || end === 156) break;
        if (end === 27 && input[i] === '\\') {
          i++;
          break;
        }
      }
    } else if (code === 155) {
      const start = i;
      while (i < input.length && input.charCodeAt(i) < 64) i++;
      const args = input.slice(start, i);
      if (input[i++] !== 'm' || !/^[\d;]*$/.test(args)) continue;
      flush();
      const params = args.split(';').map(Number);
      for (let j = 0; j < params.length; j++) {
        const n = params[j]!;
        if (n === 0) {
          bold = false;
          color = undefined;
        } else if (n === 1) bold = true;
        else if (n === 22) bold = false;
        else if (n === 39) color = undefined;
        else if (n >= 30 && n <= 37) color = colors[n - 30];
        else if (n >= 90 && n <= 97) color = colors[n - 82];
        else if (n === 38 || n === 48 || n === 58) j += params[j + 1] === 2 ? 4 : 2;
      }
    } else if (code >= 32 && (code < 127 || code > 159)) text += String.fromCharCode(code);
  }
  flush();
  return spans;
}

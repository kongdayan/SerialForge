import { useState, useRef, useEffect } from 'react';
import {
  binaryTypes,
  CustomExtractorEngine,
  defaultRules,
  saveExtractorRules,
  summary,
  type BinaryType,
  type ExtractorRule,
  type Measurement,
} from '../../core/extractor/CustomExtractorEngine';
import { formatHexBytes, parseHexBytes } from '../../core/protocol/hex';
import { message, useBench, useRefresh } from '../../stores/workbench';
import { download } from '../files';

let nextId = 0;
const modes = {
  prefix: '前缀 / 键值',
  'json-path': 'JSON 字段路径',
  'csv-column': '分隔列',
  pattern: '可视化模板 / 正则捕获',
  'binary-offset': '二进制字节偏移',
};
const names = [
  '序号',
  '测点名称',
  '提取规则摘要',
  '当前实时值',
  '单位',
  '最小值',
  '最大值',
  '平均值',
  '采样次数',
  '状态',
];
function csvCell(value: unknown) {
  const s = String(value ?? '');
  const protect = typeof value === 'string' && /^\s*[=+@-]/.test(s);
  return '"' + (protect ? "'" : '') + s.replaceAll('"', '""') + '"';
}
export function monitoringCsv(points: Measurement[]) {
  return (
    '\ufeff' +
    [
      names,
      ...points.map(({ rule: r, stats: s }, i) => [
        i + 1,
        r.name,
        summary(r),
        s.value,
        r.unit,
        s.min,
        s.max,
        s.avg,
        s.count,
        s.status,
      ]),
    ]
      .map((row) => row.map(csvCell).join(','))
      .join('\r\n')
  );
}
function draft(r?: ExtractorRule) {
  return {
    name: r?.name ?? '',
    unit: r?.unit ?? '',
    mode: r?.mode ?? 'prefix',
    prefix: r?.mode === 'prefix' ? r.prefix : '"light":',
    path: r?.mode === 'json-path' ? r.path : 'dht.temp',
    colIndex: String(r?.mode === 'csv-column' ? r.colIndex : 1),
    delimiter: r?.mode === 'csv-column' ? r.delimiter : ',',
    pattern: r?.mode === 'pattern' ? r.pattern : 'Connected to {{ipv4:value}}',
    regex: r?.mode === 'pattern' && !!r.regex,
    dataType: r?.mode === 'binary-offset' ? r.dataType : 'u16le',
    header: r?.mode === 'binary-offset' ? (r.header ?? '') : 'AA 55',
    byteOffset: String(r?.mode === 'binary-offset' ? r.byteOffset : 2),
    scale: String(r?.scale ?? 1),
    offset: String(r?.offset ?? 0),
    precision: String(r?.precision ?? 2),
    lowAlarm: String(r?.lowAlarm ?? ''),
    highAlarm: String(r?.highAlarm ?? ''),
    plotInScope: r?.plotInScope ?? false,
  };
}
function toRule(d: ReturnType<typeof draft>, id: string): ExtractorRule {
  const base = {
    id,
    name: d.name.trim(),
    unit: d.unit.trim(),
    scale: d.scale === '' ? 1 : +d.scale,
    offset: +d.offset,
    precision: d.precision === '' ? 2 : +d.precision,
    lowAlarm: d.lowAlarm === '' ? undefined : +d.lowAlarm,
    highAlarm: d.highAlarm === '' ? undefined : +d.highAlarm,
    plotInScope: d.plotInScope,
  };
  const mode = d.mode;
  switch (mode) {
    case 'prefix':
      return { ...base, mode, prefix: d.prefix };
    case 'json-path':
      return { ...base, mode, path: d.path.trim() };
    case 'csv-column':
      return { ...base, mode, delimiter: d.delimiter, colIndex: +d.colIndex };
    case 'pattern':
      return { ...base, mode, pattern: d.pattern, regex: d.regex };
    case 'binary-offset':
      return {
        ...base,
        mode,
        header: d.header,
        byteOffset: +d.byteOffset,
        dataType: d.dataType,
      };
  }
}
const fmt = (r: ExtractorRule, v?: string | number) =>
  typeof v === 'number' ? v.toFixed(r.precision ?? 2) : (v ?? '—');
function RuleEditor({ editing, done }: { editing?: ExtractorRule; done: () => void }) {
  const runtime = useBench((s) => s.runtime);
  const [d, set] = useState(() => draft(editing));
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (editing) form.current?.scrollIntoView?.({ block: 'nearest' });
  }, [editing]);
  const [sample, setSample] = useState<{ text: string; hex: string }>();
  const binary = d.mode === 'binary-offset';
  const logs = runtime.logs.view();
  const recent = [];
  for (let i = logs.length - 1; i >= 0 && recent.length < 8; i--) {
    const f = logs.at(i);
    if (f?.direction === 'rx') recent.push(f);
  }
  const latest = recent[0];
  const input = sample ?? {
    text: latest?.text ?? '',
    hex: latest ? formatHexBytes(latest.rawBytes.subarray(0, 2048)) : '',
  };
  const value = binary ? input.hex : input.text;
  const rule = toRule(d, editing?.id ?? 'preview');
  let result = '未匹配',
    error = '';
  try {
    const test = new CustomExtractorEngine([{ ...rule, name: rule.name || '预览', plotInScope: false }]);
    if (binary && value) test.processBytes(parseHexBytes(value));
    else test.processLine(value);
    const n = test.points.get(rule.id)!.stats.value;
    if (n !== undefined) result = fmt(rule, n) + ' ' + (rule.unit ?? '');
  } catch (e) {
    error = (e as Error).message;
  }
  function field(k: keyof typeof d, label: string, min?: number, max?: number) {
    const numeric = [
      'scale',
      'offset',
      'lowAlarm',
      'highAlarm',
      'precision',
      'byteOffset',
      'colIndex',
    ].includes(k);
    return (
      <label>
        {label}
        <input
          type={numeric ? 'number' : 'text'}
          step={min === undefined ? 'any' : 1}
          min={min}
          max={max}
          maxLength={k === 'name' ? 48 : k === 'unit' ? 16 : 4096}
          value={String(d[k])}
          onChange={(e) => set({ ...d, [k]: e.target.value })}
        />
      </label>
    );
  }
  return (
    <div className="rule-editor">
      <section>
        <h3>从最近串口报文点选新建规则</h3>
        <div className="rx-samples">
          {!recent.length && <p className="p-2 text-muted">等待接收报文，也可在下方输入样本。</p>}
          {recent.map((f, i) => (
            <button
              key={i}
              type="button"
              aria-label={'选取报文 ' + (i + 1)}
              onClick={() => setSample({ text: f.text, hex: formatHexBytes(f.rawBytes.subarray(0, 2048)) })}
            >
              {f.text.slice(0, 512) || formatHexBytes(f.rawBytes.subarray(0, 64))}
            </button>
          ))}
        </div>
        <div className="row justify-between">
          <b>{binary ? 'HEX 样本' : '测试报文'}</b>
          <button aria-pressed={!sample} onClick={() => setSample(undefined)}>
            跟随最新报文
          </button>
        </div>
        <textarea
          aria-label="测试报文"
          rows={3}
          value={value}
          onChange={(e) => setSample({ ...input, [binary ? 'hex' : 'text']: e.target.value })}
        />
      </section>
      <form
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          try {
            runtime.extractor.set({ ...rule, id: editing?.id ?? 'custom-' + Date.now() + '-' + ++nextId });
            saveExtractorRules(runtime.extractor.rules());
            set(draft());
            setSample(undefined);
            done();
          } catch (ex) {
            message(ex);
          }
        }}
      >
        <h3>{editing ? '编辑测点' : '新建测点'}</h3>
        <div className="rule-grid">
          {field('name', '测点名称')}
          <label>
            提取模式
            <select
              value={d.mode}
              onChange={(e) => set({ ...d, mode: e.target.value as ExtractorRule['mode'] })}
            >
              {Object.entries(modes).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <div className="rule-match">
            {d.mode === 'prefix' && field('prefix', '前缀 / 键名')}
            {d.mode === 'json-path' && field('path', 'JSON 路径')}
            {d.mode === 'csv-column' && (
              <>
                <label>
                  分隔符
                  <select
                    value={d.delimiter}
                    onChange={(e) => set({ ...d, delimiter: e.target.value as typeof d.delimiter })}
                  >
                    <option value=",">逗号</option>
                    <option value=";">分号</option>
                    <option value="whitespace">空白</option>
                  </select>
                </label>
                {field('colIndex', '列序号', 1, 32)}
              </>
            )}
            {d.mode === 'pattern' && (
              <>
                {field('pattern', d.regex ? '正则表达式 (第 1 组)' : '匹配模板')}
                <label className="row">
                  <input
                    type="checkbox"
                    checked={d.regex}
                    onChange={(e) => set({ ...d, regex: e.target.checked })}
                  />
                  正则捕获
                </label>
              </>
            )}
            {binary && (
              <>
                {field('header', '帧头 HEX')}
                {field('byteOffset', '字节偏移', 0, 1024)}
                <label>
                  数据类型
                  <select
                    value={d.dataType}
                    onChange={(e) => set({ ...d, dataType: e.target.value as BinaryType })}
                  >
                    {binaryTypes.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
          </div>
          {binary && (
            <small className="col-span-full">
              偏移从帧头首字节算起。帧头留空时每次接收的数据块视为一帧。
            </small>
          )}
          {field('scale', '倍率 ×')}
          {field('offset', '工程偏移 +')}
          {field('precision', '小数位', 0, 6)}
          {field('unit', '单位')}
          {field('lowAlarm', '报警下限')}
          {field('highAlarm', '报警上限')}
        </div>
        <label className="row">
          <input
            type="checkbox"
            checked={d.plotInScope}
            onChange={(e) => set({ ...d, plotInScope: e.target.checked })}
          />
          在示波器中绘制数值
        </label>
        <div className="row">
          <output className={error ? 'text-vermilion' : 'text-cyan sf-num'}>
            解析预览　{error || result}
          </output>
          <span className="spacer" />
          {editing && (
            <button type="button" onClick={done}>
              取消
            </button>
          )}
          <button className="primary" disabled={!!error || !rule.name}>
            {editing ? '保存修改' : '添加测点'}
          </button>
        </div>
      </form>
    </div>
  );
}
export function LiveDataExtractorPanel() {
  const engine = useBench((s) => s.runtime.extractor);
  const [editing, edit] = useState<ExtractorRule>();
  const [editorOpen, setEditorOpen] = useState(true);
  const [, refresh] = useState(0);
  const redraw = () => refresh((n) => n + 1);
  useRefresh(100);
  const points = Array.from(engine.points.values());
  return (
    <section className="extractor pane">
      <div className="flat-bar">
        <strong className="font-mono">测点监控表 ({points.length}/32)</strong>
        <button
          aria-expanded={editorOpen}
          onClick={() => setEditorOpen(!editorOpen)}
        >
          {editorOpen ? '▲ 收起规则栏' : '▼ 新建/编辑规则'}
        </button>
        <span className="spacer" />
        <button
          onClick={() => {
            engine.replaceRules(defaultRules);
            saveExtractorRules(engine.rules());
            edit(undefined);
            redraw();
          }}
        >
          恢复默认测点
        </button>
        <button
          onClick={() => {
            engine.reset();
            redraw();
          }}
        >
          重置统计值
        </button>
        <button onClick={() => download('serialforge-monitor.csv', monitoringCsv(points))}>
          导出解析数据 (.csv)
        </button>
      </div>
      <div className="monitor">
        <table>
          <thead>
            <tr>
              {[...names, '操作'].map((n) => (
                <th key={n}>{n}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {points.map(({ rule: r, stats: s }, i) => (
              <tr key={r.id} data-status={s.status}>
                <td>{i + 1}</td>
                <td>
                  <strong>{r.name}</strong>
                  {r.plotInScope && <span className="scope-tag" title="已送入示波器">[波形]</span>}
                </td>
                <td className="font-mono text-muted">{summary(r)}</td>
                <td className="val-cell">
                  <strong>{fmt(r, s.value)}</strong>
                </td>
                <td>{r.unit || '—'}</td>
                <td>{fmt(r, s.min)}</td>
                <td>{fmt(r, s.max)}</td>
                <td>{fmt(r, s.avg)}</td>
                <td>{s.count}</td>
                <td>
                  <span className="status-cell">
                    <i />
                    <strong>{s.status}</strong>
                  </span>
                </td>
                <td className="op-cell">
                  <button
                    onClick={() => {
                      edit(r);
                      setEditorOpen(true);
                    }}
                  >
                    编辑
                  </button>
                  <button
                    onClick={() => {
                      engine.points.get(r.id)?.reset();
                      redraw();
                    }}
                  >
                    清零
                  </button>
                  <button
                    onClick={() => {
                      engine.points.delete(r.id);
                      saveExtractorRules(engine.rules());
                      redraw();
                      if (editing === r) edit(undefined);
                    }}
                  >
                    删除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editorOpen && (
        <RuleEditor
          key={editing?.id ?? 'create'}
          editing={editing}
          done={() => {
            edit(undefined);
            redraw();
          }}
        />
      )}
    </section>
  );
}

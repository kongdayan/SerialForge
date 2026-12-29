import { AgentButton } from './LogRuleAgentModal';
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
import { MeasurementTable, Toolbar, type MeasurementRowView } from '../../components/layout/workbench-shell';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Checkbox, CheckboxField } from '../../components/ui/checkbox';
import { DisclosureTrigger } from '../../components/ui/disclosure';
import { Field } from '../../components/ui/field';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { Textarea } from '../../components/ui/textarea';
import { Toggle } from '../../components/ui/toggle';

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
    prefix: r?.mode === 'prefix' ? r.prefix : '"ch2":',
    path: r?.mode === 'json-path' ? r.path : 'ch1',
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
  if (editing?.mode === rule.mode) {
    rule.preprocess = editing?.preprocess;
    rule.numericOnly = editing?.numericOnly;
    if (rule.mode === 'prefix' && editing.mode === 'prefix') rule.keyBoundary = editing.keyBoundary;
    if (rule.mode === 'csv-column' && editing.mode === 'csv-column') rule.columns = editing.columns;
  }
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
      <Field>
        <span>{label}</span>
        <Input
          density="xs"
          mono={!['name', 'unit'].includes(k)}
          type={numeric ? 'number' : 'text'}
          step={min === undefined ? 'any' : 1}
          min={min}
          max={max}
          maxLength={k === 'name' ? 48 : k === 'unit' ? 16 : 4096}
          value={String(d[k])}
          onChange={(e) => set({ ...d, [k]: e.target.value })}
        />
      </Field>
    );
  }

  return (
    <div className="rule-editor">
      <section>
        <h3>从最近串口报文点选新建规则</h3>
        <div className="rx-samples">
          {!recent.length && <p className="p-2 text-muted-foreground">等待接收报文，也可在下方输入样本。</p>}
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
          <Toggle size="xs" pressed={!sample} onClick={() => setSample(undefined)}>
            跟随最新报文
          </Toggle>
        </div>
        <Textarea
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
          <Field>
            <span>提取模式</span>
            <NativeSelect
              density="xs"
              value={d.mode}
              onChange={(e) => set({ ...d, mode: e.target.value as ExtractorRule['mode'] })}
            >
              {Object.entries(modes).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <div className="rule-match">
            {d.mode === 'prefix' && field('prefix', '前缀 / 键名')}
            {d.mode === 'json-path' && field('path', 'JSON 路径')}
            {d.mode === 'csv-column' && (
              <>
                <Field>
                  <span>分隔符</span>
                  <NativeSelect
                    density="xs"
                    value={d.delimiter}
                    onChange={(e) => set({ ...d, delimiter: e.target.value as typeof d.delimiter })}
                  >
                    <option value=",">逗号</option>
                    <option value=";">分号</option>
                    <option value="whitespace">空白</option>
                  </NativeSelect>
                </Field>
                {field('colIndex', '列序号', 1, 32)}
              </>
            )}
            {d.mode === 'pattern' && (
              <>
                {field('pattern', d.regex ? '正则表达式 (第 1 组)' : '匹配模板')}
                <CheckboxField className="row">
                  <Checkbox checked={d.regex} onChange={(e) => set({ ...d, regex: e.target.checked })} />
                  正则捕获
                </CheckboxField>
              </>
            )}
            {binary && (
              <>
                {field('header', '帧头 HEX')}
                {field('byteOffset', '字节偏移', 0, 1024)}
                <Field>
                  <span>数据类型</span>
                  <NativeSelect
                    density="xs"
                    value={d.dataType}
                    onChange={(e) => set({ ...d, dataType: e.target.value as BinaryType })}
                  >
                    {binaryTypes.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </NativeSelect>
                </Field>
              </>
            )}
          </div>
          {binary && (
            <small className="col-span-full text-muted-foreground">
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
        <CheckboxField>
          <Checkbox checked={d.plotInScope} onChange={(e) => set({ ...d, plotInScope: e.target.checked })} />
          在示波器中绘制数值
        </CheckboxField>
        <div className="row">
          <output className={error ? 'text-destructive' : 'text-primary sf-num'}>
            解析预览　{error || result}
          </output>
          <span className="spacer" />
          {editing && (
            <Button size="xs" onClick={done}>
              取消
            </Button>
          )}
          <Button type="submit" variant="default" size="xs" disabled={!!error || !rule.name}>
            {editing ? '保存修改' : '添加测点'}
          </Button>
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
  const ruleMap = new Map(points.map((p) => [p.rule.id, p.rule]));

  const rows: MeasurementRowView[] = points.map(({ rule: r, stats: s }, i) => ({
    id: r.id,
    index: i + 1,
    name: r.name,
    plotInScope: r.plotInScope,
    summary: summary(r),
    valueText: String(fmt(r, s.value)),
    unitText: r.unit || '—',
    minText: String(fmt(r, s.min)),
    maxText: String(fmt(r, s.max)),
    avgText: String(fmt(r, s.avg)),
    count: s.count,
    status: s.status,
  }));

  return (
    <Card as="section" className="extractor">
      <Toolbar>
        <AgentButton />
        <strong className="font-mono">测点监控表 ({points.length}/32)</strong>
        <DisclosureTrigger
          variant="secondary"
          size="xs"
          open={editorOpen}
          onClick={() => setEditorOpen(!editorOpen)}
        >
          {editorOpen ? '▲ 收起规则栏' : '▼ 新建/编辑规则'}
        </DisclosureTrigger>
        <span className="spacer" />
        <Button
          size="xs"
          onClick={() => {
            engine.replaceRules(defaultRules);
            saveExtractorRules(engine.rules());
            edit(undefined);
            redraw();
          }}
        >
          恢复默认测点
        </Button>
        <Button
          size="xs"
          onClick={() => {
            engine.reset();
            redraw();
          }}
        >
          重置统计值
        </Button>
        <Button size="xs" onClick={() => download('serialforge-monitor.csv', monitoringCsv(points))}>
          导出解析数据 (.csv)
        </Button>
      </Toolbar>
      <MeasurementTable
        rows={rows}
        renderActions={(row) => {
          const rule = ruleMap.get(row.id)!;
          return (
            <>
              <Button
                size="xs"
                onClick={() => {
                  edit(rule);
                  setEditorOpen(true);
                }}
              >
                编辑
              </Button>
              <Button
                size="xs"
                onClick={() => {
                  engine.points.get(rule.id)?.reset();
                  redraw();
                }}
              >
                清零
              </Button>
              <Button
                size="xs"
                onClick={() => {
                  engine.delete(rule.id);
                  saveExtractorRules(engine.rules());
                  redraw();
                  if (editing === rule) edit(undefined);
                }}
              >
                删除
              </Button>
            </>
          );
        }}
      />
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
    </Card>
  );
}

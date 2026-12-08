import { getLanguage, tr } from './i18n';
import React, { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Choice, ColorField, EFFECT_NAMES, EffectsDialog, Field, FontDialog, JsonDialog, LayoutDialog, MediaDialog, NumberField, RichEditor, TextEditDialog, TextField, copyElement } from './Dialogs';

const titles = { File: "图片与视频", Text: "富文本", WordArt: "艺术字", DateTime: "日期与时间", Timer: "计时器", Sensor: "温湿度", Weather: "天气", Table: "表格" };
const pad = (value) => String(value).padStart(2, '0');
const today = () => {const now = new Date();return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;};
function nodeAt(parent, path) {
  let node = parent;
  for (const part of path.split('/').filter(Boolean)) {
    let next = [...node.children].find((child) => child.tagName === part);
    if (!next) {next = node.ownerDocument.createElement(part);node.appendChild(next);}
    node = next;
  }
  return node;
}
const basename = (path) => (path || '').replace(/\\/g, '/').split('/').pop();
function parseDelimited(text) {
  const separator = text.includes('\t') ? '\t' : ',';
  const rows = [],row = [];
  let cell = '',quote = false;
  for (let index = 0; index < text.length; index++) {
    const ch = text[index];
    if (ch === '"') {if (quote && text[index + 1] === '"') {cell += '"';index++;} else quote = !quote;} else
    if (!quote && ch === separator) {row.push(cell);cell = '';} else
    if (!quote && (ch === '\r' || ch === '\n')) {
      if (ch === '\r' && text[index + 1] === '\n') index++;
      row.push(cell);rows.push([...row]);row.length = 0;cell = '';
    } else cell += ch;
  }
  if (quote) throw new Error(tr("CSV 中存在未闭合的引号。"));
  if (cell || row.length) {row.push(cell);rows.push([...row]);}
  return rows;
}

const SidebarContext = createContext(false);
function Group({ title, children, width = 320, className = '', collapsible = false }) {
  const sidebar = useContext(SidebarContext);
  const classes = `ic-group${sidebar ? ' ic-group-sidebar' : ''} ${className}`;
  if (sidebar && collapsible) return <details className={`${classes} ic-group-disclosure`}><summary>{title}</summary><div className="ic-group-body">{children}</div></details>;
  return <section className={classes} style={sidebar ? undefined : { width, minWidth: Math.min(width, 280), flex: '0 0 auto' }}><h3>{title}</h3>{children}</section>;
}

function TableEditor({ task, change, onStatus }) {
  const input = useRef(null);
  const table = [...task.data.children].find((node) => node.tagName === 'TableData');
  const rowNodes = table ? [...table.children].filter((node) => node.tagName === 'Row') : [];
  const rows = rowNodes.map((row) => [...row.children].filter((node) => node.tagName === 'Cell').map((cell) => cell.textContent));
  const columns = Math.max(3, ...rows.map((row) => row.length));
  const shownRows = rows.length ? rows : [Array(columns).fill('')];
  const store = (data) => change("编辑表格", () => {
    const node = nodeAt(task.data, 'TableData');
    const previousRows = [...node.children].filter((row) => row.tagName === 'Row');
    previousRows.forEach((row) => row.remove());
    data.forEach((values, index) => {
      const row = previousRows[index] || node.ownerDocument.createElement('Row');
      const previousCells = [...row.children].filter((cell) => cell.tagName === 'Cell');
      previousCells.forEach((cell) => cell.remove());
      values.forEach((value, column) => {
        const cell = previousCells[column] || node.ownerDocument.createElement('Cell');
        if (cell.textContent !== value) cell.textContent = value;
        row.appendChild(cell);
      });
      node.appendChild(row);
    });
  });
  return <>
    <div className="ic-table-editor" style={{ maxHeight: 145, overflow: 'auto' }}><table><thead><tr><th>#</th>{Array.from({ length: columns }, (_, index) => <th key={index}>{String.fromCharCode(65 + index % 26)}{index >= 26 ? Math.floor(index / 26) : ''}</th>)}</tr></thead><tbody>{shownRows.map((row, r) => <tr key={r}><th>{r + 1}</th>{Array.from({ length: columns }, (_, c) => <td key={c}><input aria-label={tr("表格第 {row} 行，第 {column} 列", { row: r + 1, column: c + 1 })} value={row[c] || ''} onChange={(event) => {const copy = shownRows.map((values) => [...values]);while (copy[r].length < columns) copy[r].push('');copy[r][c] = event.target.value;store(copy);}} /></td>)}</tr>)}</tbody></table></div>
    <div className="ic-row">
      <button type="button" onClick={() => input.current.click()}>{tr("导入 CSV…")}</button>
      <button type="button" onClick={() => store([...shownRows, Array(columns).fill('')])}>{tr("添加行")}</button>
      <button type="button" onClick={() => store(shownRows.map((row) => [...Array.from({ length: columns }, (_, c) => row[c] || ''), '']))}>{tr("添加列")}</button>
      <button type="button" onClick={() => store(shownRows.slice(0, -1))}>{tr("删除末行")}</button>
      <button type="button" onClick={() => {
        const csv = shownRows.map((row) => row.map((value) => `"${value.replace(/"/g, '""')}"`).join(',')).join('\r\n');
        const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');a.href = url;a.download = `${task.name || 'Table'}.csv`;a.click();setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}>{tr("导出 CSV")}</button>
    </div>
    <input ref={input} type="file" accept=".csv,.tsv,.txt" hidden onChange={async (event) => {
      const file = event.target.files[0];if (!file) return;
      try {const data = parseDelimited((await file.text()).replace(/^\ufeff/, ''));if (data.length > 5000 || data.some((row) => row.length > 256)) throw new Error(tr("表格最多支持 {rows} 行、{columns} 列。", { rows: 5000, columns: 256 }));store(data);} catch (error) {onStatus?.(tr(error.message || "操作失败。"));}
      event.target.value = '';
    }} />
  </>;
}

function Schedule({ frame, change, sidebar = false }) {
  const path = 'TIME_RULE2',enabled = Boolean(frame.number(path, 'TIME_RULE_ISUSE'));
  const set = (key, value) => change("播放计划", () => frame.set(path, key, value));
  const date = (prefix) => {
    const fallback = today().split('-');
    return `${frame.number(path, `${prefix}_YEAR`, Number(fallback[0]))}-${pad(frame.number(path, `${prefix}_MONTH`, Number(fallback[1])))}-${pad(frame.number(path, `${prefix}_DAY`, Number(fallback[2])))}`;
  };
  const setDate = (prefix, value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    change("计划日期", () => {const parts = value.split('-').map(Number);['YEAR', 'MONTH', 'DAY'].forEach((part, index) => frame.set(path, `${prefix}_${part}`, parts[index]));});
  };
  const time = (prefix) => ['HOUR', 'MINUTE', 'SECOND'].map((key) => pad(frame.number(path, `${prefix}_${key}`))).join(':');
  const setTime = (prefix, value) => {
    const parts = value.split(':').map(Number);if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return;
    change("计划时间", () => ['HOUR', 'MINUTE', 'SECOND'].forEach((key, index) => frame.set(path, `${prefix}_${key}`, parts[index] || 0)));
  };
  const bit = (key, index, value) => set(key, value ? frame.number(path, key) | 1 << index : frame.number(path, key) & ~(1 << index));
  return <>
    <Group title={tr("播放规则")} width={430}>
      <Check label={tr("启用播放计划")} value={enabled} onChange={(v) => set('TIME_RULE_ISUSE', v ? 1 : 0)} />
      <fieldset disabled={!enabled} className="ic-fields">
        <Check label={tr("限制日期范围")} value={frame.number(path, 'TIME_RULE_USE_DATERULE')} onChange={(v) => set('TIME_RULE_USE_DATERULE', v ? 1 : 0)} />
        <Field label={tr("开始日期")}><input type="date" value={date('TIME_RULE_BEIGNDATE')} disabled={!frame.number(path, 'TIME_RULE_USE_DATERULE')} onChange={(event) => setDate('TIME_RULE_BEIGNDATE', event.target.value)} /></Field>
        <Field label={tr("结束日期")}><input type="date" value={date('TIME_RULE_ENDDATE')} disabled={!frame.number(path, 'TIME_RULE_USE_DATERULE')} onChange={(event) => setDate('TIME_RULE_ENDDATE', event.target.value)} /></Field>
        <Check label={tr("限制每日时间")} value={frame.number(path, 'TIME_RULE_USETIMERULE')} onChange={(v) => set('TIME_RULE_USETIMERULE', v ? 1 : 0)} />
        <Field label={tr("开始时间")}><input type="time" step={1} value={time('TIME_RULE_BEGINTIME')} disabled={!frame.number(path, 'TIME_RULE_USETIMERULE')} onChange={(event) => setTime('TIME_RULE_BEGINTIME', event.target.value)} /></Field>
        <Field label={tr("结束时间")}><input type="time" step={1} value={time('TIME_RULE_ENDTIMETIME')} disabled={!frame.number(path, 'TIME_RULE_USETIMERULE')} onChange={(event) => setTime('TIME_RULE_ENDTIMETIME', event.target.value)} /></Field>
      </fieldset>
    </Group>
    <Group title={tr("星期与小时")} width={420} collapsible>
      <fieldset disabled={!enabled} className="ic-fields">
        <Check label={tr("限制星期")} value={frame.number(path, 'TIME_RULE_WEEKRULE') & 1} onChange={(v) => bit('TIME_RULE_WEEKRULE', 0, v)} />
        <div className="ic-row ic-wrap">{["周日", "周一", "周二", "周三", "周四", "周五", "周六"].map((label, index) => <Check key={label} label={tr(label)} value={frame.number(path, 'TIME_RULE_WEEKRULE') & 1 << index + 1} onChange={(v) => bit('TIME_RULE_WEEKRULE', index + 1, v)} />)}</div>
        <Check label={tr("限制小时")} value={frame.number(path, 'TIME_RULE_HOURSRULE') & 1} onChange={(v) => bit('TIME_RULE_HOURSRULE', 0, v)} />
        <div className={`ic-hour-grid${sidebar ? ' ic-hour-grid-sidebar' : ''}`} style={sidebar ? undefined : { display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 8 }}>{Array.from({ length: 24 }, (_, index) => <Check key={index} label={tr("{hour} 时", { hour: pad(index) })} value={frame.number(path, 'TIME_RULE_HOURSRULE') & 1 << index + 1} onChange={(v) => bit('TIME_RULE_HOURSRULE', index + 1, v)} />)}</div>
      </fieldset>
    </Group>
  </>;
}

export default function Inspector({ session, assets = new Map(), onImportFiles, onStatus, onEdit, layout = 'horizontal' }) {
  useSyncExternalStore((listener) => session.subscribe(listener), () => session.getSnapshot(), () => 0);
  const [tab, setTab] = useState(0),[dialog, setDialog] = useState(null),[mediaIndex, setMediaIndex] = useState(0),[fetchingWeather, setFetchingWeather] = useState(false);
  const fileInput = useRef(null),replacementInput = useRef(null);
  const sidebar = layout === 'sidebar';
  const task = session.task,frame = session.frame,screen = session.screen;
  const files = task?.kind === 'File' ? [...task.files] : [],selectedFile = files[Math.min(mediaIndex, files.length - 1)];
  useEffect(() => {setMediaIndex(0);setDialog(null);}, [task?.id]);
  const change = (label, fn, syncFileEffect = true, options = {}) => {
    try {
      session.transact(tr(label), () => {
        fn();
        if (syncFileEffect && task?.kind === 'File' && selectedFile) {
          for (const key of ['Effect', 'FillEffect', 'OutLineEffect']) {
            const source = [...task.data.children].find((n) => n.tagName === key);
            if (source) {[...selectedFile.children].find((n) => n.tagName === key)?.remove();selectedFile.appendChild(source.cloneNode(true));}
          }
        }
      }, options);
    } catch (error) {onStatus?.(tr(error.message || "操作失败。"));}
  };
  const set = (path, attr, value) => change("属性修改", () => task.set(path, attr, value));
  const n = (label, path, attr, min = 0, max = 86400, fallback = 0) => <NumberField key={attr} label={tr(label)} value={task.number(path, attr, fallback)} min={min} max={max} onChange={(v) => set(path, attr, v)} />;
  const t = (label, path, attr, fallback = '') => <TextField key={attr} label={tr(label)} value={task.get(path, attr, fallback)} onChange={(v) => set(path, attr, v)} />;
  const c = (label, path, attr, fallback = 1) => <Check key={attr} label={tr(label)} value={task.number(path, attr, fallback)} onChange={(v) => set(path, attr, v ? 1 : 0)} />;
  const fontButton = (path) => <button type="button" onClick={() => setDialog({ type: 'font', path })}>{tr("字体…")}</button>;
  const selectFile = (index) => {
    setMediaIndex(index);
    const file = files[index];
    change("素材效果", () => {
      ['Effect', 'FillEffect', 'OutLineEffect'].forEach((key) => {const source = [...file.children].find((n) => n.tagName === key);if (source) {[...task.data.children].find((n) => n.tagName === key)?.remove();task.data.appendChild(source.cloneNode(true));}});
    }, false);
  };
  const moveFile = (delta) => {
    if (!selectedFile || mediaIndex + delta < 0 || mediaIndex + delta >= files.length) return;
    const destination = files[mediaIndex + delta];
    change("素材排序", () => {if (delta < 0) destination.before(selectedFile);else destination.after(selectedFile);}, false);setMediaIndex(mediaIndex + delta);
  };
  const timerTarget = () => {
    const target = new Date(task.get('TimeEffect', 'Target') || Date.now() + 86400000);
    if (!Number.isFinite(target.getTime())) return `${today()}T00:00:00`;
    return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}:${pad(target.getSeconds())}`;
  };
  const setTarget = (value) => {
    const target = new Date(value);if (!Number.isFinite(target.getTime())) return;
    change("计时目标", () => {
      task.set('TimeEffect', 'Target', target.toISOString());
      ['Year', 'Month', 'Day'].forEach((key, index) => task.set('TimeEffect/arriveDate', key, [target.getFullYear(), target.getMonth() + 1, target.getDate()][index]));
      ['Hour', 'Minute', 'Second'].forEach((key, index) => task.set('TimeEffect/arriveTime', key, [target.getHours(), target.getMinutes(), target.getSeconds()][index]));
    });
  };
  const timerPlayback = (stop) => change(stop ? "停止计时" : "开始或暂停计时", () => {
    const state = task.get('TimeEffect', 'PlaybackState');
    const now = new Date();
    if (stop) {task.set('TimeEffect', 'PlaybackState', 'stopped');task.set('TimeEffect', 'PausedAt', now.toISOString());task.set('TimeEffect', 'ElapsedSeconds', 0);} else
    if (state === 'running') {task.set('TimeEffect', 'PlaybackState', 'paused');task.set('TimeEffect', 'PausedAt', now.toISOString());} else
    {if (state === 'paused') {const previous = new Date(task.get('TimeEffect', 'StartedAt')),pause = new Date(task.get('TimeEffect', 'PausedAt'));if (Number.isFinite(previous.getTime()) && Number.isFinite(pause.getTime())) task.set('TimeEffect', 'StartedAt', new Date(previous.getTime() + now.getTime() - pause.getTime()).toISOString());} else task.set('TimeEffect', 'StartedAt', now.toISOString());task.set('TimeEffect', 'PlaybackState', 'running');}
  });
  const fetchWeather = async () => {
    if (!task.get('Weather', 'strCurCity', task.get('Weather', 'City')).trim()) {onStatus?.(tr("请先填写城市。"));return;}
    setFetchingWeather(true);
    try {
      const base = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '');
      const token = localStorage.getItem('token');
      const response = await fetch(`${base}/icreate/weather?city=${encodeURIComponent(task.get('Weather', 'strCurCity', task.get('Weather', 'City')))}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const payload = await response.json();
      if (!response.ok || payload.errorMessage) throw new Error(payload.errorMessage ? tr(payload.errorMessage) : tr("天气服务请求失败 ({status})，请稍后重试。", { status: response.status }));
      const result = payload.data || payload;
      if (!result.text) throw new Error(tr("天气服务没有返回有效数据。"));
      change("更新天气", () => {task.set('Weather', 'Description', result.text);task.set('Weather', 'WebUpdatedAt', result.queriedAt || new Date().toISOString());task.set('Weather', 'WebSource', result.source || 'WebXML');});
      onStatus?.(tr("天气已更新。"));
    } catch (error) {onStatus?.(tr(error.message || "操作失败。"));} finally {setFetchingWeather(false);}
  };
  const content = () => {
    if (!task) return frame ? <Group title={tr("节目")} width={380}><TextField label={tr("名称")} value={frame.name} onChange={(v) => change("节目名称", () => {frame.name = v;})} /><Check label={tr("启用节目")} value={frame.enabled} onChange={(v) => change("节目启用", () => {frame.enabled = v;})} /><ColorField label={tr("背景颜色")} value={frame.background} onChange={(v) => change("节目背景", () => {frame.background = v;})} /></Group> : screen ? <Group title={tr("屏幕")} width={380}><TextField label={tr("名称")} value={screen.name} onChange={(v) => change("屏幕名称", () => {screen.name = v;})} /><NumberField label={tr("宽度 / 像素")} value={screen.width} min={1} max={16384} onChange={(v) => change("屏幕宽度", () => {screen.width = v;})} /><NumberField label={tr("高度 / 像素")} value={screen.height} min={1} max={16384} onChange={(v) => change("屏幕高度", () => {screen.height = v;})} /></Group> : <p className="ic-hint">{tr("请选择或新建屏幕。")}</p>;
    return <>
      <Group title={titles[task.kind] ? tr(titles[task.kind]) : task.name} width={['Text', 'WordArt'].includes(task.kind) ? 710 : 460}>
        {['Text', 'WordArt'].includes(task.kind) && <RichEditor key={task.id} task={task} compact={sidebar} onCommit={(value) => change("文字编辑", () => task.setValue(task.kind === 'WordArt' ? 'WORDART/ART_TEXT' : 'Content', value), true, { coalesceKey: `text:${task.id}` })} onBinaryChange={(v) => change("文字去抗锯齿", () => {task.binaryTextColor = v;})} onEdit={() => setDialog({ type: 'text' })} onLayout={() => setDialog({ type: 'layout' })} />}
        {task.kind === 'File' && <>
          <select className="ic-media-files" aria-label={tr("窗口素材列表")} size={4} value={files.length ? Math.min(mediaIndex, files.length - 1) : ''} style={{ height: 112, width: '100%' }} onChange={(event) => selectFile(Number(event.target.value))} onDoubleClick={() => {if (selectedFile) /\.swf$/i.test(selectedFile.getAttribute('FILE_PTAH')) ? replacementInput.current.click() : setDialog({ type: 'media', file: selectedFile });}}>
            {files.map((file, index) => {const path = file.getAttribute('FILE_PTAH') || '';const exists = assets.has(path) || [...assets.values()].some((a) => a.name?.toLowerCase() === basename(path).toLowerCase());return <option key={index} value={index}>{/\.swf$/i.test(path) ? tr("[需替换为视频] {name}", { name: basename(path) }) : exists ? basename(path) : tr("[素材缺失] {name}", { name: basename(path) })}</option>;})}
          </select>
          <div className="ic-row ic-wrap"><button type="button" onClick={() => fileInput.current.click()}>{tr("添加…")}</button><button type="button" disabled={!selectedFile} onClick={() => replacementInput.current.click()}>{tr("替换视频…")}</button><button type="button" disabled={!selectedFile} onClick={() => {change("删除素材", () => selectedFile.remove(), false);setMediaIndex((v) => Math.max(0, v - 1));}}>{tr("删除")}</button><button type="button" disabled={!selectedFile || mediaIndex === 0} onClick={() => moveFile(-1)}>{tr("上移")}</button><button type="button" disabled={!selectedFile || mediaIndex >= files.length - 1} onClick={() => moveFile(1)}>{tr("下移")}</button><button type="button" disabled={!selectedFile} onClick={() => setDialog({ type: 'media', file: selectedFile })}>{tr("素材属性…")}</button></div>
          <p className="ic-hint">{tr("双击编辑素材。旧 SWF 已停用，可选择视频替换并保留窗口位置和效果。")}</p>
        </>}
        {task.kind === 'DateTime' && <>
          <Choice label={tr("日期格式")} value={task.number('clock', 'DateType')} options={['10/30/2013 1:01:01 AM', '2010-10-30 1:01:01 AM', '10/30/2010 01:01:01 AM'].map((example, index) => tr("日期模板 {index}：{example}", { index: index + 1, example }))} onChange={(v) => set('clock', 'DateType', v)} />
          {t("前缀文字", 'clock', 'InputWord')}
          <div className="ic-row ic-wrap">{[["年", 'bYear'], ["月", 'bMonth'], ["日", 'bDay'], ["星期", 'bWeek'], ["时", 'Hour'], ["分", 'Minute'], ["秒", 'Second'], ["多行", 'Multiline']].map(([label, attr]) => c(label, 'clock', attr))}</div>
          <ColorField label={tr("文字颜色")} value={task.number('clock', 'dateColor', 65280)} onChange={(v) => set('clock', 'dateColor', v)} />{fontButton('clock/dateFont')}
        </>}
        {task.kind === 'Timer' && <>
          <Field label={tr("目标日期与时间")}><input type="datetime-local" step={1} value={timerTarget()} onChange={(event) => setTarget(event.target.value)} /></Field>
          {t("前缀文字", 'TimeEffect', 'strInputWord')}
          <div className="ic-row ic-wrap">{[["天", 'ShowDay'], ["时", 'ShowHour'], ["分", 'ShowMinute'], ["秒", 'ShowSecond'], ["多行", 'MuliteLine']].map(([label, attr]) => c(label, 'TimeEffect', attr))}</div>
          <ColorField label={tr("文字颜色")} value={task.number('TimeEffect', 'colorInputWord', 65280)} onChange={(v) => set('TimeEffect', 'colorInputWord', v)} />
          <div className="ic-row"><button type="button" onClick={() => timerPlayback(false)}>{task.get('TimeEffect', 'PlaybackState') === 'running' ? tr("暂停") : tr("开始")}</button><button type="button" onClick={() => timerPlayback(true)}>{tr("停止")}</button>{fontButton('TimeEffect/fontInputWord')}</div>
        </>}
        {task.kind === 'Sensor' && <>
          {t("温度标签", 'TandH', 'Temperature', 'Temperature:')}{t("湿度标签", 'TandH', 'Humidity', 'Humidity:')}
          <div className="ic-row">{c("显示温度", 'TandH', 'ShowTemperature')}{c("显示湿度", 'TandH', 'ShowHumidity')}</div>
          <Choice label={tr("温度单位")} value={task.number('TandH', 'TemperatureType')} options={["摄氏度 °C", "华氏度 °F"]} onChange={(v) => set('TandH', 'TemperatureType', v)} />
          {fontButton('TandH/TextLogFont')}<p className="ic-hint">{tr("未读取设备时显示 --。本 Web 编辑器不接入设备通信。")}</p>
        </>}
        {task.kind === 'Weather' && <>
          {t("省份", 'Weather', 'nProvince')}{t("城市", 'Weather', 'strCurCity', task.get('Weather', 'City'))}
          <div className="ic-row"><button type="button" disabled={fetchingWeather} onClick={fetchWeather}>{fetchingWeather ? tr("查询中…") : tr("获取天气")}</button>{fontButton('Weather/fontText')}</div>
          <Field label={tr("天气描述")}><textarea rows={3} value={task.get('Weather', 'Description')} onChange={(event) => change("天气描述", () => {task.set('Weather', 'Description', event.target.value);task.set('Weather', 'WebSource', 'manual');})} /></Field>
          <p className="ic-hint">{task.get('Weather', 'WebSource') === 'manual' ? tr("手工录入的天气文字。") : task.get('Weather', 'WebUpdatedAt') ? tr("来源：{source}，更新于 {time}", { source: task.get('Weather', 'WebSource'), time: new Date(task.get('Weather', 'WebUpdatedAt')).toLocaleString(getLanguage()) }) : tr("无天气数据时保留空缺，查询失败会显示错误。")}</p>
        </>}
        {task.kind === 'Table' && <TableEditor key={task.id} task={task} change={change} onStatus={onStatus} />}
        {!titles[task.kind] && <p className="ic-hint">{tr("未识别的内容类型，可通过 JSON 属性检查数据。")}</p>}
      </Group>
      <Group title={tr("播放效果")} width={320} collapsible>
        <Choice label={tr("进场")} value={task.number('Effect', 'EffectIn')} options={EFFECT_NAMES} onChange={(v) => set('Effect', 'EffectIn', v)} />
        <Choice label={tr("出场")} value={task.number('Effect', 'EffectOut')} options={EFFECT_NAMES} onChange={(v) => set('Effect', 'EffectOut', v)} />
        {n("停留 / 秒", 'Effect', 'EffectStopTime', 0, 86400, 1)}{n("延迟 / 秒", 'Effect', 'EffectDelay')}
        {c("等待播放结束", 'Effect', 'EFFECT_WAITFOREND')}
        <button type="button" onClick={() => setDialog({ type: 'effects' })}>{tr("更多效果…")}</button>
      </Group>
      <div className="ic-fields ic-inspector-advanced"><button type="button" onClick={() => setDialog({ type: 'json' })}>{tr("JSON 属性…")}</button></div>
    </>;
  };
  const windowProperties = () => task ? <>
    <Group title={tr("位置与尺寸")} width={300}>
      <TextField label={tr("名称")} value={task.name} onChange={(v) => change("窗口名称", () => {task.name = v;})} />
      {[['X', 'x', 0, screen.width - task.bounds.width], ['Y', 'y', 0, screen.height - task.bounds.height], ["宽度", 'width', 1, screen.width], ["高度", 'height', 1, screen.height]].map(([label, key, min, max]) => <NumberField label={tr(label)} key={key} min={min} max={Math.max(min, max)} value={task.bounds[key]} disabled={task.locked} onChange={(v) => change("窗口位置尺寸", () => {
        if (task.locked) return;
        const b = { ...task.bounds, [key]: Math.round(v) };
        b.width = Math.max(1, Math.min(screen.width, b.width));b.height = Math.max(1, Math.min(screen.height, b.height));
        b.x = Math.max(0, Math.min(screen.width - b.width, b.x));b.y = Math.max(0, Math.min(screen.height - b.height, b.y));
        task.bounds = b;
      })} />)}
      <Check label={tr("锁定窗口")} value={task.locked} onChange={(v) => change("窗口锁定", () => {task.locked = v;})} />
    </Group>
    <Group title={tr("背景颜色")} width={300} collapsible>
      <Check label={tr("使用背景色")} value={task.number('Effect', 'BackgroundType') === 1} onChange={(v) => set('Effect', 'BackgroundType', v ? 1 : 0)} />
      <ColorField label={tr("背景色")} value={task.number('Effect', 'Backgroup')} onChange={(v) => set('Effect', 'Backgroup', v)} />
      <NumberField label={tr("不透明度 / %")} value={task.number('Effect', 'Alpha', 100)} max={100} onChange={(v) => set('Effect', 'Alpha', v)} />
      <button type="button" onClick={() => setDialog({ type: 'effects' })}>{tr("背景与边框…")}</button>
    </Group>
  </> : <p className="ic-hint">{tr("在节目树或画布上选择内容窗口后可编辑窗口属性。")}</p>;
  return <SidebarContext.Provider value={sidebar}><div className={`ic-inspector${sidebar ? ' ic-inspector-sidebar' : ''}`}>
    <div className="ic-inspector-tabs" role="tablist">{(sidebar ? ["内容", "布局", "计划"] : ["节目内容", "窗口属性", "播放计划"]).map((label, index) => <button type="button" key={label} role="tab" aria-selected={index === tab} className={index === tab ? 'active' : ''} onClick={() => setTab(index)}>{tr(label)}</button>)}</div>
    <div className={`ic-inspector-content${sidebar ? ' ic-inspector-content-sidebar' : ''}`} role="tabpanel" style={sidebar ? undefined : { display: 'flex', gap: 12, padding: 12, overflow: 'auto', alignItems: 'flex-start', minHeight: 0 }}>{tab === 0 ? content() : tab === 1 ? windowProperties() : frame ? <Schedule frame={frame} change={change} sidebar={sidebar} /> : <p className="ic-hint">{tr("请选择节目以编辑播放计划。")}</p>}</div>
    <input ref={fileInput} type="file" multiple accept=".bmp,.jpg,.jpeg,.png,.gif,.mp4,.avi,.wmv,.mpg,.mpeg,.webm,.mov" hidden onChange={(event) => {const list = [...event.target.files];if (list.length) Promise.resolve(onImportFiles?.(list, task)).catch((error) => onStatus?.(tr(error.message || "操作失败。")));event.target.value = '';}} />
    <input ref={replacementInput} type="file" accept=".mp4,.avi,.wmv,.mpg,.mpeg,.webm,.mov" hidden onChange={async (event) => {
      const file = event.target.files[0];if (!file || !selectedFile) return;
      try {
        const imported = await onImportFiles?.([file], null, { libraryOnly: true });
        const path = Array.isArray(imported) ? typeof imported[0] === 'string' ? imported[0] : imported[0]?.path || file.name : file.name;
        change("替换视频", () => {selectedFile.setAttribute('FILE_PTAH', path);selectedFile.setAttribute('FILE_DESTPTAH', '');selectedFile.setAttribute('FILE_ISRGBFILE', '0');selectedFile.setAttribute('File_Type', '2');}, false);
      } catch (error) {onStatus?.(tr(error.message || "操作失败。"));}
      event.target.value = '';
    }} />
    {dialog?.type === 'effects' && task && <EffectsDialog session={session} task={task} assets={assets} onClose={() => setDialog(null)} onConfirm={(draft) => change("效果属性", () => copyElement(task.data, draft.data))} />}
    {dialog?.type === 'layout' && task && <LayoutDialog session={session} task={task} onClose={() => setDialog(null)} />}
    {dialog?.type === 'text' && task && <TextEditDialog session={session} task={task} assets={assets} onClose={() => setDialog(null)} />}
    {dialog?.type === 'json' && task && <JsonDialog session={session} target={task} onClose={() => setDialog(null)} />}
    {dialog?.type === 'font' && task && <FontDialog session={session} task={task} path={dialog.path} onClose={() => setDialog(null)} />}
    {dialog?.type === 'media' && task && <MediaDialog session={session} file={dialog.file} assets={assets} onClose={() => setDialog(null)} />}
  </div></SidebarContext.Provider>;
}

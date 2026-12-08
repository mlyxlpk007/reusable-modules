import { tr } from './i18n';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { rtfToHtml, htmlToRtf, rtfToText } from './rtf';
import { ProgramTask } from './model';
import { resolveMediaAsset } from './storage';
import { encodeDocumentJson, decodeDocumentJson } from './documentJson';

export const EFFECT_NAMES = ["立即显示", "向左滚动", "向右滚动", "向上滚动", "向下滚动", "向左覆盖", "向右覆盖", "向下覆盖", "向上覆盖", "垂直合拢", "水平合拢", "中间向外", "外侧向中间", "水平斑马", "水平交叉", "垂直交叉", "水平百叶窗", "垂直百叶窗", "激光向下", "激光向上", "激光向右", "激光向左", "右下对角", "右上对角"];
export const IMAGE_FILTER_NAMES = ["无", "反色", "灰度", "棕褐色", "浮雕", "雕刻", "像素化", "亮度", "对比度", "模糊", "高斯模糊", "锐化", "着色", "扩散", "偏移", "黑白", "边缘检测", "发光边缘", "直方图均衡", "中值", "色调分离", "曝光"];
export const hexFromRef = (value) => `#${[Number(value) & 255, Number(value) >> 8 & 255, Number(value) >> 16 & 255].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
export const refFromHex = (value) => parseInt(value.slice(1, 3), 16) | parseInt(value.slice(3, 5), 16) << 8 | parseInt(value.slice(5, 7), 16) << 16;

export function copyElement(target, source) {
  const copy = source.cloneNode(true);
  [...target.attributes].forEach((attr) => target.removeAttribute(attr.name));
  [...copy.attributes].forEach((attr) => target.setAttributeNS(attr.namespaceURI, attr.name, attr.value));
  target.replaceChildren(...[...copy.childNodes].map((node) => target.ownerDocument.importNode(node, true)));
}

export function Field({ label, children, ...props }) {
  return <label className="ic-field" {...props}><span>{tr(label)}</span>{children}</label>;
}
export function TextField({ label, value = '', onChange, ...props }) {
  return <Field label={tr(label)}><input value={value} onChange={(event) => onChange(event.target.value)} {...props} /></Field>;
}
export function NumberField({ label, value = 0, min = 0, max = 86400, onChange, ...props }) {
  return <Field label={tr(label)}><input type="number" value={value} min={min} max={max} onChange={(event) => {
      if (event.target.value === '' || !Number.isFinite(event.target.valueAsNumber)) return;
      onChange(Math.max(min, Math.min(max, event.target.valueAsNumber)));
    }} {...props} /></Field>;
}
export function Choice({ label, value, options, onChange, ...props }) {
  return <Field label={tr(label)}><select value={value} onChange={(event) => onChange(Number(event.target.value))} {...props}>
    {options.map((option, index) => <option value={index} key={index}>{tr(option)}</option>)}
  </select></Field>;
}
export function Check({ label, value, onChange, ...props }) {
  return <label className="ic-check"><input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} {...props} /><span>{tr(label)}</span></label>;
}
export function ColorField({ label, value = 0, onChange, disabled }) {
  const color = typeof value === 'string' ? value : hexFromRef(value);
  return <Field label={tr(label)}><span className="ic-color-field"><input aria-label={tr(label)} type="color" value={color} disabled={disabled} onChange={(event) => onChange(typeof value === 'string' ? event.target.value : refFromHex(event.target.value))} /><span>{color.toUpperCase()}</span></span></Field>;
}

export function Modal({ title, children, onClose, onConfirm, width = 700, confirmLabel = "确定", error: suppliedError }) {
  const dialogRef = useRef(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const node = dialogRef.current;
    const focusable = () => [...node.querySelectorAll('input:not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled]),[contenteditable="true"],[tabindex="0"]')].filter((el) => el.offsetParent !== null);
    (focusable()[0] || node).focus();
    const keydown = (event) => {
      if (event.key === 'Escape') {event.stopPropagation();closeRef.current?.();}
      if (event.key === 'Tab') {
        const items = focusable();
        if (!items.length) {event.preventDefault();node.focus();return;}
        if (event.shiftKey && document.activeElement === items[0]) {event.preventDefault();items.at(-1).focus();} else
        if (!event.shiftKey && document.activeElement === items.at(-1)) {event.preventDefault();items[0].focus();}
      }
    };
    node.addEventListener('keydown', keydown);
    return () => {node.removeEventListener('keydown', keydown);previous?.isConnected && previous.focus();};
  }, []);
  const accept = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);setError('');
    try {await onConfirm?.();} catch (cause) {setError(cause.message || String(cause));} finally {setBusy(false);}
  };
  return createPortal(<div className="ic-modal-backdrop" onPointerDown={(event) => {if (event.target === event.currentTarget && !busy) onClose?.();}}>
    <section ref={dialogRef} className="ic-dialog" role="dialog" aria-modal="true" aria-label={tr(title)} tabIndex={-1} style={{ width, maxWidth: 'calc(100vw - 32px)', maxHeight: 'calc(100vh - 32px)' }} onKeyDown={(event) => event.stopPropagation()}>
      <header className="ic-dialog-header"><strong>{tr(title)}</strong><button type="button" aria-label={tr("关闭")} onClick={onClose} disabled={busy}>×</button></header>
      <form onSubmit={accept} className="ic-dialog-form">
        <div className="ic-dialog-body">{children}</div>
        {(error || suppliedError) && <p className="ic-error" role="alert">{tr(error || suppliedError)}</p>}
        <footer className="ic-dialog-footer"><button type="button" onClick={onClose} disabled={busy}>{tr("取消")}</button>{onConfirm && <button className="ic-primary" type="submit" disabled={busy}>{busy ? tr("处理中…") : tr(confirmLabel)}</button>}</footer>
      </form>
    </section>
  </div>, document.body);
}

export function ScreenDialog({ screen, onClose, onConfirm }) {
  const [values, setValues] = useState({ name: screen?.name || "LED 屏幕", width: screen?.width || 128, height: screen?.height || 64 });
  return <Modal title={screen ? tr("屏幕属性") : tr("新建屏幕")} onClose={onClose} width={520} onConfirm={async () => {
    if (!values.name.trim()) throw new Error(tr("请输入屏幕名称。"));
    if (!Number.isInteger(values.width) || !Number.isInteger(values.height) || values.width < 1 || values.height < 1 || values.width > 16384 || values.height > 16384) throw new Error(tr("屏幕宽高必须为 {min}–{max} 的整数。", { min: 1, max: 16384 }));
    await onConfirm({ ...values, name: values.name.trim() });
  }}>
    <div className="ic-fields">
      <TextField label={tr("屏幕名称")} value={values.name} onChange={(name) => setValues((v) => ({ ...v, name }))} autoFocus />
      <NumberField label={tr("宽度 / 像素")} value={values.width} min={1} max={16384} onChange={(width) => setValues((v) => ({ ...v, width }))} />
      <NumberField label={tr("高度 / 像素")} value={values.height} min={1} max={16384} onChange={(height) => setValues((v) => ({ ...v, height }))} />
    </div>
  </Modal>;
}

function useTaskDraft(task) {
  const [draft] = useState(() => new task.constructor(task.data.cloneNode(true)));
  const [, redraw] = useState(0);
  return [draft, (fn) => {fn();redraw((n) => n + 1);}];
}

export function LayoutDialog({ session, task, onClose, onConfirm }) {
  const [draft, change] = useTaskDraft(task);
  const commit = () => {if (onConfirm) onConfirm(draft);else session.transact(tr("文字排版"), () => copyElement(task.data, draft.data));onClose();};
  return <Modal title={tr("文字排版")} width={560} onClose={onClose} onConfirm={commit}>
    <div className="ic-fields">
      {[["水平偏移", 'Text_offset', 'X'], ["垂直偏移", 'Text_offset', 'Y'], ["字符间距", 'Text_spacing', 'character'], ["行间距", 'Text_spacing', 'line']].map(([label, path, attr]) => <NumberField key={attr} label={tr(label)} value={draft.number(path, attr)} min={-10000} max={10000} onChange={(n) => change(() => draft.set(path, attr, n))} />)}
      <Check label={tr("多行显示")} value={draft.value('TXT_MULTILINE', '1') !== '0'} onChange={(v) => change(() => draft.setValue('TXT_MULTILINE', v ? 1 : 0))} />
      <Check label={tr("阴影")} value={draft.value('CheckShadow', '1') !== '0'} onChange={(v) => change(() => draft.setValue('CheckShadow', v ? 1 : 0))} />
      <ColorField label={tr("阴影颜色")} value={Number(draft.value('ShadowColor', '65536'))} onChange={(v) => change(() => draft.setValue('ShadowColor', v))} />
      <Choice label={tr("文字类型")} options={["普通分页文字", "单行文字", "等距文字"]} value={Number(draft.value('TXT_TYPE', '0'))} onChange={(v) => change(() => draft.setValue('TXT_TYPE', v))} />
      <Choice label={tr("行间距类型")} options={["固定", "自动"]} value={Number(draft.value('LineSpaceType', '1'))} onChange={(v) => change(() => draft.setValue('LineSpaceType', v))} />
      {task.kind === 'WordArt' && <NumberField label={tr("旋转角度")} value={draft.number('WORDART/ART_TEXT', 'ART_ANGLE')} min={-360} max={360} onChange={(v) => change(() => draft.set('WORDART/ART_TEXT', 'ART_ANGLE', v))} />}
    </div>
  </Modal>;
}

export function JsonDialog({ session, target, onClose }) {
  const [source, setSource] = useState(() => JSON.stringify(encodeDocumentJson(target.data || target), null, 2));
  const original = target.data || target;
  return <Modal title={tr("JSON 属性")} width={880} onClose={onClose} onConfirm={() => {
    let data;
    try { data = JSON.parse(source); } catch { throw new Error(tr("JSON 格式不正确，请修正后再保存。")); }
    const parsed = decodeDocumentJson(data);
    if (parsed.documentElement.tagName !== original.tagName || (parsed.documentElement.namespaceURI || null) !== (original.namespaceURI || null)) throw new Error(tr("根节点必须保持 {tag} 及其命名空间。", { tag: original.tagName }));
    session.transact(tr("JSON 属性"), () => copyElement(original, parsed.documentElement));onClose();
  }}><textarea aria-label={tr("JSON 源码")} className="ic-json-editor" spellCheck={false} value={source} onChange={(event) => setSource(event.target.value)} style={{ width: '100%', minHeight: 440, fontFamily: 'Consolas, monospace', resize: 'vertical' }} /></Modal>;
}

const fillTypes = ['NO_FILL', 'GRADIENTFILL', 'PATTERNFILL ', 'PICTUREFILL ', 'VIDEOFILL   '];
function fillMode(task) {
  const mode = fillTypes.findIndex((v) => v.trim() === task.get('FillEffect', 'strFillType').trim());
  return mode < 0 ? Math.max(0, Math.min(4, task.number('FillEffect', 'effectpage'))) : mode;
}
function findAsset(assets, path) {
  return resolveMediaAsset(path, assets);
}

export function AssetField({ label, value, assets, onChange, disabled }) {
  return <Field label={tr(label)}><span className="ic-asset-field"><input value={value || ''} disabled={disabled} onChange={(event) => onChange(event.target.value)} placeholder={tr("从素材库选择，或输入原项目路径")} /><select aria-label={tr("{label}：选择素材", { label: tr(label) })} value="" disabled={disabled} onChange={(event) => onChange(event.target.value)}><option value="">{tr("素材库…")}</option>{[...(assets?.entries() || [])].map(([path, asset]) => <option key={path} value={path}>{asset.name || path}</option>)}</select></span></Field>;
}

export function EffectsFields({ draft, change, assets }) {
  const [tab, setTab] = useState(0);
  const num = (label, path, attr, min = 0, max = 86400, fallback = 0, disabled = false) => <NumberField key={attr} label={tr(label)} value={draft.number(path, attr, fallback)} min={min} max={max} disabled={disabled} onChange={(v) => change(() => draft.set(path, attr, v))} />;
  const col = (label, path, attr, fallback = 0, disabled = false) => <ColorField key={attr} label={tr(label)} value={draft.number(path, attr, fallback)} disabled={disabled} onChange={(v) => change(() => draft.set(path, attr, v))} />;
  const fill = fillMode(draft),background = draft.number('Effect', 'BackgroundType'),border = draft.number('Window_info/WINDOW_BORER', 'WINDOW_BORER_TYPE');
  return <><div className="ic-dialog-tabs" role="tablist">{["特效", "填充", "轮廓", "背景", "边框"].map((label, index) => <button type="button" role="tab" aria-selected={tab === index} className={tab === index ? 'active' : ''} key={label} onClick={() => setTab(index)}>{tr(label)}</button>)}</div>
    <div className="ic-fields" role="tabpanel" style={{ minHeight: 370 }}>
      {tab === 0 && <>
        {['In', 'Out'].map((which, i) => <React.Fragment key={which}>
          <Choice label={i ? tr("出场") : tr("进场")} value={draft.number('Effect', `Effect${which}`)} options={EFFECT_NAMES} onChange={(v) => change(() => draft.set('Effect', `Effect${which}`, v))} />
          <Field label={i ? tr("出场速度") : tr("进场速度")}><span className="ic-range-field"><input type="range" min={0} max={10} step={1} disabled={!draft.number('Effect', `Effect${which}`)} value={Math.max(0, Math.min(10, 11 - draft.number('Effect', `Effect${which}Speed`, 100) / 20))} onChange={(event) => change(() => draft.set('Effect', `Effect${which}Speed`, (11 - Number(event.target.value)) * 20))} /><span>{tr("{value} 毫秒", { value: draft.number('Effect', `Effect${which}Speed`, 100) })}</span></span></Field>
          {num(i ? tr("出场像素步长") : tr("进场像素步长"), 'Effect', `Effect${which}Space`, 1, 86400, 1, !draft.number('Effect', `Effect${which}`))}
        </React.Fragment>)}
        {num("停留 / 秒", 'Effect', 'EffectStopTime', 0, 86400, 1)}
        {num("延迟 / 秒", 'Effect', 'EffectDelay')}
        <Check label={tr("停留时闪烁")} value={draft.number('Effect', 'StopFlash')} onChange={(v) => change(() => draft.set('Effect', 'StopFlash', v ? 1 : 0))} />
        {num("闪烁间隔 / ms", 'Effect', 'StopFlashSpeed', 20, 10000, 100, !draft.number('Effect', 'StopFlash'))}
        <Check label={tr("等待播放结束")} value={draft.number('Effect', 'EFFECT_WAITFOREND', 1)} onChange={(v) => change(() => draft.set('Effect', 'EFFECT_WAITFOREND', v ? 1 : 0))} />
        <p className="ic-hint">{tr("画布显示静态效果。点击“预览”播放进场、出场、延迟和闪烁。")}</p>
      </>}
      {tab === 1 && <>
        <Choice label={tr("填充类型")} value={fill} options={["无填充", "渐变", "图案", "图片", "动画"]} onChange={(v) => change(() => {draft.set('FillEffect', 'strFillType', fillTypes[v]);draft.set('FillEffect', 'effectpage', Math.max(0, v - 1));})} />
        {col("起始颜色", 'FillEffect', 'StartColor', 255, fill !== 1)}{col("结束颜色", 'FillEffect', 'EndColor', 65280, fill !== 1)}
        <Choice label={tr("渐变方向")} value={draft.number('FillEffect', 'linearFillMode')} options={["水平", "垂直", "正向对角线", "反向对角线"]} disabled={fill !== 1} onChange={(v) => change(() => draft.set('FillEffect', 'linearFillMode', v))} />
        {col("前景颜色", 'FillEffect', 'ForeColor', 255, fill !== 2)}{col("背景颜色", 'FillEffect', 'BackColor', 65280, fill !== 2)}
        {num("图案样式", 'FillEffect', 'hatchStyle', 0, 52, 0, fill !== 2)}
        <AssetField label={tr("图片 / 动画")} assets={assets} value={draft.get('FillEffect', 'fileName')} disabled={fill < 3} onChange={(v) => change(() => draft.set('FillEffect', 'fileName', v))} />
        <p className="ic-hint">{tr("请先将图片、GIF 或视频导入素材库。浏览器仅解码其支持的媒体格式。")}</p>
      </>}
      {tab === 2 && <>
        {[["第一轮廓宽度", 'OutLinePathsize1'], ["第二轮廓宽度", 'OutLinePathsize2'], ["阴影宽度", 'OutLineShadowsize'], ["阴影水平偏移", 'OutLineOffsetx'], ["阴影垂直偏移", 'OutLineOffsety']].map(([label, attr]) => num(label, 'OutLineEffect', attr, attr.includes('Offset') ? -100 : 0, attr.includes('Offset') ? 100 : 64))}
        {col("第一轮廓颜色", 'OutLineEffect', 'OutLineColor1', 255)}{col("第二轮廓颜色", 'OutLineEffect', 'OutLineColor2', 16711680)}{col("阴影颜色", 'OutLineEffect', 'OutLineShadowColor', 8421504)}
      </>}
      {tab === 3 && <>
        <Choice label={tr("背景类型")} value={background} options={["透明", "纯色", "图片", "动画"]} onChange={(v) => change(() => draft.set('Effect', 'BackgroundType', v))} />
        {col("背景颜色", 'Effect', 'Backgroup', 0, background !== 1)}
        <AssetField label={tr("图片 / 动画")} assets={assets} disabled={background < 2} value={draft.get('Effect', background === 3 ? 'BackgroupAnimation' : 'BackgroupImage')} onChange={(v) => change(() => draft.set('Effect', background === 3 ? 'BackgroupAnimation' : 'BackgroupImage', v))} />
        {num("不透明度 / %", 'Effect', 'Alpha', 0, 100, 100)}
        <Check label={tr("使用透明颜色")} value={draft.number('Effect', 'Transparent')} onChange={(v) => change(() => draft.set('Effect', 'Transparent', v ? 1 : 0))} />
        {col("透明颜色", 'Effect', 'clsAlphaColor', 0, !draft.number('Effect', 'Transparent'))}
      </>}
      {tab === 4 && <>
        <Choice label={tr("边框类型")} value={border} options={["无边框", "实线", "移动边框"]} onChange={(v) => change(() => {draft.set('Window_info/WINDOW_BORER', 'WINDOW_BORER_TYPE', v);if (v && !draft.number('Window_info/WINDOW_BORER', 'WINDOW_BORER_SIZE')) draft.set('Window_info/WINDOW_BORER', 'WINDOW_BORER_SIZE', 1);})} />
        {num("边框宽度", 'Window_info/WINDOW_BORER', 'WINDOW_BORER_SIZE', 0, 64, 0, !border)}
        {col("边框颜色", 'Window_info/WINDOW_BORER', 'WINDOW_BORER_COLOR', 0, !border)}
      </>}
    </div>
  </>;
}

export function EffectsDialog({ session, task, onClose, assets, onConfirm }) {
  const [draft, change] = useTaskDraft(task);
  return <Modal title={tr("效果属性")} width={760} onClose={onClose} onConfirm={() => {
    const fill = fillMode(draft),bg = draft.number('Effect', 'BackgroundType');
    const paths = [fill >= 3 && draft.get('FillEffect', 'fileName'), bg >= 2 && draft.get('Effect', bg === 3 ? 'BackgroupAnimation' : 'BackgroupImage')].filter((v) => v !== false);
    if (paths.some((path) => !path || !findAsset(assets, path))) throw new Error(tr("请选择素材库中已导入的填充或背景文件。"));
    if (onConfirm) onConfirm(draft);else session.transact(tr("效果属性"), () => copyElement(task.data, draft.data));
    onClose();
  }}><EffectsFields draft={draft} change={change} assets={assets} /></Modal>;
}

export function RichEditor({ task, onCommit, large = false, compact = false, onBinaryChange, onEdit, onLayout, onEffects }) {
  const ref = useRef(null);
  const textPath = task.kind === 'WordArt' ? 'WORDART/ART_TEXT' : 'Content';
  const initial = task.value(textPath);
  const [family, setFamily] = useState('Tahoma');
  const [size, setSize] = useState(16);
  const [color, setColor] = useState('#00ff00');
  const [, refresh] = useState(0);
  const [formatting, setFormatting] = useState({});
  const [fontPicker, setFontPicker] = useState(null);
  const savedRange = useRef(null);
  const inputRef = useRef(null);
  const commit = () => {
    if (!ref.current) return;
    onCommit(htmlToRtf(ref.current.innerHTML));
  };
  useEffect(() => {
    if (ref.current && document.activeElement !== ref.current) ref.current.innerHTML = rtfToHtml(initial || '');
  }, [task.id, initial]);
  const format = (command, value) => {
    ref.current?.focus();
    const previous = ref.current?.innerHTML;
    document.execCommand(command, false, value);
    if (ref.current && ref.current.innerHTML !== previous && !['copy', 'selectAll'].includes(command)) onCommit(htmlToRtf(ref.current.innerHTML));
    refresh((v) => v + 1);
    updateSelection();
  };
  const updateSelection = () => {
    setFormatting(Object.fromEntries(['bold', 'italic', 'underline'].map((command) => [command, document.queryCommandState(command)])));
    const selection = window.getSelection();
    const node = selection?.anchorNode?.nodeType === 3 ? selection.anchorNode.parentElement : selection?.anchorNode;
    if (node instanceof Element && ref.current?.contains(node)) {
      if (selection.rangeCount) savedRange.current = selection.getRangeAt(0).cloneRange();
      const computed = window.getComputedStyle(node);
      setFamily(computed.fontFamily.split(',')[0].replace(/["']/g, '').trim());
      setSize(Math.round(parseFloat(computed.fontSize) || 16));
      const rgb = computed.color.match(/[\d.]+/g)?.slice(0, 3).map(Number);
      if (rgb?.length === 3) setColor(`#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`);
    }
  };
  const restoreSelection = () => {
    ref.current?.focus();
    const range = savedRange.current;
    if (range && range.startContainer.isConnected && range.endContainer.isConnected) {
      const selection = window.getSelection();selection.removeAllRanges();selection.addRange(range);
    }
  };
  const applyFont = (values) => {
    restoreSelection();
    document.execCommand('fontName', false, values.family);
    document.execCommand('fontSize', false, '7');
    ref.current.querySelectorAll('font[size="7"]').forEach((node) => {node.removeAttribute('size');node.style.fontSize = `${values.size}px`;});
    for (const command of ['bold', 'italic', 'underline']) if (Boolean(document.queryCommandState(command)) !== Boolean(values[command])) document.execCommand(command, false);
    document.execCommand('foreColor', false, values.color);
    commit();setFamily(values.family);setSize(values.size);setColor(values.color);setFontPicker(null);updateSelection();
  };
  const downloadRtf = () => {
    const raw = task.value(textPath);
    const url = URL.createObjectURL(new Blob([raw], { type: 'application/rtf' }));
    const a = document.createElement('a');a.href = url;a.download = 'Text.rtf';a.click();setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <div className={`ic-rich-container${compact ? ' ic-rich-compact' : ''}`}>
    <div className="ic-text-tools" onMouseDown={(event) => {if (event.target.tagName === 'BUTTON') event.preventDefault();}}>
      {large && <><button type="button" onClick={() => inputRef.current.click()}>{tr("打开…")}</button><button type="button" onClick={downloadRtf}>{tr("保存 RTF…")}</button></>}
      <button type="button" title={tr("{family}，{size} 像素", { family, size })} onClick={() => {updateSelection();setFontPicker({ family, size, color, bold: formatting.bold, italic: formatting.italic, underline: formatting.underline });}}>{tr("字体…")}</button>
      {[['B', 'bold', "粗体"], ['I', 'italic', "斜体"], ['U', 'underline', "下划线"]].map(([label, command, title]) => <button key={command} type="button" title={tr(title)} aria-label={tr(title)} aria-pressed={Boolean(formatting[command])} className={formatting[command] ? 'active' : ''} onClick={() => format(command)}>{tr(label)}</button>)}
      {!compact && onBinaryChange && <button type="button" title={tr("文字的 RGB 分量小于 100 置 0，大于等于 100 置 255。背景保留原色。")} aria-pressed={task.binaryTextColor} className={task.binaryTextColor ? 'active' : ''} onClick={() => onBinaryChange(!task.binaryTextColor)}>{tr("去抗锯齿")}</button>}
      <label className="ic-color-button">{tr("颜色")}<input aria-label={tr("文字颜色")} type="color" value={color} onChange={(event) => {setColor(event.target.value);format('foreColor', event.target.value);}} /></label>
      {!compact && [["居左", 'justifyLeft'], ["居中", 'justifyCenter'], ["居右", 'justifyRight']].map(([label, command]) => <button key={command} type="button" onClick={() => format(command)}>{tr(label)}</button>)}
      {!compact && onEdit && <button type="button" onClick={onEdit}>{tr("编辑…")}</button>}
      {!compact && onEffects && <button type="button" onClick={onEffects}>{tr("文字特效…")}</button>}
      {!compact && onLayout && <button type="button" onClick={onLayout}>{tr("排版…")}</button>}
    </div>
    {large && <div className="ic-row"><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => format('cut')}>{tr("剪切")}</button><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => format('copy')}>{tr("复制")}</button><button type="button" onClick={async () => {
        try {const text = await navigator.clipboard.readText();format('insertText', text);} catch {ref.current?.focus();}
      }} title={tr("如浏览器未授权读取剪贴板，请在文字区域按 Ctrl+V")}>{tr("粘贴")}</button><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => format('undo')}>{tr("撤销")}</button><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => format('redo')}>{tr("重做")}</button><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => format('selectAll')}>{tr("全选")}</button></div>}
    <input ref={inputRef} type="file" accept=".txt,.rtf" hidden onChange={async (event) => {const file = event.target.files[0];if (!file) return;const raw = await file.text();ref.current.innerHTML = rtfToHtml(raw);onCommit(file.name.toLowerCase().endsWith('.rtf') ? raw : htmlToRtf(ref.current.innerHTML));event.target.value = '';}} />
    <div ref={ref} className="ic-rich-editor" role="textbox" aria-label={task.kind === 'WordArt' ? tr("艺术字内容") : tr("文字内容")} aria-multiline="true" contentEditable suppressContentEditableWarning spellCheck={false} style={{ minHeight: large ? 280 : 104, maxHeight: compact ? 180 : undefined, background: '#000', color: '#00ff00', overflow: 'auto' }} onInput={commit} onMouseUp={updateSelection} onKeyUp={updateSelection} onKeyDown={(event) => {
      if (large && (event.ctrlKey || event.metaKey) && ['o', 's'].includes(event.key.toLowerCase())) {event.preventDefault();event.key.toLowerCase() === 'o' ? inputRef.current.click() : downloadRtf();}
    }} onPaste={(event) => {
      // Paste plain text so external HTML cannot introduce scripts, images or remote requests.
      event.preventDefault();document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));commit();
    }} />
    {compact && onEdit && <button type="button" className="ic-rich-open ic-primary" onClick={onEdit}>{tr("打开完整编辑器")}</button>}
    {large && <p className="ic-hint">{tr("{count} 字符。已有富文本保留原 RTF；编辑后以 RTF 保存。", { count: rtfToText(initial || '').length })}</p>}
    {fontPicker && <SelectionFontDialog initial={fontPicker} onClose={() => {setFontPicker(null);restoreSelection();}} onConfirm={applyFont} />}
  </div>;
}

function SelectionFontDialog({ initial, onClose, onConfirm }) {
  const [values, setValues] = useState(initial);
  return <Modal title={tr("字体")} width={530} onClose={onClose} onConfirm={() => {
    if (!values.family.trim()) throw new Error(tr("请输入字体名称。"));
    if (!Number.isFinite(values.size) || values.size < 1 || values.size > 512) throw new Error(tr("字号必须在 {min}–{max} 像素之间。", { min: 1, max: 512 }));
    onConfirm(values);
  }}><div className="ic-fields">
    <Field label={tr("字体")}><><input aria-label={tr("字体名称")} list="ic-font-families" value={values.family} onChange={(event) => setValues((v) => ({ ...v, family: event.target.value }))} /><datalist id="ic-font-families">{['Tahoma', 'Arial', 'Segoe UI', 'Microsoft YaHei', 'SimSun', 'SimHei', 'KaiTi', 'Consolas', 'Times New Roman'].map((f) => <option value={f} key={f} />)}</datalist></></Field>
    <NumberField label={tr("字号 / 像素")} value={values.size} min={1} max={512} onChange={(size) => setValues((v) => ({ ...v, size }))} />
    <div className="ic-row">{[["粗体", 'bold'], ["斜体", 'italic'], ["下划线", 'underline']].map(([label, key]) => <Check key={key} label={tr(label)} value={values[key]} onChange={(value) => setValues((v) => ({ ...v, [key]: value }))} />)}</div>
    <ColorField label={tr("文字颜色")} value={values.color} onChange={(color) => setValues((v) => ({ ...v, color }))} />
    <div style={{ padding: 16, minHeight: 100, background: '#000', overflow: 'auto', color: values.color, fontFamily: values.family, fontSize: values.size, fontWeight: values.bold ? 700 : 400, fontStyle: values.italic ? 'italic' : 'normal', textDecoration: values.underline ? 'underline' : 'none' }}>{tr("AaBbYyZz 中文 123")}</div>
  </div></Modal>;
}

export function TextEditDialog({ session, task, assets, onClose }) {
  const [draft, change] = useTaskDraft(task);
  const [nested, setNested] = useState(null);
  const path = task.kind === 'WordArt' ? 'WORDART/ART_TEXT' : 'Content';
  return <>
    <Modal title={task.kind === 'WordArt' ? tr("艺术字编辑") : tr("文字编辑")} width={1120} onClose={onClose} onConfirm={() => {document.activeElement?.blur();session.transact(tr("文字编辑"), () => copyElement(task.data, draft.data));onClose();}}>
      <RichEditor task={draft} large onCommit={(rtf) => change(() => draft.setValue(path, rtf))} onBinaryChange={(v) => change(() => {draft.binaryTextColor = v;})} onEffects={() => setNested('effects')} onLayout={() => setNested('layout')} />
    </Modal>
    {nested === 'effects' && <EffectsDialog task={draft} assets={assets} onClose={() => setNested(null)} onConfirm={(copy) => change(() => copyElement(draft.data, copy.data))} />}
    {nested === 'layout' && <LayoutDialog task={draft} onClose={() => setNested(null)} onConfirm={(copy) => change(() => copyElement(draft.data, copy.data))} />}
  </>;
}

export function FontDialog({ task, path, session, onClose }) {
  const [values, setValues] = useState({ face: task.get(path, 'FaceName', 'Tahoma'), size: Math.abs(task.number(path, 'Height', -16)), bold: task.number(path, 'Weight', 400) >= 700, italic: task.number(path, 'Italic'), underline: task.number(path, 'Underline') });
  return <Modal title={tr("字体")} width={500} onClose={onClose} onConfirm={() => {
    if (!values.face.trim()) throw new Error(tr("请输入字体名称。"));
    session.transact(tr("字体"), () => {task.set(path, 'FaceName', values.face);task.set(path, 'Height', -values.size);task.set(path, 'Weight', values.bold ? 700 : 400);task.set(path, 'Italic', values.italic ? 1 : 0);task.set(path, 'Underline', values.underline ? 1 : 0);});onClose();
  }}><div className="ic-fields"><TextField label={tr("字体名称")} value={values.face} onChange={(face) => setValues((v) => ({ ...v, face }))} /><NumberField label={tr("像素高度")} min={1} max={512} value={values.size} onChange={(size) => setValues((v) => ({ ...v, size }))} />{[["粗体", 'bold'], ["斜体", 'italic'], ["下划线", 'underline']].map(([label, key]) => <Check key={key} label={tr(label)} value={values[key]} onChange={(value) => setValues((v) => ({ ...v, [key]: value }))} />)}<p style={{ fontFamily: values.face, fontSize: values.size, fontWeight: values.bold ? 700 : 400, fontStyle: values.italic ? 'italic' : 'normal', textDecoration: values.underline ? 'underline' : 'none', overflow: 'auto' }}>{tr("ABC 123 中文预览")}</p></div></Modal>;
}

export function MediaDialog({ session, file, assets, onClose }) {
  const [copy] = useState(() => file.cloneNode(true));
  const [, refresh] = useState(0);
  const [failed, setFailed] = useState(false);
  const [effects, setEffects] = useState(null);
  const cut = () => {let node = [...copy.children].find((n) => n.tagName === 'IMAGE_CUT');if (!node) {node = copy.ownerDocument.createElement('IMAGE_CUT');copy.appendChild(node);}return node;};
  const value = (key, fallback = 0) => Number(cut().getAttribute(key) ?? fallback);
  const set = (key, v) => {cut().setAttribute(key, v);refresh((n) => n + 1);};
  const path = copy.getAttribute('FILE_PTAH'),asset = findAsset(assets, path);
  return <><Modal title={tr("素材属性")} width={940} onClose={onClose} onConfirm={() => {
      if (value('IMAGE_CUT_RIGHT', 400) <= value('IMAGE_CUT_LEFT') || value('IMAGE_CUT_BOTTOM', 300) <= value('IMAGE_CUT_TOP')) throw new Error(tr("裁剪右边界和下边界必须大于左边界和上边界。"));
      session.transact(tr("素材属性"), () => {
        copyElement(file, copy);
        if (session.task?.kind === 'File' && [...session.task.files].includes(file)) {
          for (const name of ['Effect', 'FillEffect', 'OutLineEffect']) {
            const source = [...file.children].find((node) => node.tagName === name);
            if (source) {[...session.task.data.children].find((node) => node.tagName === name)?.remove();session.task.data.appendChild(source.cloneNode(true));}
          }
        }
      });onClose();
    }}><div className="ic-media-dialog" style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 1fr) 280px', gap: 20 }}>
    <div><div style={{ width: '100%', minHeight: 300, background: '#000', display: 'grid', placeItems: 'center', position: 'relative', overflow: 'hidden' }}>
      {asset && !failed ? /\.(mp4|avi|wmv|mpe?g|webm|mov)$/i.test(path) ? <video src={asset.url} controls style={{ maxWidth: '100%', maxHeight: 300 }} onError={() => setFailed(true)} /> : <img src={asset.url} alt={tr("素材原图")} style={{ maxWidth: '100%', maxHeight: 300 }} onError={() => setFailed(true)} /> : <p className="ic-hint">{failed ? tr("浏览器无法解码此媒体，请替换为兼容格式。") : tr("素材未导入。请在素材库中导入原文件。")}</p>}
      <div aria-label={tr("裁剪范围")} style={{ position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box', border: '1px dashed #00ff00', left: `${value('IMAGE_CUT_LEFT') / 4}%`, top: `${value('IMAGE_CUT_TOP') / 3}%`, width: `${(value('IMAGE_CUT_RIGHT', 400) - value('IMAGE_CUT_LEFT')) / 4}%`, height: `${(value('IMAGE_CUT_BOTTOM', 300) - value('IMAGE_CUT_TOP')) / 3}%` }} />
    </div><p className="ic-hint">{tr("裁剪沿用原程序 400 × 300 坐标空间。上图绿色虚线表示裁剪范围，效果在节目画布中显示。")}</p></div>
    <div className="ic-fields">{[["左", 'IMAGE_CUT_LEFT', 0, 399], ["上", 'IMAGE_CUT_TOP', 0, 299], ["右", 'IMAGE_CUT_RIGHT', 400, 400], ["下", 'IMAGE_CUT_BOTTOM', 300, 300]].map(([label, key, fallback, max]) => <NumberField label={tr(label)} key={key} value={value(key, fallback)} max={max} onChange={(v) => set(key, v)} />)}<Choice label={tr("图像滤镜")} options={IMAGE_FILTER_NAMES} value={value('IMAGE_EFFECT')} onChange={(v) => set('IMAGE_EFFECT', v)} />
      <button type="button" onClick={() => {
            const root = copy.ownerDocument.createElement('PLAY_TASK');
            root.setAttribute('PLAY_TYPE', 'VIDEOTASKOBJECT');
            const effect = [...copy.children].find((node) => node.tagName === 'Effect');
            if (effect) root.appendChild(effect.cloneNode(true));
            setEffects(new ProgramTask(root));
          }}>{tr("播放效果…")}</button>
    </div>
  </div></Modal>
    {effects && <EffectsDialog task={effects} assets={assets} onClose={() => setEffects(null)} onConfirm={(draft) => {
      for (const name of ['Effect', 'FillEffect', 'OutLineEffect']) {
        const source = [...draft.data.children].find((node) => node.tagName === name);
        if (source) {[...copy.children].find((node) => node.tagName === name)?.remove();copy.appendChild(source.cloneNode(true));}
      }
      refresh((n) => n + 1);
    }} />}
  </>;
}

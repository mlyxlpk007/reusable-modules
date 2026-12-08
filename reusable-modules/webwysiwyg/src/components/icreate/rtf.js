// Browser counterpart of the native RichEdit input. The document keeps original RTF
// until the user edits it. This reader handles formatted runs, not embedded OLE.
const DEFAULT = { font: 'Arial', size: 16, color: '#00ff00', background: '#000000', bold: false, italic: false, underline: false, align: 'left' };
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rgbHex = (r, g, b) => '#' + [r, g, b].map(c => Math.min(255, Math.max(0, c)).toString(16).padStart(2, '0')).join('');

export function rtfToRuns(content = '') {
  const source = String(content);
  if (!/^\s*\{\\rtf/i.test(source)) return [{ ...DEFAULT, text: source }];
  const fonts = {};
  const codePage = Number(/\\ansicpg(\d+)/.exec(source)?.[1] || 1252);
  for (const match of source.matchAll(/\{\\f(\d+)([^{}]*);\}/g)) {
    const decoded = match[2].replace(/(?:\\'[a-f\d]{2})+/ig, bytes => {
      try { return new TextDecoder(codePage === 936 ? 'gbk' : 'windows-1252').decode(Uint8Array.from([...bytes.matchAll(/\\'([a-f\d]{2})/ig)].map(item => parseInt(item[1], 16)))); }
      catch { return ''; }
    }).replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(Number(n) < 0 ? 65536 + Number(n) : Number(n)));
    fonts[Number(match[1])] = decoded.replace(/\\[a-z]+-?\d*\s?/g, '').trim() || DEFAULT.font;
  }
  const colorTable = /\{\\colortbl([^{}]*)\}/.exec(source)?.[1] || '';
  const colors = colorTable.split(';').map(part => {
    if (!part.trim()) return null;
    return rgbHex(Number(/\\red(\d+)/.exec(part)?.[1] || 0), Number(/\\green(\d+)/.exec(part)?.[1] || 0), Number(/\\blue(\d+)/.exec(part)?.[1] || 0));
  });
  let state = { ...DEFAULT, skip: false, uc: 1 };
  const stack = [];
  const runs = [];
  let skipFallback = 0;
  let page = 1252;
  const skipGroups = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer', 'listtable', 'listoverridetable', 'generator', 'fldinst', 'xmlnstbl', 'themedata', 'colorschememapping', 'datastore']);
  const emit = text => {
    if (state.skip || !text) return;
    const style = { ...DEFAULT, ...state };
    delete style.skip; delete style.uc;
    const last = runs[runs.length - 1];
    if (last && Object.keys(DEFAULT).every(key => last[key] === style[key])) last.text += text;
    else runs.push({ ...style, text });
  };
  for (let i = 0; i < source.length;) {
    const char = source[i++];
    if (char === '{') { stack.push({ ...state }); continue; }
    if (char === '}') { state = stack.pop() || state; continue; }
    if (char === '\r' || char === '\n') continue;
    if (char !== '\\') {
      if (skipFallback) { skipFallback--; continue; }
      emit(char); continue;
    }
    const next = source[i];
    if (next === "'") {
      const bytes = [];
      while (source[i] === "'" && /^[a-f\d]{2}$/i.test(source.slice(i + 1, i + 3))) {
        bytes.push(parseInt(source.slice(i + 1, i + 3), 16)); i += 3;
        if (source[i] === '\\' && source[i + 1] === "'") i++;
        else break;
      }
      if (skipFallback) { skipFallback = Math.max(0, skipFallback - bytes.length); continue; }
      try { emit(new TextDecoder(page === 936 ? 'gbk' : page === 65001 ? 'utf-8' : 'windows-1252').decode(new Uint8Array(bytes))); }
      catch { emit(String.fromCharCode(...bytes)); }
      continue;
    }
    if (next === '\\' || next === '{' || next === '}') { i++; if (skipFallback) skipFallback--; else emit(next); continue; }
    if (next === '*') { state.skip = true; i++; continue; }
    if (next === '~') { emit('\u00a0'); i++; continue; }
    if (next === '_') { emit('\u2011'); i++; continue; }
    if (next === '-') { i++; continue; }
    const control = /^([a-z]+)(-?\d+)? ?/i.exec(source.slice(i));
    if (!control) { i++; continue; }
    i += control[0].length;
    const word = control[1].toLowerCase();
    const n = control[2] === undefined ? 1 : Number(control[2]);
    if (skipGroups.has(word)) { state.skip = true; continue; }
    if (word === 'ansicpg') page = n;
    if (state.skip) continue;
    switch (word) {
      case 'par': case 'line': emit('\n'); break;
      case 'tab': emit('\t'); break;
      case 'b': state.bold = n !== 0; break;
      case 'i': state.italic = n !== 0; break;
      case 'ul': state.underline = n !== 0; break;
      case 'ulnone': state.underline = false; break;
      case 'fs': state.size = Math.max(1, Math.min(512, n * 2 / 3)); break;
      case 'f': state.font = fonts[n] || DEFAULT.font; break;
      case 'cf': state.color = colors[n] || DEFAULT.color; break;
      case 'highlight': case 'cb': state.background = colors[n] || DEFAULT.background; break;
      case 'ql': state.align = 'left'; break;
      case 'qc': state.align = 'center'; break;
      case 'qr': state.align = 'right'; break;
      case 'qj': state.align = 'justify'; break;
      case 'pard': state.align = 'left'; break;
      case 'plain': state = { ...state, ...DEFAULT }; break;
      case 'uc': state.uc = Math.max(0, n); break;
      case 'u': emit(String.fromCharCode(n < 0 ? 65536 + n : n)); skipFallback = state.uc; break;
      case 'emdash': emit('\u2014'); break;
      case 'endash': emit('\u2013'); break;
      case 'lquote': emit('\u2018'); break;
      case 'rquote': emit('\u2019'); break;
      case 'ldblquote': emit('\u201c'); break;
      case 'rdblquote': emit('\u201d'); break;
      case 'bullet': emit('\u2022'); break;
      case 'bin': i += Math.max(0, n); break;
      default: break;
    }
  }
  return runs.length ? runs : [{ ...DEFAULT, text: '' }];
}

export function rtfToText(content) { return rtfToRuns(content).map(run => run.text).join(''); }

export function rtfToHtml(content) {
  const paragraphs = [];
  let line = '', align = 'left';
  for (const run of rtfToRuns(content)) {
    const parts = run.text.split('\n');
    parts.forEach((part, index) => {
      if (index) { paragraphs.push(`<div style="text-align:${align}">${line || '<br>'}</div>`); line = ''; }
      align = run.align;
      if (part) line += `<span style="font-family:${escapeHtml(run.font)};font-size:${run.size}px;color:${run.color};background-color:${run.background};font-weight:${run.bold ? '700' : '400'};font-style:${run.italic ? 'italic' : 'normal'};text-decoration:${run.underline ? 'underline' : 'none'}">${escapeHtml(part).replace(/\t/g, '&emsp;')}</span>`;
    });
  }
  paragraphs.push(`<div style="text-align:${align}">${line || '<br>'}</div>`);
  return paragraphs.join('');
}

function encodeRtf(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (text[i] === '\n') out += '\\par\n';
    else if (text[i] === '\t') out += '\\tab ';
    else if ('\\{}'.includes(text[i])) out += '\\' + text[i];
    else if (c < 128) out += text[i];
    else out += `\\u${c > 32767 ? c - 65536 : c}?`;
  }
  return out;
}

const normalizedColor = color => {
  const match = /^rgba?\(\s*(\d+)[, ]+\s*(\d+)[, ]+\s*(\d+)/.exec(color || '');
  if (match) return rgbHex(...match.slice(1, 4).map(Number));
  if (/^#[a-f\d]{3}$/i.test(color)) return '#' + color.slice(1).split('').map(c => c + c).join('');
  return /^#[a-f\d]{6}$/i.test(color || '') ? color.toLowerCase() : '#000000';
};

export function runsToRtf(runs) {
  const faces = [...new Set(runs.map(r => r.font || DEFAULT.font))];
  const colors = [...new Set(runs.flatMap(r => [normalizedColor(r.color || DEFAULT.color), normalizedColor(r.background || DEFAULT.background)]))];
  const colortbl = colors.map(c => `\\red${parseInt(c.slice(1, 3), 16)}\\green${parseInt(c.slice(3, 5), 16)}\\blue${parseInt(c.slice(5, 7), 16)};`).join('');
  const fonttbl = faces.map((face, i) => `{\\f${i}\\fnil ${encodeRtf(face)};}`).join('');
  const body = runs.map(r => `{\\f${faces.indexOf(r.font || DEFAULT.font)}\\fs${Math.round((r.size || DEFAULT.size) * 1.5)}\\cf${colors.indexOf(normalizedColor(r.color || DEFAULT.color)) + 1}\\highlight${colors.indexOf(normalizedColor(r.background || DEFAULT.background)) + 1}\\b${r.bold ? 1 : 0}\\i${r.italic ? 1 : 0}\\ul${r.underline ? 1 : 0}\\q${r.align === 'center' ? 'c' : r.align === 'right' ? 'r' : r.align === 'justify' ? 'j' : 'l'} ${encodeRtf(r.text || '')}}`).join('');
  return `{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1{\\fonttbl${fonttbl}}{\\colortbl;${colortbl}}${body}}`;
}

export function plainTextToRtf(text, style = {}) { return runsToRtf([{ ...DEFAULT, ...style, text }]); }

export function htmlToRtf(html) {
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  const runs = [];
  function walk(node, inherited) {
    if (node.nodeType === 3) { if (node.nodeValue) runs.push({ ...inherited, text: node.nodeValue }); return; }
    if (node.nodeType !== 1) return;
    const name = node.tagName.toLowerCase();
    if (['script', 'style', 'iframe', 'object'].includes(name)) return;
    const s = node.style;
    const style = { ...inherited };
    if (s.fontFamily) style.font = s.fontFamily.replace(/["']/g, '').split(',')[0].trim();
    if (s.fontSize) style.size = parseFloat(s.fontSize) * (s.fontSize.endsWith('pt') ? 4 / 3 : 1);
    if (s.color || node.getAttribute('color')) style.color = normalizedColor(s.color || node.getAttribute('color'));
    if (s.backgroundColor && s.backgroundColor !== 'transparent') style.background = normalizedColor(s.backgroundColor);
    if (['b', 'strong'].includes(name) || s.fontWeight === 'bold' || Number(s.fontWeight) >= 600) style.bold = true;
    else if (s.fontWeight === 'normal' || s.fontWeight === '400') style.bold = false;
    if (['i', 'em'].includes(name) || s.fontStyle === 'italic') style.italic = true;
    else if (s.fontStyle === 'normal') style.italic = false;
    if (name === 'u' || s.textDecoration.includes('underline')) style.underline = true;
    if (s.textAlign) style.align = s.textAlign;
    if (node.getAttribute('face')) style.font = node.getAttribute('face');
    if (name === 'br') { runs.push({ ...style, text: '\n' }); return; }
    const block = ['div', 'p', 'li', 'h1', 'h2', 'h3', 'blockquote'].includes(name);
    if (block && runs.length && !runs.at(-1).text.endsWith('\n')) runs.push({ ...style, text: '\n' });
    [...node.childNodes].forEach(child => walk(child, style));
    if (block && node.nextSibling && !runs.at(-1)?.text.endsWith('\n')) runs.push({ ...style, text: '\n' });
  }
  [...doc.body.childNodes].forEach(node => walk(node, DEFAULT));
  return runsToRtf(runs.length ? runs : [{ ...DEFAULT, text: '' }]);
}

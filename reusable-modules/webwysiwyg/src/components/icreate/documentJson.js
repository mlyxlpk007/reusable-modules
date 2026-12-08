import { tr } from './i18n.js';
// Compact, lossless DOM data codec shared by editable projects and playback
// manifests. XML text is never embedded in the JSON representation.
// Element: [nameOrId, [attributeNameOrId, value, ...], ...children]. Strings (or
// dictionary ids) are text; [-1,value] CDATA; [-2,value] comment; [-3,nameId,value] PI.
const utf8 = new TextEncoder();
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
export const DOCUMENT_JSON_LIMITS = Object.freeze({ maxDepth: 256, maxNodes: 1000000, maxStrings: 65536, maxAttributes: 4096, maxExpandedBytes: 64 * 1024 * 1024 });
const limitsFor = options => {
  const limits = { ...DOCUMENT_JSON_LIMITS, ...options?.limits };
  for (const [name, value] of Object.entries(limits)) if (!Number.isSafeInteger(value) || value < 1 || value > DOCUMENT_JSON_LIMITS[name]) throw new Error(tr('工程 JSON 限制 {name} 无效。', { name }));
  return limits;
};
const DOCUMENT_JSON_ERROR = 'XSTUDIO_DOCUMENT_JSON';
const fail = (template, params = {}) => {
  // Only literal validation templates reach this helper; document values are params.
  const error = new Error(tr(`工程 JSON 数据无效：${template}`, params));
  error.code = DOCUMENT_JSON_ERROR;
  throw error;
};

function tracker(limits) {
  let nodes = 0, expanded = 0;
  const sizes = new Map();
  return {
    node(depth) { if (depth > limits.maxDepth || ++nodes > limits.maxNodes) fail('节点数量或嵌套深度超过限制。'); },
    string(text) {
      if (!sizes.has(text)) sizes.set(text, utf8.encode(text).length);
      expanded += sizes.get(text);
      if (expanded > limits.maxExpandedBytes) fail('展开后的文档内容超过大小限制。');
      return text;
    }
  };
}

function sourceNodes(source) {
  if (source?.nodeType === 1) {
    const element = source.cloneNode(true);
    for (let ancestor = source.parentNode; ancestor?.nodeType === 1; ancestor = ancestor.parentNode) {
      for (const attribute of Array.from(ancestor.attributes)) {
        if ((attribute.name === 'xmlns' || attribute.name.startsWith('xmlns:')) && !element.hasAttribute(attribute.name)) element.setAttributeNS(XMLNS_NS, attribute.name, attribute.value);
      }
    }
    return [element];
  }
  if (source?.nodeType === 9) return Array.from(source.childNodes).filter(node => !(node.nodeType === 7 && node.nodeName.toLowerCase() === 'xml') && !(node.nodeType === 3 && !node.nodeValue.trim()));
  fail('需要有效的 Document 或 Element。');
}

export function encodeDocumentJson(source, options = {}) {
  const limits = limitsFor(options), budget = tracker(limits), strings = [], valueCounts = new Map();
  const value = text => { budget.string(text); valueCounts.set(text, (valueCounts.get(text) || 0) + 1); };
  const name = value;
  function scan(node, depth) {
    budget.node(depth);
    if (node.nodeType === 1) {
      name(node.nodeName);
      if (node.attributes.length > limits.maxAttributes) fail('单个节点属性数量超过限制。');
      for (const attr of Array.from(node.attributes)) { name(attr.name); value(attr.value); }
      for (const child of Array.from(node.childNodes)) scan(child, depth + 1);
    } else if ([3, 4, 8].includes(node.nodeType)) value(node.nodeValue || '');
    else if (node.nodeType === 7) { name(node.nodeName); value(node.nodeValue || ''); }
    else fail('不支持的节点类型 {type}，DOCTYPE/实体定义不能导入。', { type: node.nodeType });
  }
  const nodes = sourceNodes(source); nodes.forEach(node => scan(node, 1));
  const refs = new Map();
  for (const [text, count] of valueCounts) {
    if (strings.length >= limits.maxStrings || count < 2) continue;
    const literalBytes = utf8.encode(JSON.stringify(text)).length, refBytes = String(strings.length).length;
    // Include the dictionary string and its comma in the comparison. Short
    // one-off values remain literals rather than assuming JSON is smaller.
    if (literalBytes * (count - 1) > refBytes * count + 1) { refs.set(text, strings.length); strings.push(text); }
  }
  const ref = text => {
    const index = refs.get(text);
    return index !== undefined && String(index).length < utf8.encode(JSON.stringify(text)).length ? index : text;
  };
  function encode(node) {
    if (node.nodeType === 1) return [ref(node.nodeName), Array.from(node.attributes).flatMap(attr => [ref(attr.name), ref(attr.value)]), ...Array.from(node.childNodes).map(encode)];
    if (node.nodeType === 3) return ref(node.nodeValue || '');
    if (node.nodeType === 4) return [-1, ref(node.nodeValue || '')];
    if (node.nodeType === 8) return [-2, ref(node.nodeValue || '')];
    return [-3, ref(node.nodeName), ref(node.nodeValue || '')];
  }
  return { v: 1, s: strings, d: nodes.map(encode) };
}

export function decodeDocumentJson(data, options = {}) {
  const limits = limitsFor(options), budget = tracker(limits);
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.v !== 1) fail('不支持的文档编码版本。');
  if (!Array.isArray(data.s) || data.s.length > limits.maxStrings || !data.s.every(value => typeof value === 'string')) fail('字符串字典无效。');
  if (!Array.isArray(data.d) || !data.d.length || data.d.length > limits.maxNodes) fail('文档根节点无效。');
  if (data.s.reduce((bytes, text) => bytes + utf8.encode(text).length, 0) > limits.maxExpandedBytes) fail('字典超过大小限制。');
  const document = new DOMParser().parseFromString('<XStudioRoot/>', 'application/xml'); document.removeChild(document.documentElement);
  const read = token => {
    const text = typeof token === 'string' ? token : Number.isSafeInteger(token) && token >= 0 && token < data.s.length ? data.s[token] : fail('字符串引用越界。');
    return budget.string(text);
  };
  const readName = token => {
    if (typeof token === 'string') { if (!token) fail('节点或属性名称不能为空。'); return read(token); }
    if (!Number.isSafeInteger(token) || token < 0 || token >= data.s.length || !data.s[token]) fail('节点或属性名称引用无效。');
    return read(token);
  };
  function decode(entry, depth, inherited) {
    budget.node(depth);
    if (typeof entry === 'string' || typeof entry === 'number') return document.createTextNode(read(entry));
    if (!Array.isArray(entry) || !entry.length || !(typeof entry[0] === 'string' || Number.isSafeInteger(entry[0]))) fail('节点结构无效。');
    const type = entry[0];
    if (typeof type === 'number' && type < 0) {
      if (type === -1 && entry.length === 2) {
        const text = read(entry[1]); if (text.includes(']]>')) fail('CDATA 内容不能包含 ]]>。');
        return document.createCDATASection(text);
      }
      if (type === -2 && entry.length === 2) {
        const text = read(entry[1]); if (text.includes('--') || text.endsWith('-')) fail('注释内容不合法。');
        return document.createComment(text);
      }
      if (type === -3 && entry.length === 3) {
        const target = readName(entry[1]), text = read(entry[2]);
        if (target.toLowerCase() === 'xml' || text.includes('?>')) fail('处理指令不合法。');
        return document.createProcessingInstruction(target, text);
      }
      fail('不支持的特殊节点。');
    }
    const qualified = readName(type), attributes = entry[1];
    if (!Array.isArray(attributes) || attributes.length % 2 || attributes.length / 2 > limits.maxAttributes) fail('属性数组无效。');
    const namespace = new Map(inherited), pairs = [], seen = new Set();
    for (let i = 0; i < attributes.length; i += 2) {
      const name = readName(attributes[i]), value = read(attributes[i + 1]);
      if (seen.has(name)) fail('属性名称重复。'); seen.add(name); pairs.push([name, value]);
      if (name === 'xmlns') namespace.set('', value);
      else if (name.startsWith('xmlns:')) {
        const prefix = name.slice(6);
        if (prefix === 'xmlns' || (prefix === 'xml' && value !== XML_NS) || !prefix || !value) fail('命名空间声明无效。');
        namespace.set(prefix, value);
      }
    }
    const prefix = qualified.includes(':') ? qualified.split(':')[0] : '';
    if (prefix && !namespace.get(prefix)) fail('命名空间 {prefix} 未声明。', { prefix });
    const element = document.createElementNS(namespace.get(prefix) || null, qualified);
    const expandedNames = new Set();
    for (const [name, value] of pairs) {
      const prefix = name.includes(':') ? name.split(':')[0] : '';
      const uri = name === 'xmlns' || prefix === 'xmlns' ? XMLNS_NS : prefix ? namespace.get(prefix) : null;
      if (prefix && !uri) fail('属性命名空间 {prefix} 未声明。', { prefix });
      const expanded = `${uri || ''}\u0000${name.includes(':') ? name.slice(name.indexOf(':') + 1) : name}`;
      if (expandedNames.has(expanded)) fail('相同命名空间和本地名称的属性重复。');
      expandedNames.add(expanded);
      element.setAttributeNS(uri || null, name, value);
    }
    for (const child of entry.slice(2)) element.appendChild(decode(child, depth + 1, namespace));
    return element;
  }
  try {
    let roots = 0;
    for (const entry of data.d) {
      const child = decode(entry, 1, new Map([['xml', XML_NS]]));
      // DOM browsers do not expose prolog whitespace as document Text nodes.
      // Element text and every comment/CDATA/PI retain their original ordering.
      if (child.nodeType === 3) { if (child.nodeValue.trim()) fail('根元素之外不能有文本。'); continue; }
      if (child.nodeType === 1 && ++roots > 1) fail('文档只能包含一个根元素。');
      document.appendChild(child);
    }
  } catch (error) {
    if (error?.code === DOCUMENT_JSON_ERROR) throw error;
    if (error?.message) fail('节点不能构成有效文档：{detail}', { detail: error.message });
    fail('节点不能构成有效文档。');
  }
  if (!document.documentElement) fail('文档没有根元素。');
  return document;
}

export const nodeToCompactJson = encodeDocumentJson;

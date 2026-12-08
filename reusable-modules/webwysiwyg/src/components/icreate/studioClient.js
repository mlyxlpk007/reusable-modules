// Only the platform's authenticated endpoint is reachable through this helper.
// Tool arguments never supply URLs or authentication credentials.
export function parseStudioDelimited(text, separator = text.includes('\t') ? '\t' : ',') {
  const rows = [], row = []; let cell = '', quoted = false;
  text = text.replace(/^\ufeff/, '');
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') { if (quoted && text[index + 1] === '"') { cell += '"'; index++; } else quoted = !quoted; }
    else if (!quoted && char === separator) { row.push(cell); cell = ''; }
    else if (!quoted && (char === '\r' || char === '\n')) { if (char === '\r' && text[index + 1] === '\n') index++; row.push(cell); rows.push([...row]); row.length = 0; cell = ''; }
    else cell += char;
    if (rows.length > 5000 || row.length > 256 || cell.length > 262144) throw new Error('STUDIO_TABLE_LIMIT');
  }
  if (quoted) throw new Error('STUDIO_CSV_UNCLOSED_QUOTE');
  if (cell || row.length) { row.push(cell); rows.push([...row]); }
  if (rows.length > 5000 || rows.some(row => row.length > 256)) throw new Error('STUDIO_TABLE_LIMIT');
  return rows;
}

export function exportStudioTaskBlob(task, format) {
  if (format === 'rtf' && ['Text', 'WordArt'].includes(task?.kind)) return new Blob([task.kind === 'WordArt' ? task.value('WORDART/ART_TEXT') : task.rtf], { type: 'application/rtf' });
  if (format === 'csv' && task?.kind === 'Table') {
    const rows = Array.from(task.find('TableData')?.childNodes || []).filter(node => node.nodeName === 'Row');
    const csv = rows.map(row => Array.from(row.childNodes).filter(node => node.nodeName === 'Cell').map(cell => `"${cell.textContent.replaceAll('"', '""')}"`).join(',')).join('\r\n');
    return new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' });
  }
  throw new Error('STUDIO_KIND_MISMATCH');
}

export async function fetchStudioWeather(city, { signal, auth, assertActor, base = '/api/v1', request = globalThis.fetch } = {}) {
  signal?.throwIfAborted();
  assertActor?.();
  if (typeof city !== 'string' || !city.trim()) throw new Error('STUDIO_WEATHER_CITY_REQUIRED');
  const response = await request(`${base.replace(/\/$/, '')}/icreate/weather?city=${encodeURIComponent(city)}`, {
    headers: auth?.token ? { Authorization: `Bearer ${auth.token}` } : {}, signal
  });
  const payload = await response.json();
  signal?.throwIfAborted(); assertActor?.();
  if (!response.ok || payload.errorMessage) throw new Error('STUDIO_WEATHER_UNAVAILABLE');
  const result = payload.data || payload;
  if (!result.text || typeof result.text !== 'string') throw new Error('STUDIO_WEATHER_UNAVAILABLE');
  return { text: result.text, source: result.source || 'platform', queriedAt: result.queriedAt || new Date().toISOString() };
}

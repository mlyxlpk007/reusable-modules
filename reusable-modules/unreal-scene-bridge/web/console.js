'use strict';

// Adapted from SportsTwin.Host/wwwroot/director-v2.js. Exactly two persistent
// iframes consume the multiview and Program streams; REST polling never reloads them.
const config = window.sceneBridgeConfig;
const byId = id => document.getElementById(id);
const ui = {
  apiState: byId('api-state'), previewState: byId('preview-state'), programState: byId('program-state'),
  previewFrame: byId('preview-video'), programFrame: byId('program-video'), select: byId('preview-source'),
  tiles: byId('camera-tiles'), cut: byId('cut'), auto: byId('auto'), led: byId('program-led'),
  ledState: byId('led-state'), programName: byId('program-name'), message: byId('message'),
  duration: byId('duration'), apiBase: byId('api-base'), signallingUrl: byId('signalling-url')
};
let apiBase = config.apiBase;
let signallingUrl = config.signallingUrl || `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.hostname.includes(':') ? `[${location.hostname.replace(/^\[|\]$/g, '')}]` : location.hostname}:8889`;
let currentProgram = '', currentPreview = config.cameras[1]?.id || config.cameras[0]?.id || '';
let ledEnabled = false, connected = false, mutationBusy = false, refreshTimer = 0;
let refreshController = null, connectionGeneration = 0, refreshSequence = 0;
const cameraTiles = new Map();
const ptzCommands = {
  left: { panDeltaDegrees: -2 }, right: { panDeltaDegrees: 2 }, up: { tiltDeltaDegrees: 2 },
  down: { tiltDeltaDegrees: -2 }, in: { zoomDeltaMm: 3 }, out: { zoomDeltaMm: -3 }, reset: { reset: true }
};
const streamLabels = {
  connecting: '连接媒体服务中', 'video-created': '建立媒体通道中', ready: '媒体已就绪',
  playing: '实时视频', waiting: '等待视频帧', stalled: '视频暂时中断', error: '媒体连接失败', closed: '视频已关闭'
};

function nameOf(id) { return config.cameras.find(camera => camera.id === id)?.name || id || '—'; }
function message(text, error = false) {
  ui.message.textContent = text;
  ui.message.classList.toggle('error', error);
}
function makePlayerUrl(streamerId) {
  const url = new URL('./pixel-stream-player.html', location.href);
  url.search = new URLSearchParams({
    ss: signallingUrl, StreamerId: streamerId,
    AutoConnect: 'true', AutoPlayVideo: 'true', StartVideoMuted: 'true', WaitForStreamer: 'true', HideUI: 'true',
    MouseInput: 'false', KeyboardInput: 'false', TouchInput: 'false', GamepadInput: 'false'
  }).toString();
  return url.href;
}
function connectMedia() {
  ui.previewState.textContent = ui.programState.textContent = streamLabels.connecting;
  ui.previewFrame.src = makePlayerUrl(config.multiviewStreamId);
  ui.programFrame.src = makePlayerUrl(config.programStreamId);
}
function renderState() {
  ui.select.value = currentPreview;
  ui.programName.textContent = nameOf(currentProgram);
  ui.led.setAttribute('aria-pressed', String(ledEnabled));
  ui.led.textContent = ledEnabled ? '停止 LED 直播' : 'LED 输出';
  ui.ledState.textContent = ledEnabled ? '已请求 Program 直播（UE 应用状态需在场景确认）' : '使用后台当前节目';
  const canOperate = connected && !mutationBusy;
  ui.cut.disabled = ui.auto.disabled = !canOperate || !currentPreview;
  ui.select.disabled = !canOperate;
  ui.led.disabled = !canOperate;
  const supportsPtz = config.cameras.find(camera => camera.id === currentPreview)?.ptz;
  document.querySelectorAll('[data-ptz]').forEach(button => { button.disabled = !canOperate || !supportsPtz; });
  for (const [id, tile] of cameraTiles) {
    tile.disabled = !canOperate;
    tile.classList.toggle('preview', id === currentPreview);
    tile.classList.toggle('on-air', id === currentProgram);
    tile.setAttribute('aria-pressed', String(id === currentPreview));
    tile.lastElementChild.textContent = id === currentProgram ? 'PGM' : id === currentPreview ? 'PVW' : '';
  }
}
async function request(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    cache: 'no-store', signal: AbortSignal.timeout(6000), ...options
  });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* Report below. */ }
  if (!response.ok) throw new Error(body?.error || `HTTP ${response.status}`);
  if (body === null) throw new Error('控制 API 没有返回 JSON');
  return body;
}
async function refresh() {
  const sequence = ++refreshSequence;
  clearTimeout(refreshTimer);
  refreshController?.abort();
  const controller = new AbortController();
  refreshController = controller;
  const timeout = setTimeout(() => controller.abort(), 6000);
  const generation = connectionGeneration;
  try {
    const [director, led] = await Promise.all([
      request('/api/v1/media/director', { signal: controller.signal }),
      request('/api/v1/media/director/program-led', { signal: controller.signal })
    ]);
    if (generation !== connectionGeneration || sequence !== refreshSequence) return;
    if (!mutationBusy) {
      currentProgram = director.currentProgram || '';
      currentPreview = director.currentPreview || '';
      ledEnabled = led.enabled === true;
    }
    connected = true;
    ui.apiState.textContent = '控制服务已连接';
  } catch (error) {
    if (generation !== connectionGeneration || sequence !== refreshSequence) return;
    connected = false;
    ui.apiState.textContent = `控制服务未连接：${error.name === 'AbortError' ? '请求超时' : error.message}`;
  } finally {
    clearTimeout(timeout);
    if (generation === connectionGeneration && sequence === refreshSequence) {
      renderState();
      refreshTimer = setTimeout(refresh, Math.max(500, config.pollIntervalMs || 1000));
    }
  }
}
async function mutate(path, body, note, method = 'POST') {
  if (!connected || mutationBusy) return;
  mutationBusy = true; renderState();
  try {
    await request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    message(note);
  } catch (error) { message(error.message, true); }
  finally { mutationBusy = false; await refresh(); }
}
function selectPreview(id) {
  return mutate('/api/v1/media/director/preview', { sourceId: id }, `已请求预监 ${nameOf(id)}`);
}

for (const camera of config.cameras) {
  const option = document.createElement('option'); option.value = camera.id; option.textContent = camera.name;
  ui.select.append(option);
  const tile = document.createElement('button'); tile.type = 'button'; tile.className = 'camera-tile';
  tile.setAttribute('aria-label', `预监 ${camera.name}`);
  const label = document.createElement('span'); label.textContent = camera.name;
  tile.append(label, document.createElement('span'));
  tile.addEventListener('click', () => selectPreview(camera.id));
  cameraTiles.set(camera.id, tile); ui.tiles.append(tile);
}
ui.select.addEventListener('change', () => selectPreview(ui.select.value));
ui.cut.addEventListener('click', () => mutate('/api/v1/media/director/cut', { sourceId: currentPreview }, '已请求 CUT'));
ui.auto.addEventListener('click', () => {
  const durationMs = Number(ui.duration.value);
  if (!Number.isInteger(durationMs) || durationMs < 0 || durationMs > 2000) {
    message('AUTO 时长应为 0–2000 的整数毫秒', true); return;
  }
  mutate('/api/v1/media/director/auto', { sourceId: currentPreview, durationMs }, '已请求 AUTO');
});
ui.led.addEventListener('click', () => mutate('/api/v1/media/director/program-led', { enabled: !ledEnabled },
  ledEnabled ? '已请求恢复后台当前节目' : '已请求将 Program 输出到 LED；请在 UE 场景确认', 'PUT'));
document.querySelectorAll('[data-ptz]').forEach(button => {
  button.addEventListener('click', () => mutate(`/api/v1/cameras/${encodeURIComponent(currentPreview)}/ptz`,
    ptzCommands[button.dataset.ptz], '已发送云台命令'));
});
byId('fullscreen').addEventListener('click', async () => {
  try { await ui.programFrame.requestFullscreen(); }
  catch (error) { message(`无法全屏：${error.message}`, true); }
});
window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.data?.source !== 'scene-bridge-pixel-streaming') return;
  const frame = event.source === ui.previewFrame.contentWindow ? ui.previewFrame
    : event.source === ui.programFrame.contentWindow ? ui.programFrame : null;
  if (!frame) return;
  const expected = frame === ui.previewFrame ? config.multiviewStreamId : config.programStreamId;
  if (event.data.streamerId !== expected) return;
  const output = frame === ui.previewFrame ? ui.previewState : ui.programState;
  output.textContent = streamLabels[event.data.state] || '媒体状态未知';
  output.title = event.data.detail || '';
  if (frame === ui.previewFrame) ui.previewFrame.parentElement.classList.toggle('playing', event.data.state === 'playing');
});
ui.apiBase.value = apiBase;
ui.signallingUrl.value = signallingUrl;
byId('connection-form').addEventListener('submit', event => {
  event.preventDefault();
  try {
    const nextBase = ui.apiBase.value.trim().replace(/\/$/, '');
    if (nextBase && !['http:', 'https:'].includes(new URL(nextBase).protocol)) throw new Error('API 地址应使用 HTTP 或 HTTPS');
    const nextSignal = new URL(ui.signallingUrl.value.trim());
    if (!['ws:', 'wss:'].includes(nextSignal.protocol)) throw new Error('信令地址应使用 WS 或 WSS');
    apiBase = nextBase; signallingUrl = nextSignal.href;
    connectionGeneration++; refreshController?.abort();
    connected = false; renderState(); connectMedia(); refresh();
    message('已应用连接设置');
  } catch (error) { message(`连接设置无效：${error.message}`, true); }
});
window.addEventListener('pagehide', () => { connectionGeneration++; clearTimeout(refreshTimer); refreshController?.abort(); });
renderState(); connectMedia(); refresh();

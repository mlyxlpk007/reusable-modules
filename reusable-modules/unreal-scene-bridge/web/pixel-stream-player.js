'use strict';

// Extracted from SportsTwin.Host/wwwroot/pixel-stream-player.js. This wrapper
// observes Epic's player; it does not implement SDP, ICE or input forwarding.
const bridgeSource = 'scene-bridge-pixel-streaming';
const streamerId = new URLSearchParams(location.search).get('StreamerId') || '';
let boundVideo = null, lastState = '', bindingTimer = 0;

function publish(state, detail = '') {
  if (state === lastState && !detail) return;
  lastState = state;
  parent.postMessage({ source: bridgeSource, streamerId, state, detail }, location.origin);
}
function bindVideo() {
  const video = document.querySelector('video');
  if (!video || video === boundVideo) return;
  boundVideo = video;
  video.muted = true;
  video.playsInline = true;
  video.addEventListener('loadeddata', () => publish('ready'));
  video.addEventListener('playing', () => publish('playing'));
  video.addEventListener('waiting', () => publish('waiting'));
  video.addEventListener('stalled', () => publish('stalled'));
  video.addEventListener('emptied', () => publish('connecting'));
  video.addEventListener('error', () => publish('error', video.error?.message || 'video error'));
  if (!video.paused && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) publish('playing');
  else publish('video-created');
}
const observer = new MutationObserver(bindVideo);
observer.observe(document.documentElement, { childList: true, subtree: true });
window.addEventListener('load', () => {
  publish('connecting'); bindVideo();
  const deadline = Date.now() + 15000;
  bindingTimer = setInterval(() => {
    bindVideo();
    if (lastState === 'playing' || Date.now() >= deadline) {
      clearInterval(bindingTimer);
      if (!window.pixelStreaming) {
        const error = document.createElement('p'); error.id = 'dependency-error';
        error.textContent = '未加载 Epic Pixel Streaming 前端。请先运行 web/prepare-frontend.ps1。';
        document.body.append(error);
        publish('error', 'Official frontend missing; run prepare-frontend.ps1');
      }
    }
  }, 250);
});
window.addEventListener('pagehide', () => { clearInterval(bindingTimer); observer.disconnect(); publish('closed'); });

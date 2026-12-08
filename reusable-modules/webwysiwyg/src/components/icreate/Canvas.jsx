import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { constrain } from './model';
import { renderFrame, stopMedia } from './renderer';
import { tr } from './i18n';
import { canvasStage, logicalPoint, anchorScroll, panScroll, visibleLogicalBounds, stepZoom } from './canvasGeometry';

const cursors = ['nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize'];
const contains = (b, p) => p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height;
const handles = b => [
  [b.x, b.y], [b.x + b.width / 2, b.y], [b.x + b.width, b.y], [b.x + b.width, b.y + b.height / 2],
  [b.x + b.width, b.y + b.height], [b.x + b.width / 2, b.y + b.height], [b.x, b.y + b.height], [b.x, b.y + b.height / 2]
];

const typing = target => target?.isContentEditable || target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]');

export default function ICreateCanvas({ session, assets, onEdit, onContext, onEscape, preview = false, zoom, onZoom, onScaleChange, onStatus, onFiles, onMediaPaths, grid = false, led = false }) {
  const revision = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const viewportRef = useRef(null), canvasRef = useRef(null), logicalRef = useRef(null), dragRef = useRef(null);
  const layoutRef = useRef(null), pendingAnchorRef = useRef(null), spaceRef = useRef(false);
  const callbacks = useRef({}); callbacks.current = { onEdit, onContext, onEscape, onStatus, onFiles, onMediaPaths, onZoom, onScaleChange };
  const [view, setView] = useState({ width: 800, height: 450, left: 0, top: 0 });
  const [gestureRevision, setGestureRevision] = useState(0);
  const [spacePressed, setSpacePressed] = useState(false);
  const lastWarning = useRef('');
  const screen = session.screen;
  const chosenZoom = zoom === undefined ? screen.zoom : zoom;
  const stage = useMemo(() => canvasStage(screen, view, chosenZoom), [screen.width, screen.height, view.width, view.height, chosenZoom]);
  const factor = stage.factor;
  const factorRef = useRef(factor); factorRef.current = factor;

  useEffect(() => { callbacks.current.onScaleChange?.(factor); }, [factor]);

  useEffect(() => {
    const node = viewportRef.current;
    const update = () => setView(v => ({ ...v, width: Math.max(1, node.clientWidth), height: Math.max(1, node.clientHeight), left: node.scrollLeft, top: node.scrollTop }));
    update();
    const observer = new ResizeObserver(update); observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const node = viewportRef.current, previous = layoutRef.current, center = { x: stage.viewportWidth / 2, y: stage.viewportHeight / 2 };
    let anchor = pendingAnchorRef.current;
    if (!previous || previous.screenId !== screen.id) anchor = { logical: { x: screen.width / 2, y: screen.height / 2 }, position: center };
    else if (!anchor && (previous.stage.factor !== stage.factor || previous.stage.viewportWidth !== stage.viewportWidth || previous.stage.viewportHeight !== stage.viewportHeight)) {
      anchor = { logical: logicalPoint({ x: previous.stage.viewportWidth / 2, y: previous.stage.viewportHeight / 2 }, previous.stage, previous.scroll), position: center };
    }
    if (anchor) {
      const scroll = anchorScroll(stage, anchor.logical, anchor.position);
      node.scrollLeft = scroll.left; node.scrollTop = scroll.top;
    }
    pendingAnchorRef.current = null;
    layoutRef.current = { stage, screenId: screen.id, scroll: { left: node.scrollLeft, top: node.scrollTop } };
    setView(value => value.left === node.scrollLeft && value.top === node.scrollTop ? value : { ...value, left: node.scrollLeft, top: node.scrollTop });
  }, [stage, screen.id]);

  useEffect(() => {
    const node = viewportRef.current;
    const wheel = event => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      if (event.deltaY === 0 || dragRef.current) return;
      const bounds = node.getBoundingClientRect(), position = { x: event.clientX - bounds.left - node.clientLeft, y: event.clientY - bounds.top - node.clientTop };
      changeZoom(event.deltaY < 0 ? 1 : -1, position);
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [chosenZoom, factor, screen]);

  useEffect(() => {
    const blur = () => { spaceRef.current = false; setSpacePressed(false); finish(null, true); };
    window.addEventListener('blur', blur);
    return () => window.removeEventListener('blur', blur);
  }, [session]);

  useEffect(() => {
    let cancelled = false, timer;
    const started = performance.now();
    const theme = window.getComputedStyle(viewportRef.current);
    const token = (name, fallback) => theme.getPropertyValue(name).trim() || fallback;
    const colors = { primary: token('--ic-primary', '#00d4ff'), muted: token('--ic-muted', '#92adc9'), ink: token('--ic-ink', '#e8f0f8'), border: token('--ic-border', '#2a3441'), ground: token('--ic-ground', '#0a0e1a'), stage: token('--ic-field', '#0a0e1a'), warning: token('--ic-warning', '#ffb020') };
    function paint() {
      if (cancelled || !canvasRef.current) return;
      try {
        if (!logicalRef.current) logicalRef.current = document.createElement('canvas');
        const drag = dragRef.current;
        const result = renderFrame(logicalRef.current, session.frame, screen, {
          assets, time: preview ? (performance.now() - started) / 1000 : 0, preview,
          boundsOverrides: drag?.overrides
        });
        const warning = result.warnings.join('  ');
        if (warning && warning !== lastWarning.current) callbacks.current.onStatus?.(warning);
        lastWarning.current = warning;
        const target = canvasRef.current;
        const visibleWidth = view.width, visibleHeight = view.height;
        const visible = visibleLogicalBounds(stage, screen, view);
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (target.width !== Math.round(visibleWidth * dpr) || target.height !== Math.round(visibleHeight * dpr)) {
          target.width = Math.round(visibleWidth * dpr); target.height = Math.round(visibleHeight * dpr);
        }
        target.style.width = visibleWidth + 'px'; target.style.height = visibleHeight + 'px';
        const ctx = target.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = colors.stage; ctx.fillRect(0, 0, visibleWidth, visibleHeight); ctx.imageSmoothingEnabled = false;
        ctx.save(); ctx.translate(stage.insetX - view.left, stage.insetY - view.top);
        ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, stage.screenWidth, stage.screenHeight);
        const logical = logicalRef.current;
        if (factor > 1 && led) {
          const { left, top, right, bottom } = visible;
          if (right > left && bottom > top) {
            const data = logical.getContext('2d').getImageData(left, top, right - left, bottom - top).data;
            for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
              const i = ((y - top) * (right - left) + x - left) * 4;
              if (!data[i] && !data[i + 1] && !data[i + 2]) continue;
              ctx.fillStyle = `rgb(${data[i]},${data[i + 1]},${data[i + 2]})`;
              ctx.beginPath(); ctx.ellipse(x * factor + (factor - 1) / 2, y * factor + (factor - 1) / 2, (factor - 1) / 2, (factor - 1) / 2, 0, 0, Math.PI * 2); ctx.fill();
            }
          }
        } else ctx.drawImage(logical, 0, 0, screen.width * factor, screen.height * factor);
        if (factor > 1 && grid) {
          ctx.strokeStyle = colors.border; ctx.lineWidth = 1; ctx.beginPath();
          for (let x = visible.left; x <= visible.right; x++) { ctx.moveTo(x * factor + .5, visible.top * factor); ctx.lineTo(x * factor + .5, visible.bottom * factor); }
          for (let y = visible.top; y <= visible.bottom; y++) { ctx.moveTo(visible.left * factor, y * factor + .5); ctx.lineTo(visible.right * factor, y * factor + .5); }
          ctx.stroke();
        }
        ctx.strokeStyle = colors.border; ctx.lineWidth = 1; ctx.strokeRect(-.5, -.5, stage.screenWidth + 1, stage.screenHeight + 1);
        if (!preview) {
          for (const task of session.frame?.tasks || []) {
            const bounds = drag?.overrides?.get(task.id) || task.bounds;
            const selected = session.selection.some(t => t.id === task.id);
            const b = { x: bounds.x * factor, y: bounds.y * factor, width: bounds.width * factor, height: bounds.height * factor };
            ctx.strokeStyle = selected ? colors.primary : colors.muted; ctx.lineWidth = 1; ctx.setLineDash([2, 2]); ctx.strokeRect(b.x + .5, b.y + .5, b.width, b.height); ctx.setLineDash([]);
            if (selected && !task.locked) for (const [x, y] of handles(b)) { ctx.fillStyle = colors.ink; ctx.fillRect(x - 3, y - 3, 6, 6); ctx.strokeStyle = colors.ground; ctx.strokeRect(x - 3.5, y - 3.5, 7, 7); }
          }
          if (drag?.box) {
            const b = drag.box;
            ctx.save(); ctx.globalAlpha = .12; ctx.fillStyle = colors.primary; ctx.fillRect(b.x * factor, b.y * factor, b.width * factor, b.height * factor); ctx.restore();
            ctx.strokeStyle = colors.primary; ctx.setLineDash([4, 3]); ctx.strokeRect(b.x * factor + .5, b.y * factor + .5, b.width * factor, b.height * factor); ctx.setLineDash([]);
          }
          if (drag?.guides) {
            ctx.strokeStyle = colors.warning; ctx.setLineDash([3, 3]);
            for (const guide of drag.guides) { ctx.beginPath(); if (guide.axis === 'x') { ctx.moveTo(guide.value * factor + .5, 0); ctx.lineTo(guide.value * factor + .5, screen.height * factor); } else { ctx.moveTo(0, guide.value * factor + .5); ctx.lineTo(screen.width * factor, guide.value * factor + .5); } ctx.stroke(); }
            ctx.setLineDash([]);
          }
        }
        ctx.restore();
      } catch (error) { callbacks.current.onStatus?.(error.message); }
    }
    paint(); timer = window.setInterval(paint, preview ? 40 : 200);
    return () => { cancelled = true; clearInterval(timer); if (preview) stopMedia(); };
  }, [revision, gestureRevision, view, factor, stage, screen, session, assets, preview, grid, led]);

  function point(event, rounded = true) {
    const node = viewportRef.current, rect = node.getBoundingClientRect();
    const position = { x: event.clientX - rect.left - node.clientLeft, y: event.clientY - rect.top - node.clientTop };
    const value = logicalPoint(position, stage, { left: node.scrollLeft, top: node.scrollTop });
    return rounded ? { x: Math.floor(value.x), y: Math.floor(value.y) } : value;
  }
  function hit(p) { return [...(session.frame?.tasks || [])].reverse().find(task => contains(task.bounds, p)); }
  function handleAt(event) {
    const task = session.task;
    if (!task || task.locked) return -1;
    const position = point(event, false);
    return handles(task.bounds).findIndex(([hx, hy]) => Math.abs(hx - position.x) * factor <= 5 && Math.abs(hy - position.y) * factor <= 5);
  }
  function capture(event) { viewportRef.current.setPointerCapture(event.pointerId); }
  function release(pointerId) { if (pointerId !== undefined && viewportRef.current.hasPointerCapture(pointerId)) viewportRef.current.releasePointerCapture(pointerId); }
  function down(event) {
    if (typing(event.target) || dragRef.current) return;
    const node = viewportRef.current, rect = node.getBoundingClientRect();
    if (event.clientX - rect.left - node.clientLeft >= node.clientWidth || event.clientY - rect.top - node.clientTop >= node.clientHeight) return;
    if (event.button === 1 || event.button === 0 && spaceRef.current) {
      viewportRef.current.focus({ preventScroll: true });
      dragRef.current = { mode: 'pan', pointerId: event.pointerId, startClient: { x: event.clientX, y: event.clientY }, scroll: { left: viewportRef.current.scrollLeft, top: viewportRef.current.scrollTop } };
      viewportRef.current.style.cursor = 'grabbing'; capture(event); event.preventDefault(); return;
    }
    if (preview || event.button !== 0) return;
    viewportRef.current.focus({ preventScroll: true });
    const p = point(event), task = hit(p), handle = handleAt(event);
    const additive = event.ctrlKey || event.metaKey || event.shiftKey;
    if (handle < 0 && (additive || !task || !session.selection.includes(task))) session.selectTask(task || null, additive);
    if (task || handle >= 0) {
      const originals = session.selection.filter(t => !t.locked).map(t => ({ task: t, bounds: { ...t.bounds } }));
      if (!originals.length) return;
      dragRef.current = { pointerId: event.pointerId, start: p, originals, handle, overrides: new Map(), guides: [] };
    } else dragRef.current = { pointerId: event.pointerId, start: p, box: { ...p, width: 0, height: 0 }, additive, initial: additive ? [...session.selection] : [] };
    capture(event); event.preventDefault();
  }
  function move(event) {
    const p = point(event), drag = dragRef.current;
    if (drag && drag.pointerId !== event.pointerId) return;
    if (drag?.mode === 'pan') {
      const scroll = panScroll(stage, drag.scroll, drag.startClient, { x: event.clientX, y: event.clientY });
      viewportRef.current.scrollLeft = scroll.left; viewportRef.current.scrollTop = scroll.top;
      viewportRef.current.style.cursor = 'grabbing'; event.preventDefault(); return;
    }
    if (!preview) callbacks.current.onStatus?.(`X: ${p.x}   Y: ${p.y}   ${factor * 100}%`);
    if (!drag) {
      const handle = handleAt(event);
      viewportRef.current.style.cursor = spaceRef.current ? 'grab' : preview ? 'default' : handle >= 0 ? cursors[handle] : hit(p) && !hit(p).locked ? 'move' : 'default'; return;
    }
    if (drag.box) {
      drag.box = { x: Math.min(drag.start.x, p.x), y: Math.min(drag.start.y, p.y), width: Math.abs(p.x - drag.start.x), height: Math.abs(p.y - drag.start.y) };
    } else {
      const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
      drag.guides = [];
      for (const { task, bounds: b } of drag.originals) {
        let left = b.x, top = b.y, right = b.x + b.width, bottom = b.y + b.height;
        if (drag.handle < 0) { left += dx; right += dx; top += dy; bottom += dy; }
        else {
          if ([0, 6, 7].includes(drag.handle)) left = Math.min(right - 1, left + dx);
          if ([0, 1, 2].includes(drag.handle)) top = Math.min(bottom - 1, top + dy);
          if ([2, 3, 4].includes(drag.handle)) right = Math.max(left + 1, right + dx);
          if ([4, 5, 6].includes(drag.handle)) bottom = Math.max(top + 1, bottom + dy);
        }
        const next = constrain({ x: left, y: top, width: right - left, height: bottom - top }, screen.bounds || { width: screen.width, height: screen.height });
        drag.overrides.set(task.id, next);
        for (const other of session.frame?.tasks || []) {
          if (drag.originals.some(item => item.task.id === other.id)) continue;
          for (const [axis, positions, targetPositions] of [
            ['x', [next.x, next.x + next.width / 2, next.x + next.width], [other.bounds.x, other.bounds.x + other.bounds.width / 2, other.bounds.x + other.bounds.width]],
            ['y', [next.y, next.y + next.height / 2, next.y + next.height], [other.bounds.y, other.bounds.y + other.bounds.height / 2, other.bounds.y + other.bounds.height]]
          ]) for (const value of positions) if (targetPositions.includes(value)) drag.guides.push({ axis, value });
        }
      }
    }
    setGestureRevision(v => v + 1); event.preventDefault();
  }
  function finish(event, cancel = false) {
    const drag = dragRef.current;
    if (!drag || event && drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (!cancel && drag.mode !== 'pan') {
      if (drag.box) {
        const matches = (session.frame?.tasks || []).filter(t => t.bounds.x >= drag.box.x && t.bounds.y >= drag.box.y && t.bounds.x + t.bounds.width <= drag.box.x + drag.box.width && t.bounds.y + t.bounds.height <= drag.box.y + drag.box.height);
        session.clearSelection();
        [...new Set([...(drag.initial || []), ...matches])].forEach(t => session.selectTask(t, true));
      } else if (drag.overrides.size) session.transact(drag.handle < 0 ? '移动窗口' : '调整窗口尺寸', () => {
        for (const { task } of drag.originals) if (drag.overrides.has(task.id)) task.bounds = drag.overrides.get(task.id);
      });
    }
    release(event?.pointerId ?? drag.pointerId); viewportRef.current.style.cursor = spaceRef.current ? 'grab' : 'default'; setGestureRevision(v => v + 1);
  }
  function setZoom(value, position) {
    if (value === chosenZoom) return;
    const node = viewportRef.current;
    position ||= { x: stage.viewportWidth / 2, y: stage.viewportHeight / 2 };
    pendingAnchorRef.current = { logical: logicalPoint(position, stage, { left: node.scrollLeft, top: node.scrollTop }), position };
    if (callbacks.current.onZoom) callbacks.current.onZoom(value);
    else { screen.zoom = value; session.notify(); }
  }
  function changeZoom(direction, position) {
    setZoom(stepZoom(factorRef.current, direction), position);
  }
  function keydown(event) {
    if (typing(event.target)) return;
    const control = event.ctrlKey || event.metaKey, key = event.key.toLowerCase();
    if (event.code === 'Space' && !control && !event.altKey) {
      spaceRef.current = true; setSpacePressed(true); event.preventDefault(); event.stopPropagation(); return;
    }
    if (event.altKey || preview) return;
    let handled = true;
    if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) {
      const distance = event.shiftKey ? 10 : 1;
      const delta = { arrowleft: [-distance, 0], arrowright: [distance, 0], arrowup: [0, -distance], arrowdown: [0, distance] }[key];
      session.transact('移动窗口', () => { for (const task of session.selection.filter(t => !t.locked)) task.bounds = constrain({ ...task.bounds, x: task.bounds.x + delta[0], y: task.bounds.y + delta[1] }, screen.bounds || screen); });
    } else if (key === 'delete' || key === 'backspace') session.deleteSelected();
    else if (control && key === 'a') session.selectAll();
    else if (control && key === 'c') session.copy();
    else if (control && key === 'x') { session.copy(); session.deleteSelected(); }
    else if (control && key === 'v') session.paste();
    else if (control && (key === 'y' || key === 'z' && event.shiftKey)) session.redo();
    else if (control && key === 'z') session.undo();
    else if (control && key === 'enter') callbacks.current.onEdit?.(session.task);
    else if (key === 'pageup' || key === 'pagedown') session.layer(key === 'pageup' ? 1 : -1, control);
    else if (key === 'escape') {
      if (dragRef.current) finish(null, true);
      else if (!callbacks.current.onEscape?.()) session.clearSelection();
    } else if (!control && !dragRef.current && (key === '+' || key === '=')) changeZoom(1);
    else if (!control && !dragRef.current && key === '-') changeZoom(-1);
    else if (!control && !dragRef.current && key === 'f') setZoom(0);
    else if (!control && !dragRef.current && key === '1') setZoom(1);
    else handled = false;
    if (handled) { event.preventDefault(); event.stopPropagation(); }
  }
  function drop(event) {
    event.preventDefault();
    if (preview) return;
    const paths = event.dataTransfer.getData('application/x-icreate-media');
    if (paths) {
      try { const list = JSON.parse(paths), target = hit(point(event)); if (target?.kind === 'File') session.selectTask(target); callbacks.current.onMediaPaths?.(Array.isArray(list) ? list : [list]); }
      catch { callbacks.current.onStatus?.(tr('拖入的素材路径无效，请从素材库重新拖入。')); }
      return;
    }
    const files = Array.from(event.dataTransfer.files || []);
    if (files.length) { const target = hit(point(event)); if (target?.kind === 'File') session.selectTask(target); callbacks.current.onFiles?.(files); return; }
    const text = event.dataTransfer.getData('text/plain'), target = hit(point(event));
    if (text && target?.kind === 'Text') session.transact('拖入文字', () => { target.rtf = text; });
  }
  return <div ref={viewportRef} className="ic-canvas-viewport" tabIndex={0} role="region" aria-label={tr('LED 节目绘制画布')} onScroll={event => {
    const scroll = { left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop };
    if (layoutRef.current) layoutRef.current.scroll = scroll;
    setView(value => value.left === scroll.left && value.top === scroll.top ? value : { ...value, ...scroll });
  }}
    onPointerDown={down} onPointerMove={move} onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)} onKeyDown={keydown}
    onKeyUp={event => { if (event.code === 'Space' && spaceRef.current) { spaceRef.current = false; setSpacePressed(false); event.preventDefault(); } }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) { spaceRef.current = false; setSpacePressed(false); finish(null, true); } }}
    onContextMenu={event => { event.preventDefault(); const task = hit(point(event)); if (task && !session.selection.includes(task)) session.selectTask(task); callbacks.current.onContext?.(event); }}
    onDoubleClick={event => { if (!preview && !spaceRef.current && event.button === 0) { const task = hit(point(event)); if (task) { session.selectTask(task); callbacks.current.onEdit?.(task); } } }}
    onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }} onDrop={drop}
    style={{ minWidth: 0, minHeight: 0, width: '100%', height: '100%', overflow: 'auto', position: 'relative', padding: 0, background: 'var(--ic-field)', touchAction: 'none', overscrollBehavior: 'contain', outlineOffset: -2, cursor: spacePressed ? 'grab' : undefined }}>
    <div className="ic-canvas-stage" style={{ width: stage.width, height: stage.height, minWidth: 1, minHeight: 1, position: 'relative' }}>
      <canvas ref={canvasRef} aria-label={tr('{width} × {height} 逻辑像素，缩放 {zoom}%', { width: screen.width, height: screen.height, zoom: factor * 100 })} style={{ position: 'absolute', left: view.left, top: view.top, imageRendering: 'pixelated', pointerEvents: 'none' }} />
    </div>
  </div>;
}

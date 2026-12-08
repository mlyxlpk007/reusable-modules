import * as THREE from 'three';
import { createEarthScene } from './scene.js';

/**
 * Mount the decorative scene in a positioned element. Returns its cleanup function.
 */
export function mountEarth3D(container, options = {}) {
  const view = container.ownerDocument.defaultView;
  const {
    animate = !view.matchMedia('(prefers-reduced-motion: reduce)').matches,
    interactive = true,
    ignorePointerWithin,
  } = options;

  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 1000);
  camera.position.set(0, 0, 5.5);
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
  const { scene, earthGroup, setTime } = createEarthScene(camera);
  const canvas = renderer.domElement;
  canvas.style.cssText = 'position:absolute;inset:0;display:block;width:100%;height:100%;pointer-events:none';
  canvas.setAttribute('aria-hidden', 'true');
  container.appendChild(canvas);

  let drag = null;
  let speedX = 0;
  let speedY = 0;
  const listeners = new AbortController();
  const signal = listeners.signal;

  function acceptsPointer(event, bounds) {
    return event.pointerType !== 'touch' &&
      event.clientX >= bounds.left && event.clientX < bounds.right &&
      event.clientY >= bounds.top && event.clientY < bounds.bottom &&
      !(ignorePointerWithin && event.target.closest?.(ignorePointerWithin));
  }

  function endDrag(event) {
    if (event.type === 'blur' || drag?.id === event.pointerId) drag = null;
  }

  if (animate && interactive) {
    view.addEventListener('pointerdown', event => {
      const bounds = container.getBoundingClientRect();
      if (event.button !== 0 || !acceptsPointer(event, bounds)) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
      speedX = 0;
      speedY = 0;
    }, { signal });

    view.addEventListener('pointermove', event => {
      const bounds = container.getBoundingClientRect();
      const accepts = acceptsPointer(event, bounds);
      if (drag) {
        if (event.pointerId !== drag.id) return;
        if (accepts) {
          speedY += (event.clientX - drag.x) * 0.008;
          speedX -= (event.clientY - drag.y) * 0.008;
        }
        drag.x = event.clientX;
        drag.y = event.clientY;
      } else if (accepts) {
        const x = (event.clientX - bounds.left) / bounds.width - 0.5;
        const y = (event.clientY - bounds.top) / bounds.height - 0.5;
        speedY += (x * 0.2 - speedY) * 0.1;
        speedX += (-y * 0.2 - speedX) * 0.1;
      }
    }, { passive: true, signal });

    view.addEventListener('pointerup', endDrag, { signal });
    view.addEventListener('pointercancel', endDrag, { signal });
    view.addEventListener('blur', endDrag, { signal });
  }

  function resize() {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const pixelRatio = Math.min(view.devicePixelRatio || 1, 2);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (renderer.getPixelRatio() !== pixelRatio) renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    if (!animate) renderer.render(scene, camera);
  }

  const observer = new view.ResizeObserver(resize);
  observer.observe(container);
  view.addEventListener('resize', resize, { passive: true, signal });
  resize();

  let request;
  let startedAt;
  let lastFrame;
  function frame(timestamp) {
    startedAt ??= timestamp;
    const steps = lastFrame === undefined ? 1 : Math.min((timestamp - lastFrame) * 0.06, 4);
    lastFrame = timestamp;
    const decay = 0.92 ** steps;
    const displacement = 0.92 * (1 - decay) / (1 - 0.92);
    earthGroup.rotation.y += 0.003 * steps + speedY * displacement;
    const tiltLimit = Math.PI / 2.5;
    earthGroup.rotation.x = THREE.MathUtils.clamp(earthGroup.rotation.x + speedX * displacement, -tiltLimit, tiltLimit);
    speedX *= decay;
    speedY *= decay;
    setTime((timestamp - startedAt) / 1000);
    renderer.render(scene, camera);
    request = view.requestAnimationFrame(frame);
  }
  if (animate) request = view.requestAnimationFrame(frame);

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    view.cancelAnimationFrame(request);
    listeners.abort();
    observer.disconnect();
    scene.traverse(object => {
      object.geometry?.dispose();
      object.material?.dispose();
    });
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };
}

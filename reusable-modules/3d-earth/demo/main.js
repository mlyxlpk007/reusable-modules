import { mountEarth3D } from '../src/index.js';

try {
  const unmount = mountEarth3D(document.querySelector('#earth'));
  if (import.meta.hot) import.meta.hot.dispose(unmount);
} catch (error) {
  console.error(error);
  document.querySelector('#message').textContent = '3D Earth requires WebGL 2.';
}

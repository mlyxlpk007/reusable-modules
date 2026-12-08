import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import tailwindcss from 'tailwindcss';

const path = relative => fileURLToPath(new URL(relative, import.meta.url));
const demoHost = path('./demo/host.jsx');

export default defineConfig({
  base: './',
  esbuild: { jsx: 'automatic' },
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
  resolve: {
    alias: [
      { find: /^@\/(i18n\/I18nContext|components\/AIChat|lib\/studioHandoff|components\/icreate\/(authSession|serverProjects))$/, replacement: demoHost },
      { find: '@', replacement: path('./src') },
    ],
  },
  css: { postcss: { plugins: [tailwindcss(path('./tailwind.config.cjs'))] } },
});

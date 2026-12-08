import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { LedProject } from '../src/components/icreate/model.js';
import { exportFramePng, releaseRendererMedia, renderFrame } from '../src/components/icreate/renderer.js';
import { importProjectPackage, releaseAssets, resolveMediaAsset } from '../src/components/icreate/storage.js';

globalThis.DOMParser = DOMParser;
globalThis.XMLSerializer = XMLSerializer;
globalThis.document = {
  createElement(tag) {
    assert.equal(tag, 'canvas');
    const canvas = createCanvas(1, 1);
    canvas.toBlob = callback => callback(new Blob([canvas.toBuffer('image/png')], { type: 'image/png' }));
    return canvas;
  },
};

test('the published reference project opens and exports at its original LED pixel size', async () => {
  const data = await readFile(new URL('../examples/reference.xstudio', import.meta.url));
  const { project, assets, name } = await importProjectPackage(new Blob([data]));
  try {
    assert.equal(name, 'Pixel Lab Reference');
    const [screen] = project.screens;
    assert.deepEqual([screen.width, screen.height], [192, 64]);
    assert.deepEqual(screen.frames.map(frame => frame.name), ['01 · Opening', '02 · Intermission']);
    const [opening] = screen.frames;
    assert.deepEqual(opening.tasks.map(task => task.name), ['Signal motif', 'Headline', 'Caption', 'Footer']);
    assert.deepEqual(opening.tasks[1].bounds, { x: 10, y: 8, width: 102, height: 22 });
    assert.deepEqual(LedProject.fromJson(project.toJson()).toJson(), project.toJson());

    const motifPath = 'demo/signal-motif.png';
    const asset = resolveMediaAsset(motifPath, assets);
    assert.ok(asset);
    const texture = await loadImage(Buffer.from(await asset.blob.arrayBuffer()));
    const options = { assets, textureOverrides: new Map([[motifPath, texture]]) };
    const canvas = createCanvas(1, 1);
    const result = renderFrame(canvas, opening, screen, options);
    assert.deepEqual(result.warnings, []);
    assert.deepEqual([canvas.width, canvas.height], [192, 64]);
    const ctx = canvas.getContext('2d');
    assert.deepEqual([...ctx.getImageData(0, 0, 1, 1).data], [11, 24, 41, 255]);

    const png = await exportFramePng(opening, screen, options);
    const image = await loadImage(Buffer.from(await png.arrayBuffer()));
    assert.equal(png.type, 'image/png');
    assert.deepEqual([image.width, image.height], [192, 64]);
  } finally {
    releaseRendererMedia();
    releaseAssets(assets);
  }
});

import { writeFile } from 'node:fs/promises';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { createCanvas } from '@napi-rs/canvas';
import { drawSignalMotif, makeReferenceProject } from './reference-project.mjs';
import { exportProjectPackage, releaseAssets } from '../src/components/icreate/storage.js';

globalThis.DOMParser = DOMParser;
globalThis.XMLSerializer = XMLSerializer;
const canvas = createCanvas(72, 64);
drawSignalMotif(canvas);
const { project, assets, name } = makeReferenceProject(new Blob([canvas.toBuffer('image/png')], { type: 'image/png' }));
try {
  const packageBlob = await exportProjectPackage(project, assets, name);
  await writeFile(new URL('reference.xstudio', import.meta.url), new Uint8Array(await packageBlob.arrayBuffer()));
} finally {
  releaseAssets(assets);
}

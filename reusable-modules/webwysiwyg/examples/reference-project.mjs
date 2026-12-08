import { EditorSession, toColorRef } from '../src/components/icreate/model.js';
import { plainTextToRtf } from '../src/components/icreate/rtf.js';
import { createMediaAsset } from '../src/components/icreate/storage.js';

export function drawSignalMotif(canvas) {
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#081627';
  ctx.fillRect(0, 0, 72, 64);
  for (let x = 0; x < 72; x += 6) {
    ctx.fillStyle = '#102c3c';
    ctx.fillRect(x, 0, 1, 64);
  }
  for (let y = 0; y < 64; y += 6) {
    ctx.fillRect(0, y, 72, 1);
  }
  for (let band = 0; band < 8; band++) {
    ctx.fillStyle = ['#19394c', '#285c76', '#2c89a6', '#19b9c7', '#35e5ce', '#b6f9df', '#60e8c4', '#25aeb1'][band];
    ctx.fillRect(10 + band * 6, 49 - band * 5, 9, 5);
  }
  ctx.fillStyle = '#ffbf69';
  ctx.fillRect(52, 10, 10, 2);
  ctx.fillRect(56, 6, 2, 10);
  ctx.fillStyle = '#51a1ac';
  ctx.fillRect(9, 55, 52, 1);
}

export function makeReferenceProject(motif) {
  const session = new EditorSession();
  const asset = createMediaAsset(new File([motif], 'signal-motif.png', { type: 'image/png', lastModified: 0 }), 'demo/signal-motif.png');
  asset.id = 'reference-signal-motif';
  const assets = new Map([[asset.path, asset]]);
  session.project.name = 'Pixel Lab Reference';
  const addText = (name, text, bounds, style) => {
    const task = session.addTask('Text');
    session.transact('Fixture text', () => {
      task.name = name;
      task.bounds = bounds;
      task.rtf = plainTextToRtf(text, { font: 'Arial', ...style });
      task.setValue('CheckShadow', 0);
      task.set('Effect', 'EffectStopTime', 4);
    });
    return task;
  };

  session.transact('Fixture screen', () => {
    session.screen.name = 'Main LED';
    session.screen.width = 192;
    session.screen.height = 64;
    session.frame.name = '01 · Opening';
    session.frame.background = '#0b1829';
  });

  addText('Headline', 'PIXEL LAB', { x: 10, y: 8, width: 102, height: 22 }, { size: 16, bold: true, color: '#ecfffe' });
  addText('Caption', 'SIGNAL ROOM', { x: 10, y: 34, width: 102, height: 15 }, { size: 11, bold: true, color: '#4bdfc8' });
  addText('Footer', 'LED DEMO / 01', { x: 10, y: 51, width: 101, height: 11 }, { size: 8, color: '#ffa856' });
  const media = session.addTask('File');
  session.transact('Fixture image', () => {
    media.name = 'Signal motif';
    media.bounds = { x: 120, y: 0, width: 72, height: 64 };
    const clip = media.addFile(asset.path);
    clip.getElementsByTagName('Effect')[0].setAttribute('EffectStopTime', '4');
  });

  session.addFrame('02 · Intermission');
  session.transact('Intermission', () => { session.frame.background = '#211525'; });
  const gap = addText('Intermission', 'STANDBY', { x: 7, y: 15, width: 178, height: 37 }, { size: 30, bold: true, color: '#ffbf69', align: 'center' });
  gap.set('Window_info/WINDOW_BORER', 'WINDOW_BORER_COLOR', toColorRef('#705376'));

  return { name: session.project.name, project: session.project, assets };
}

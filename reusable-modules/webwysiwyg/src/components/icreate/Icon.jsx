import React from 'react';

// The desktop workbench's vector command paths (iCreate.Avalonia/Ui.cs).
const paths = {
  new: 'M5,3 L14,3 L19,8 L19,21 L5,21 Z M14,3 L14,8 L19,8 M8,13 L16,13 M12,9 L12,17',
  open: 'M3,20 L3,6 L10,6 L12,9 L21,9 L18,20 Z M3,12 L20,12',
  save: 'M4,3 L17,3 L21,7 L21,21 L3,21 L3,3 Z M7,3 L7,10 L17,10 L17,3 M7,21 L7,14 L17,14 L17,21',
  plus: 'M12,4 L12,20 M4,12 L20,12',
  delete: 'M5,6 L19,6 M9,3 L15,3 M7,6 L8,21 L16,21 L17,6 M10,10 L10,17 M14,10 L14,17',
  play: 'M7,4 L21,12 L7,20 Z',
  text: 'M4,5 L20,5 M12,5 L12,21 M8,21 L16,21 M4,5 L4,8 M20,5 L20,8',
  clock: 'M12,2 A10,10 0 1 1 11.99,2 M12,6 L12,12 L16,14',
  table: 'M3,4 L21,4 L21,20 L3,20 Z M3,10 L21,10 M3,15 L21,15 M10,4 L10,20',
  file: 'M5,2 L14,2 L20,8 L20,22 L5,22 Z M14,2 L14,8 L20,8 M8,13 L17,13 M8,17 L15,17',
  settings: 'M3,6 L21,6 M3,12 L21,12 M3,18 L21,18 M8,3 L8,9 M16,9 L16,15 M10,15 L10,21',
  sensor: 'M9,4 A3,3 0 0 1 15,4 L15,14 A5,5 0 1 1 9,14 Z M12,8 L12,18',
  weather: 'M7,10 A5,5 0 0 1 17,10 A4,4 0 1 1 17,18 L6,18 A4,4 0 1 1 7,10 M9,2 L9,4 M2,6 L4,7 M18,3 L17,5',
  art: 'M4,4 L20,4 L20,20 L4,20 Z M8,15 L12,7 L16,15 M9,13 L15,13'
};

export default function ICreateIcon({ name, size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d={paths[name] || paths.art} /></svg>;
}
export const contentIcons = Object.fromEntries(Object.entries({ File: 'file', Text: 'text', WordArt: 'art', DateTime: 'clock', Timer: 'clock', Sensor: 'sensor', Weather: 'weather', Table: 'table' }).map(([kind, name]) => [kind, props => <ICreateIcon name={name} {...props} />]));

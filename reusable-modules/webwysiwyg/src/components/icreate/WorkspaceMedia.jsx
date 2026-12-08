import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Folder, FolderUp, Image as ImageIcon, LayoutGrid, List, Play, Search, Upload, X } from 'lucide-react';
import { tr } from './i18n';

const basename = path => String(path).replaceAll('\\', '/').split('/').pop();

export default function WorkspaceMedia({ assets, folder, onFolderChange, selection, onSelection, mode, onModeChange, onImport, onFolderImport, onAdd, onFiles, resetKey, onDragStateChange }) {
  const [query, setQuery] = useState('');
  const lastSelected = useRef(null);
  useEffect(() => { setQuery(''); lastSelected.current = null; }, [resetKey]);
  const all = useMemo(() => Array.from(assets.entries()), [assets]);
  const search = query.trim().toLocaleLowerCase();
  const entries = all.filter(([path]) => search ? path.toLocaleLowerCase().includes(search) : path.startsWith(folder) && !path.slice(folder.length).includes('/'));
  const folders = search ? [] : [...new Set(all.filter(([path]) => path.startsWith(folder) && path.slice(folder.length).includes('/')).map(([path]) => path.slice(folder.length).split('/')[0]))];
  const navigate = path => { setQuery(''); onSelection([]); onFolderChange(path); };
  const select = (path, event) => {
    const previous = entries.findIndex(([name]) => name === lastSelected.current), current = entries.findIndex(([name]) => name === path);
    if (event.shiftKey && previous >= 0) {
      const range = entries.slice(Math.min(previous, current), Math.max(previous, current) + 1).map(([name]) => name);
      onSelection(event.ctrlKey || event.metaKey ? [...new Set([...selection, ...range])] : range);
    } else if (event.ctrlKey || event.metaKey) onSelection(selection.includes(path) ? selection.filter(name => name !== path) : [...selection, path]);
    else onSelection([path]);
    lastSelected.current = path;
  };
  return <section className="ic-media" aria-label={tr('素材库')} onKeyDown={event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && !event.target.closest('input')) {
      event.preventDefault(); event.stopPropagation(); onSelection(entries.map(([path]) => path));
    }
  }}>
    <div className="ic-panel-toolbar">
      <button type="button" className="ic-import-button" onClick={onImport}><Upload size={16} />{tr('导入素材…')}</button>
      <button type="button" className="ic-icon-button" title={tr('导入文件夹')} aria-label={tr('导入文件夹')} onClick={onFolderImport}><Folder size={18} /></button>
    </div>
    <div className="ic-media-browser-path">
      <button type="button" className="ic-icon-button" disabled={!folder} title={tr('返回上级文件夹')} aria-label={tr('返回上级文件夹')} onClick={() => {
        const parent = folder.replace(/\/$/, '').split('/').slice(0, -1).join('/'); navigate(parent ? parent + '/' : '');
      }}><FolderUp size={16} /></button>
      <button type="button" className="ic-media-path" title={folder || tr('项目素材')} onClick={() => navigate('')}>{folder || tr('项目素材')}</button>
    </div>
    <div className="ic-media-filter-row">
      <label className="ic-media-search"><Search size={15} /><input aria-label={tr('搜索素材')} placeholder={tr('搜索素材')} value={query} onChange={event => { setQuery(event.target.value); onSelection([]); }} />{query && <button type="button" aria-label={tr('清除搜索')} onClick={() => setQuery('')}><X size={14} /></button>}</label>
      <div className="ic-segmented" role="group" aria-label={tr('素材显示方式')}>
        <button type="button" className="ic-icon-button" title={tr('缩略图')} aria-label={tr('缩略图')} aria-pressed={mode === 'thumb'} onClick={() => onModeChange('thumb')}><LayoutGrid size={15} /></button>
        <button type="button" className="ic-icon-button" title={tr('列表')} aria-label={tr('列表')} aria-pressed={mode === 'list'} onClick={() => onModeChange('list')}><List size={15} /></button>
      </div>
    </div>
    <div className={`ic-media-entries ${mode}`} onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }} onDrop={event => { event.preventDefault(); if (event.dataTransfer.files.length) onFiles(event.dataTransfer.files); }}>
      {folders.map(name => <button type="button" key={name} className="ic-media-entry ic-folder-entry" title={name} onClick={() => navigate(folder + name + '/')}><span className="ic-media-preview"><Folder size={30} /></span><span className="ic-media-filename">{name}</span></button>)}
      {entries.map(([path, asset]) => <button type="button" draggable key={path} title={tr('双击添加到节目：{name}', { name: path })} aria-pressed={selection.includes(path)} className={`ic-media-entry ${selection.includes(path) ? 'selected' : ''}`} onClick={event => select(path, event)} onDoubleClick={() => onAdd([path])} onDragEnd={() => onDragStateChange?.(false)} onDragStart={event => {
        const paths = selection.includes(path) ? selection : [path]; onSelection(paths); event.dataTransfer.effectAllowed = 'copy'; event.dataTransfer.setData('application/x-icreate-media', JSON.stringify(paths)); onDragStateChange?.(true);
      }}><span className="ic-media-preview">{/\.(bmp|jpe?g|png|gif|webp)$/i.test(path) && asset.url ? <img src={asset.url} alt="" draggable={false} loading="lazy" /> : /\.(bmp|jpe?g|png|gif|webp)$/i.test(path) ? <ImageIcon size={28} /> : <Play size={26} />}</span><span className="ic-media-filename">{basename(path)}</span></button>)}
      {!entries.length && !folders.length && <div className="ic-media-empty"><Upload size={28} /><strong>{search ? tr('没有匹配的素材') : tr('把素材拖到这里')}</strong><p>{search ? tr('试试其他文件名，或清除搜索。') : tr('支持图片、GIF 和视频，双击或拖到画布使用。')}</p><button type="button" onClick={search ? () => setQuery('') : onImport}>{search ? tr('清除搜索') : tr('选择素材')}</button></div>}
    </div>
    <footer className="ic-media-footer">
      <span>{selection.length ? tr('已选择 {count} 个素材', { count: selection.length }) : tr('素材数：{count}', { count: all.length })}</span>
      {selection.length > 0 ? <button type="button" className="primary" onClick={() => onAdd(selection)}>{tr('添加到当前节目')}<span aria-hidden="true">＋</span></button> : <small>{tr('拖入画布，或双击添加')}</small>}
    </footer>
  </section>;
}

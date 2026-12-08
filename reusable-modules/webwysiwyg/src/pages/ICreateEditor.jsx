import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useI18n } from '@/i18n/I18nContext';
import { FilePlus2, FolderOpen, Save, Plus, Trash2, Play, Pause, Square, SkipBack, SkipForward, Type, Table2, Clapperboard, Image as ImageIcon, ChevronDown, ChevronRight, ChevronsDownUp, Settings2, Maximize2, ArrowLeft, Download, Search, Undo2, Redo2, LockKeyhole, X } from 'lucide-react';
import { EditorSession, LedProject, kindLabels } from '@/components/icreate/model';
import { createMediaAsset, listProjects, saveProject, loadProject, deleteProject, exportProjectJson, exportProjectPackage, importProjectPackage, releaseAssets, downloadBlob, reserveProjectServer, acknowledgeProjectServer } from '@/components/icreate/storage';
import ICreateCanvas from '@/components/icreate/Canvas';
import Inspector from '@/components/icreate/Inspector';
import { Modal, ScreenDialog, TextEditDialog } from '@/components/icreate/Dialogs';
import { renderFrame, exportFramePng, stopMedia, releaseRendererMedia } from '@/components/icreate/renderer';
import { exportPlaybackPackage } from '@/components/icreate/exporter';
import '@/components/icreate/icreate.css';
import ICreateIcon, { contentIcons } from '@/components/icreate/Icon';
import { tr, getLanguage } from '@/components/icreate/i18n';
import WorkspaceMedia from '@/components/icreate/WorkspaceMedia';
import { DEFAULT_WORKSPACE_SETTINGS, normalizeWorkspaceSettings, workspaceVisibility } from '@/components/icreate/workspaceLayout';
import { ZOOM_STEPS, stepZoom } from '@/components/icreate/canvasGeometry';
import { studioAutosaveId, isRecoveryProjectId } from '@/components/icreate/projectEvents';
import { loadStudioEntry, studioEntryRequest } from '@/components/icreate/projectCatalog';
import { serverProjects, currentStudioTenant } from '@/components/icreate/serverProjects';
import { captureStudioAuth, assertStudioAuth } from '@/components/icreate/authSession';
import AIChat from '@/components/AIChat';
import { hasStudioHandoff } from '@/lib/studioHandoff';
import { registerStudioEditor, subscribeChatOpen } from '@/components/icreate/studioBridge';
import { fetchStudioWeather, exportStudioTaskBlob } from '@/components/icreate/studioClient';
import { AlignCenter, CircleDot, Focus, Grid3X3, Layers, List, PanelLeft, PanelRight, Scan, SlidersHorizontal, ZoomIn, ZoomOut, Pencil, Sparkles } from 'lucide-react';
const icons = contentIcons;
const nativeIcons = new Map([[FilePlus2, 'new'], [FolderOpen, 'open'], [Save, 'save'], [Plus, 'plus'], [Trash2, 'delete'], [Play, 'play'], [Settings2, 'settings'], [ChevronsDownUp, 'table']]);
const MEDIA = /\.(bmp|jpe?g|png|gif|webp|mp4|webm|avi|wmv|mpg|mpeg)$/i;
const LIBRARY_FILE = /\.(bmp|jpe?g|png|gif|webp|mp4|webm|avi|wmv|mpg|mpeg|csv|tsv|rtf)$/i;
const basename = path => String(path).replaceAll('\\', '/').split('/').pop();
const defaultSettings = DEFAULT_WORKSPACE_SETTINGS;
const SETTINGS_KEY = 'icreate_web_workbench_settings';
function Command({
  icon: Icon,
  children,
  onClick,
  className = '',
  ...props
}) {
  return <button type="button" className={`ic-command ${className}`} onClick={onClick} {...props}>{Icon && (nativeIcons.has(Icon) ? <ICreateIcon name={nativeIcons.get(Icon)} /> : <Icon size={18} strokeWidth={1.5} />)}{typeof children === 'string' ? tr(children) : children}</button>;
}
function Menu({
  label,
  children,
  icon: Icon
}) {
  const [position, setPosition] = useState(null);
  const menu = useRef(null);
  useEffect(() => {
    const close = event => {
      if (menu.current?.open && !menu.current.contains(event.target)) menu.current.open = false;
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  return <details ref={menu} className="ic-menu" onToggle={event => {
    if (!event.currentTarget.open) return;
    const bounds = event.currentTarget.querySelector('summary').getBoundingClientRect();
    const nested = event.currentTarget.closest('.ic-context');
    const left = nested ? bounds.right + 240 < window.innerWidth ? bounds.right : bounds.left - 240 : bounds.left;
    setPosition({
      position: 'fixed',
      left: Math.max(8, Math.min(left, window.innerWidth - 248)),
      top: Math.max(8, Math.min(nested ? bounds.top : bounds.bottom, window.innerHeight - 360))
    });
  }} onKeyDown={event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary').focus();
    } else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      const node = event.currentTarget;
      node.open = true;
      const items = [...node.querySelector('.ic-menu-items').children].filter(item => item.tagName === 'BUTTON' && !item.disabled);
      const index = items.indexOf(event.target),
        direction = event.key === 'ArrowDown' ? 1 : -1;
      items[index < 0 ? direction > 0 ? 0 : items.length - 1 : (index + direction + items.length) % items.length]?.focus();
    }
  }}><summary>{Icon && <Icon size={20} />}{tr(label)}<ChevronDown size={12} /></summary><div className="ic-menu-items" style={position || undefined} onClick={event => {
      if (event.target.closest('button') && !event.target.closest('button')?.disabled) event.currentTarget.parentElement.open = false;
    }}>{children}</div></details>;
}
function Preview({
  session,
  assets,
  current,
  onClose,
  settings
}) {
  const [playing, setPlaying] = useState(true);
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState(0);
  const [position, setPosition] = useState('');
  const [error, setError] = useState('');
  const canvas = useRef(null);
  const viewport = useRef(null);
  const clock = useRef({
    time: 0,
    last: 0,
    frame: 0
  });
  const frames = current ? [session.frame].filter(Boolean) : session.screen.frames.filter(f => f.enabled);
  const step = delta => {
    clock.current.time = 0;
    setIndex(i => (i + delta + frames.length) % Math.max(1, frames.length));
  };
  useEffect(() => {
    if (!canvas.current || !frames.length) return;
    let raf;
    const tick = now => {
      const frame = frames[index % frames.length];
      const c = clock.current;
      if (playing && c.last) c.time += Math.min(.15, (now - c.last) / 1000);
      c.last = now;
      const result = renderFrame(canvas.current, frame, session.screen, {
        assets,
        time: c.time,
        preview: true,
        playing,
        onError: setError
      });
      const parent = viewport.current;
      const fit = Math.max(1, Math.floor(Math.min((parent.clientWidth - 24) / session.screen.width, (parent.clientHeight - 24) / session.screen.height)));
      const scale = zoom || fit;
      canvas.current.style.width = `${session.screen.width * scale}px`;
      canvas.current.style.height = `${session.screen.height * scale}px`;
      setPosition(`${index + 1} / ${frames.length}  ${frame.name}  ${c.time.toFixed(1)} s`);
      if (playing && c.time > (result?.duration || 5) && frames.length > 1) {
        c.time = 0;
        setIndex(i => (i + 1) % frames.length);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clock.current.last = 0;
    };
  }, [index, playing, zoom, frames.map(f => f.id).join(','), assets, session]);
  useEffect(() => () => stopMedia(), []);
  return <Modal title={tr(current ? '预览 · 当前节目' : '预览 · 全部节目')} onClose={onClose} width={1100}>
    <div ref={viewport} className="ic-preview-viewport">{frames.length ? <canvas ref={canvas} /> : <p>{tr("没有启用的节目")}</p>}</div>
    <div className="ic-preview-controls">
      <Command icon={playing ? Pause : Play} onClick={() => setPlaying(v => !v)}>{playing ? '暂停' : '播放'}</Command>
      <Command icon={Square} onClick={() => {
        clock.current.time = 0;
        setIndex(0);
        setPlaying(false);
      }}>{tr("停止")}</Command>
      <Command icon={SkipBack} onClick={() => step(-1)} disabled={!frames.length}>{tr("上一个")}</Command>
      <Command icon={SkipForward} onClick={() => step(1)} disabled={!frames.length}>{tr("下一个")}</Command>
      <select aria-label={tr("预览缩放")} value={zoom} onChange={e => setZoom(Number(e.target.value))}>{[0, 1, 3, 4, 5, 6, 8, 10].map(n => <option key={n} value={n}>{n ? `${n * 100}%` : tr('自动')}</option>)}</select>
      <span>{position}</span>
    </div>{error && <p className="ic-error" role="alert">{tr(String(error))}</p>}
  </Modal>;
}
function ProjectLibrary({
  onOpen,
  onClose,
  run
}) {
  const [projects, setProjects] = useState(null);
  const [query, setQuery] = useState('');
  const refresh = () => listProjects().then(rows => setProjects(rows.filter(row => !row.ownerTenantId || row.ownerTenantId === currentStudioTenant())));
  useEffect(() => {
    run(refresh);
  }, []);
  return <Modal title={tr("项目库 · 最近项目")} onClose={onClose} width={760}>
    <label className="ic-search"><Search size={16} /><input autoFocus placeholder={tr("搜索项目名称")} value={query} onChange={e => setQuery(e.target.value)} /></label>
    <div className="ic-project-list">{projects === null ? <p>{tr("正在读取项目…")}</p> : projects.filter(p => p.name.toLowerCase().includes(query.toLowerCase())).map(p => <div className="ic-project-row" key={p.id}>
      <Table2 size={28} /><button type="button" className="ic-project-open" onClick={() => run(() => onOpen(p.id))}><strong>{p.name}</strong><small>{p.updatedAt ? new Date(p.updatedAt).toLocaleString(getLanguage()) : tr('本地项目')}</small></button>
      <button type="button" title={tr("删除 {name}", {
          name: p.name
        })} aria-label={tr("删除 {name}", {
          name: p.name
        })} onClick={() => run(async () => {
          if (window.confirm(tr("删除项目“{name}”？请先导出需要保留的项目。", {
            name: p.name
          }))) {
            await deleteProject(p.id);
            await refresh();
          }
        })}><Trash2 size={16} /></button>
    </div>)}{projects?.length === 0 && <p>{tr("还没有保存的项目。保存当前项目后会显示在这里。")}</p>}</div>
    <p className="ic-muted">{tr("项目和素材保存在本浏览器。导出项目包可用于备份或在其他电脑继续编辑。")}</p>
  </Modal>;
}
export default function XStudioEditor() {
  const navigate = useNavigate();
  const location = useLocation();
  const entryRequest = useRef(studioEntryRequest(location.search));
  const serverEntry = useRef(new URLSearchParams(location.search));
  const editorAuth = useRef(captureStudioAuth());
  const { language } = useI18n();
  const [session] = useState(() => new EditorSession());
  const revision = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const [assets, setAssets] = useState(new Map());
  const assetsRef = useRef(assets);
  const [name, setName] = useState('未命名项目');
  const nameRef = useRef(name);
  const projectName = value => { nameRef.current = value; setName(value); };
  const [xmateOpen, setXmateOpen] = useState(() => hasStudioHandoff());
  const toolAdapter = useRef(null), studioRegistration = useRef(null), saving = useRef(false);
  const [id, setId] = useState(null);
  const [localSaveToken, setLocalSaveToken] = useState(null);
  const [serverBinding, setServerBinding] = useState(null);
  const [serverSynced, setServerSynced] = useState(false);
  const [status, setStatus] = useState('就绪');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [expanded, setExpanded] = useState(true);
  const [treeTab, setTreeTab] = useState('tree');
  const [mediaMode, setMediaMode] = useState('thumb');
  const [mediaFolder, setMediaFolder] = useState('');
  const [mediaSelection, setMediaSelection] = useState([]);
  const [zoom, setZoom] = useState(0);
  const [context, setContext] = useState(null);
  const [settings, setSettings] = useState(() => {
    try {
      return normalizeWorkspaceSettings(localStorage.getItem(SETTINGS_KEY));
    } catch {
      return normalizeWorkspaceSettings(null);
    }
  });
  const [resourceTab, setResourceTab] = useState('programs');
  const [focusMode, setFocusMode] = useState(false);
  const [drawer, setDrawer] = useState(null);
  const [draggingMedia, setDraggingMedia] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() => typeof window === 'undefined' ? 1440 : window.innerWidth);
  const [displayScale, setDisplayScale] = useState(1);
  const inspectorPanel = useRef(null),
    screenZooms = useRef(new Map());
  const openInput = useRef(null),
    mediaInput = useRef(null),
    folderInput = useRef(null),
    dragItem = useRef(null),
    root = useRef(null);
  const ready = useRef(false),
    autoSaveTimer = useRef(null),
    documentVersion = useRef(0);
  const run = async action => {
    try {
      setError('');
      return await action();
    } catch (e) {
      setError(e.message || String(e));
      setStatus(tr('操作未完成'));
    }
  };
  const changedAssets = next => {
    const paths = new Map(Array.from(next.values()).map(asset => [asset.path || asset.name || asset.id, asset]));
    assetsRef.current = paths;
    setAssets(paths);
  };
  useEffect(() => {
    let alive = true;
    const generation = documentVersion.current;
    run(async () => {
      let entry;
      try {
        if (serverEntry.current.has('serverProjectId')) {
          const remoteId = serverEntry.current.get('serverProjectId');
          const saved = await serverProjects.load(remoteId, editorAuth.current);
          saved.serverBindings = { [editorAuth.current.tenantId]: { id: remoteId, version: saved.metadata.version } };
          entry = { saved, projectId: null, restored: false, server: true };
        } else entry = await loadStudioEntry({ ...entryRequest.current, tenantId: editorAuth.current.tenantId });
      }
      catch (error) { if (alive && generation === documentVersion.current) throw error; return; }
      try { assertStudioAuth(editorAuth.current); }
      catch (error) { if (entry) releaseAssets(entry.saved.assets); if (alive) throw error; return; }
      if (!alive || generation !== documentVersion.current) {
        if (entry) releaseAssets(entry.saved.assets);
        return;
      }
      if (entry) {
        const { saved } = entry;
        const remote = saved.serverBindings?.[editorAuth.current.tenantId] || null;
        replaceProject(saved.project, saved.assets, saved.name, entry.projectId, remote, entry.server || Boolean(remote && remote.syncedSaveToken === saved.saveToken));
        setLocalSaveToken(entry.restored ? saved.originSaveToken || null : saved.saveToken || null);
        if (entry.restored) { session.savedXml = ''; session.notify(); }
        setStatus(tr(entry.restored ? '已恢复上次编辑的项目' : '项目已打开'));
        if (entryRequest.current.preview || entry.server && serverEntry.current.get('preview') === '1') setDialog({ type: 'preview' });
      }
      ready.current = true;
      studioRegistration.current?.notify();
      if (entryRequest.current.projectId !== null || entryRequest.current.newProject || serverEntry.current.has('serverProjectId')) navigate('/content/studio', { replace: true });
    });
    return () => {
      alive = false;
      clearTimeout(autoSaveTimer.current);
      releaseRendererMedia();
      releaseAssets(assetsRef.current);
    };
  }, []);
  useEffect(() => {
    if (!ready.current) return;
    clearTimeout(autoSaveTimer.current);
    const document = session.project.toJson();
    const draftAssets = assets;
    const sourceProjectId = id;
    const generation = documentVersion.current;
    autoSaveTimer.current = setTimeout(() => {
      if (generation !== documentVersion.current) return;
      try { assertStudioAuth(editorAuth.current); } catch { return; }
      saveProject({
        id: studioAutosaveId(editorAuth.current.tenantId),
        name,
        document,
        assets: draftAssets,
        sourceProjectId,
        serverBindings: serverBinding ? { [editorAuth.current.tenantId]: serverBinding } : {},
        ownerTenantId: editorAuth.current.tenantId
      }).catch(e => setError(tr("自动保存失败：{message}。请使用保存或导出项目包。", {
        message: e.message
      })));
    }, 800);
    return () => clearTimeout(autoSaveTimer.current);
  }, [revision, assets, name, id, serverBinding]);
  useEffect(() => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }, [settings]);
  useEffect(() => {
    const resize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${session.modified ? '* ' : ''}${name} · XStudio | XFlow`;
    return () => {
      document.title = previousTitle;
    };
  }, [name, revision]);
  useEffect(() => {
    const beforeUnload = event => {
      if (session.modified) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [session]);
  useEffect(() => {
    const close = event => {
      if (!event.target.closest('.ic-context')) setContext(null);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, []);
  const replaceProject = (project, nextAssets, title, projectId = null, remote = null, synced = false) => {
    documentVersion.current++;
    ready.current = false;
    clearTimeout(autoSaveTimer.current);
    releaseRendererMedia();
    releaseAssets(assetsRef.current);
    session.load(project);
    changedAssets(nextAssets);
    projectName(title);
    setId(projectId);
    setLocalSaveToken(null);
    setServerBinding(remote);
    setServerSynced(synced);
    setZoom(project.screens[0].zoom || 0);
    setMediaFolder('');
    setMediaSelection([]);
    setResourceTab('programs');
    setContext(null);
    screenZooms.current.clear();
    ready.current = true;
    studioRegistration.current?.notify();
  };
  const confirmReplace = () => !session.modified || window.confirm(tr('当前项目有未手动保存的修改。建议先保存或导出项目包。继续切换项目？'));
  const newProject = () => {
    if (confirmReplace()) setDialog({
      type: 'new'
    });
  };
  const loadFile = async file => {
    if (!file || !confirmReplace()) return;
    const p = await importProjectPackage(file);
    replaceProject(p.project, p.assets, p.name || file.name.replace(/\.(?:xstudio|json)$/i, ''));
    setStatus(tr('项目与素材已打开'));
  };
  const save = async (saveAs = false, options = {}) => {
    if (busy || saving.current) throw new Error('STUDIO_EDITOR_BUSY');
    options.signal?.throwIfAborted(); options.assertCurrent?.();
    assertStudioAuth(editorAuth.current);
    let nextName = options.name ?? nameRef.current;
    if (!options.nativeTool && (saveAs || !id && !serverBinding)) {
      nextName = window.prompt(tr('项目名称'), name);
      if (!nextName?.trim()) return;
    }
    if (!nextName.trim()) throw new Error('STUDIO_PROJECT_NAME_REQUIRED');
    saving.current = true;
    setBusy(true);
    if (!ready.current) { documentVersion.current++; ready.current = true; }
    const generation = documentVersion.current;
    const snapshot = session.snapshot();
    const document = session.project.toJson();
    let proof;
    try {
      let saved = null, localError = null;
      try { saved = await saveProject({ id: saveAs ? undefined : id || undefined, expectedSaveToken: saveAs || !id ? undefined : localSaveToken, ownerTenantId: editorAuth.current.tenantId, name: nextName.trim(), document, assets }); }
      catch (error) {
        localError = error;
        if (error.code === 'LOCAL_PROJECT_CONFLICT') {
          try { saved = await saveProject({ name: nextName.trim(), document, assets, ownerTenantId: editorAuth.current.tenantId }); }
          catch (copyError) { localError = copyError; }
        }
      }
      if (generation === documentVersion.current && saved) { setId(saved.id); setLocalSaveToken(saved.saveToken); if (!options.nativeTool) projectName(saved.name); setServerSynced(false); }
      try {
        options.signal?.throwIfAborted(); options.assertCurrent?.();
        assertStudioAuth(editorAuth.current);
        const tenant = editorAuth.current.tenantId;
        if (!tenant) throw new Error(tr('请重新登录后保存到服务器。'));
        const previous = saveAs ? null : serverBinding;
        let reserved = previous || { id: crypto.randomUUID(), version: 0 };
        if (saved) {
          try { reserved = await reserveProjectServer(saved.id, tenant, reserved.id); }
          catch (error) { localError ||= error; }
        }
        const expectedVersion = previous?.id === reserved.id ? previous.version : 0;
        if (generation === documentVersion.current) setServerBinding({ id: reserved.id, version: expectedVersion });
        setStatus(tr('正在保存工程和素材到服务器…'));
        options.signal?.throwIfAborted(); options.assertCurrent?.();
        const remote = await serverProjects.save({ id: reserved.id, expectedVersion, name: nextName.trim(), document, assets, auth: editorAuth.current, signal: options.signal, assertCurrent: options.assertCurrent });
        const binding = { id: remote.id, version: remote.version };
        if (saved) {
          try { await acknowledgeProjectServer(saved.id, tenant, binding, saved.saveToken); }
          catch (error) { localError ||= error; }
        }
        proof = { location: 'server', serverProject: { id: remote.id, version: remote.version, sha256: remote.sha256 }, name: nextName.trim(), contentSnapshotMatchesCurrent: generation === documentVersion.current && session.snapshot() === snapshot };
        if (generation !== documentVersion.current) return proof;
        setServerBinding(binding); setServerSynced(session.snapshot() === snapshot); projectName(nextName.trim());
        setStatus(tr(localError ? '服务器已保存；本地缓存不可用，请通过节目管理重新打开。' : '工程和全部素材已保存到服务器。'));
      } catch (error) {
        throw new Error(tr(saved ? '本地副本已保留，服务器保存未确认：{message}' : '本地缓存不可用，服务器保存未确认，请立即导出项目包：{message}', { message: error.message || String(error) }));
      }
      session.savedXml = snapshot;
      session.notify();
      return proof;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const download = async (format, options = {}) => {
    options.signal?.throwIfAborted(); options.assertCurrent?.();
    let blob, filename;
    if (['rtf', 'csv'].includes(format)) {
      const task = options.taskId ? session.project.screens.flatMap(screen => screen.frames.flatMap(frame => frame.tasks)).find(task => task.id === options.taskId) : session.task;
      blob = exportStudioTaskBlob(task, format); filename = `${task.name}.${format}`;
    } else if (format === 'json') { blob = await exportProjectJson(session.project, name); filename = `${name}.json`; } else if (format === 'png') {
      if (!session.frame) throw new Error(tr('请先选择要导出的节目'));
      blob = await exportFramePng(session.frame, session.screen, {
        assets
      }); filename = `${session.frame.name}.png`;
    } else { blob = await exportProjectPackage(session.project, assets, name); filename = `${name}.xstudio`; }
    options.signal?.throwIfAborted(); options.assertCurrent?.();
    downloadBlob(blob, filename);
    setStatus(tr('文件已导出'));
    return { generated: true, downloadRequested: true, format: format === 'package' ? 'project' : format, filename, bytes: blob.size, deviceDelivery: false };
  };
  const playbackExport = async (options = {}) => {
    if (busy || saving.current) throw new Error('STUDIO_EDITOR_BUSY');
    options.signal?.throwIfAborted(); options.assertCurrent?.();
    saving.current = true;
    setBusy(true);
    setStatus(tr('正在生成离线播放包…'));
    try {
      const result = await exportPlaybackPackage(session.screen, assets, { signal: options.signal });
      options.signal?.throwIfAborted(); options.assertCurrent?.();
      downloadBlob(result.blob, `${name}-xstudio.zip`);
      setStatus(tr('播放包已导出，请查看包内 export-report.txt'));
      if (result.warnings?.length) setDialog({
        type: 'export-report',
        warnings: result.warnings
      });
      return { generated: true, downloadRequested: true, format: 'playback', filename: `${name}-xstudio.zip`, bytes: result.blob.size, warnings: result.warnings, physicalPlayerVerified: false, deviceDelivery: false };
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  toolAdapter.current = {
    save: (args, options) => save(Boolean(args.saveAs), { ...options, name: args.name, nativeTool: true }),
    export: (args, options) => args.format === 'playback' ? playbackExport(options) : download(args.format, { ...options, taskId: args.taskId }),
    preview: ({ programId }) => {
      const owner = session.project.screens.find(screen => screen.frames.some(frame => frame.id === programId));
      if (owner) session.selectFrame(owner.frames.find(frame => frame.id === programId), owner);
      setDialog({ type: 'preview', current: true });
    },
    refreshWeather: (city, options) => fetchStudioWeather(city, { ...options, auth: editorAuth.current,
      assertActor: () => assertStudioAuth(editorAuth.current), base: import.meta.env.VITE_API_BASE_URL || '/api/v1' })
  };
  useEffect(() => {
    studioRegistration.current = registerStudioEditor({
      session, getAssets: () => assetsRef.current, getName: () => nameRef.current,
      getGeneration: () => documentVersion.current, isReady: () => ready.current,
      getActorKey: () => { const actor = captureStudioAuth(); return JSON.stringify([actor.tenantId, actor.subject || actor.token]); },
      assertActor: () => assertStudioAuth(editorAuth.current),
      callbacks: Object.fromEntries(['save', 'export', 'preview', 'refreshWeather'].map(key => [key, (...args) => toolAdapter.current[key](...args)]))
    });
    const unsubscribe = subscribeChatOpen(() => setXmateOpen(true));
    return () => { unsubscribe(); studioRegistration.current?.dispose(); studioRegistration.current = null; };
  }, [session]);
  useEffect(() => { studioRegistration.current?.notify(); }, [name, assets, revision]);
  const importMedia = async (files, insert = false, target = null) => {
    const incoming = Array.from(files || []).filter(f => (insert ? MEDIA : LIBRARY_FILE).test(f.name));
    if (!incoming.length) throw new Error(tr(insert ? '请选择图片、GIF 或视频。Flash / SWF 已移除。' : '请选择图片、视频、CSV/TSV 表格或 RTF 文本。'));
    const next = new Map(assetsRef.current);
    const paths = [];
    for (const file of incoming) {
      const path = file.webkitRelativePath || file.name;
      const existing = next.get(path);
      if (existing?.url) {
        releaseRendererMedia();
        URL.revokeObjectURL(existing.url);
      }
      const asset = await createMediaAsset(file, path);
      next.set(path, asset);
      paths.push(path);
    }
    changedAssets(next);
    if (insert) addMediaToTask(paths, target);else session.notify();
    setStatus(tr("已导入 {count} 个素材", {
      count: incoming.length
    }));
    return paths;
  };
  const addMediaToTask = (paths, target = null) => {
    if (!paths.length) return;
    if (paths.some(path => !MEDIA.test(path))) throw new Error(tr('CSV/TSV 表格和 RTF 文本请在对应内容属性中导入。画布素材支持图片、GIF 和视频。'));
    let task = target || session.task;
    if (task?.kind !== 'File') task = session.addTask('File');
    session.transact(tr('添加素材'), () => {
      for (const path of paths) {
        if (typeof task.addFile === 'function') task.addFile(path);else {
          const node = task.data.ownerDocument.createElement('FILE_OBJECT');
          node.setAttribute('FILE_PTAH', path);
          node.setAttribute('File_Type', /\.gif$/i.test(path) ? 3 : /\.(bmp|jpe?g|png|webp)$/i.test(path) ? 1 : 2);
          task.node('FILE_LIST').append(node);
        }
      }
    });
  };
  const rename = () => {
    const object = session.task || session.frame;
    if (!object) return;
    const next = window.prompt(tr('名称'), object.name);
    if (next?.trim()) session.transact(tr('重命名'), () => {
      object.name = next.trim();
    });
  };
  const remove = () => {
    if (!session.task && session.frame && !window.confirm(tr("删除节目“{name}”及其全部窗口？", {
      name: session.frame.name
    }))) return;
    if (session.task) session.deleteSelected();else if (session.frame) session.removeFrame(session.frame);
  };
  const addTask = (kind, fromContext = false) => {
    session.addTask(kind, fromContext);
    setStatus(tr({
      File: '已添加文件',
      Text: '已添加文字',
      WordArt: '已添加艺术字',
      DateTime: '已添加时钟',
      Timer: '已添加计时器',
      Sensor: '已添加温湿度',
      Weather: '已添加天气',
      Table: '已添加表格'
    }[kind] || '已添加内容'));
  };
  const openContext = event => {
    event.preventDefault?.();
    setContext({
      x: Math.max(8, Math.min(event.clientX ?? 300, window.innerWidth - 248)),
      y: Math.max(8, Math.min(event.clientY ?? 200, window.innerHeight - Math.min(600, window.innerHeight - 24) - 8))
    });
  };
  useEffect(() => {
    const handler = event => {
      const ctrl = event.ctrlKey || event.metaKey;
      const typing = event.target.closest('input,textarea,[contenteditable="true"]');
      if (event.key === 'Escape') {
        if (event.defaultPrevented) return;
        if (context) setContext(null);else if (drawer) setDrawer(null);else if (focusMode) setFocusMode(false);
        return;
      }
      if (event.key === 'F5') {
        event.preventDefault();
        if (!dialog) setDialog({
          type: 'preview'
        });
        return;
      }
      if (ctrl && ['s', 'o', 'n'].includes(event.key.toLowerCase())) {
        event.preventDefault();
        if (event.key.toLowerCase() === 's') run(() => save(event.shiftKey));else if (event.key.toLowerCase() === 'o') openInput.current.click();else newProject();
        return;
      }
      if (typing || dialog || event.defaultPrevented || event.target.closest('.ic-media,.ic-inspector-panel')) return;
      if ((event.key === 'Delete' || event.key === 'F2' || ctrl && ['a', 'c', 'v', 'x'].includes(event.key.toLowerCase())) && !event.target.closest('.ic-canvas-viewport,[role="treeitem"]')) return;
      if (ctrl) {
        const action = {
          z: () => event.shiftKey ? session.redo() : session.undo(),
          y: () => session.redo(),
          c: () => session.copy(!session.task),
          v: () => session.paste(),
          a: () => session.selectAll()
        }[event.key.toLowerCase()];
        if (action) {
          event.preventDefault();
          run(action);
        }
      } else if (event.key === 'F2') {
        event.preventDefault();
        rename();
      } else if (event.key === 'Delete') {
        event.preventDefault();
        remove();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });
  const resizePane = (event, key, reverse = false) => {
    event.preventDefault();
    const start = event.clientX;
    const value = settings[key];
    const min = key === 'resourceWidth' ? 200 : 280,
      max = key === 'resourceWidth' ? 360 : 440;
    const move = e => setSettings(v => ({
      ...v,
      [key]: Math.max(min, Math.min(max, value + (e.clientX - start) * (reverse ? -1 : 1)))
    }));
    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish, {
      once: true
    });
    window.addEventListener('pointercancel', finish, {
      once: true
    });
  };
  const visibility = workspaceVisibility(settings, {
    width: viewportWidth,
    focusMode,
    drawer
  });
  const activeOverlay = visibility.resources && visibility.resourcesOverlay ? 'resources' : visibility.inspector && visibility.inspectorOverlay ? 'inspector' : null;
  useEffect(() => {
    if (!activeOverlay) return;
    const previous = document.activeElement;
    const panel = root.current.querySelector(activeOverlay === 'resources' ? '.ic-resources' : '.ic-inspector-panel');
    const focusable = () => [...panel.querySelectorAll('button:not(:disabled):not([tabindex="-1"]),summary,input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[contenteditable="true"],[tabindex="0"]')].filter(element => element.getClientRects().length);
    focusable()[0]?.focus();
    const keydown = event => {
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (event.shiftKey && document.activeElement === items[0]) {
        event.preventDefault();
        items.at(-1)?.focus();
      } else if (!event.shiftKey && document.activeElement === items.at(-1)) {
        event.preventDefault();
        items[0]?.focus();
      }
    };
    panel.addEventListener('keydown', keydown);
    return () => {
      panel.removeEventListener('keydown', keydown);
      if (previous?.isConnected && previous.getClientRects().length) previous.focus();
    };
  }, [activeOverlay]);
  const toggleResources = () => {
    if (focusMode) {
      setFocusMode(false);
      setSettings(v => ({
        ...v,
        resourcesOpen: true
      }));
      if (visibility.mobile) setDrawer('resources');
    } else if (visibility.mobile) {
      setSettings(v => ({
        ...v,
        resourcesOpen: true
      }));
      setDrawer(v => v === 'resources' ? null : 'resources');
    } else setSettings(v => ({
      ...v,
      resourcesOpen: !v.resourcesOpen
    }));
  };
  const toggleInspector = () => {
    if (focusMode) {
      setFocusMode(false);
      setSettings(v => ({
        ...v,
        inspectorOpen: true
      }));
      if (visibility.compact) setDrawer('inspector');
    } else if (visibility.compact) {
      setSettings(v => ({
        ...v,
        inspectorOpen: true
      }));
      setDrawer(v => v === 'inspector' ? null : 'inspector');
    } else setSettings(v => ({
      ...v,
      inspectorOpen: !v.inspectorOpen
    }));
  };
  const inspectSelection = () => {
    if (['Text', 'WordArt'].includes(session.task?.kind)) {
      setDialog({
        type: 'text'
      });
      return;
    }
    setFocusMode(false);
    setSettings(v => ({
      ...v,
      inspectorOpen: true
    }));
    if (visibility.compact) setDrawer('inspector');
    requestAnimationFrame(() => inspectorPanel.current?.querySelector('input:not([disabled]),select:not([disabled]),textarea:not([disabled])')?.focus());
  };
  const changeViewZoom = value => {
    setZoom(value);
    screenZooms.current.set(session.screen.id, value);
  };
  const zoomSteps = [...new Set([...ZOOM_STEPS, zoom].filter(value => value > 0))].sort((a, b) => a - b);
  const stepViewZoom = direction => changeViewZoom(stepZoom(displayScale, direction));
  const zoomLabel = value => new Intl.NumberFormat(language, {
    maximumFractionDigits: 2
  }).format(value * 100) + '%';
  const selectedObject = session.task || session.frame || session.screen;
  const selectionType = session.task ? tr(kindLabels[session.task.kind] || '内容') : session.frame ? tr('节目') : tr('屏幕');
  const dropTree = (event, target, before = null) => {
    event.preventDefault();
    event.stopPropagation();
    const source = dragItem.current;
    if (!source || source === target) return;
    if (source.kind) session.moveTask(source, target, before, event.ctrlKey);else session.moveFrame(source, target);
    dragItem.current = null;
  };
  const nameDialog = ['new', 'screen', 'screen-edit'].includes(dialog?.type);
  return <div ref={root} className={'ic-workbench' + (focusMode ? ' is-focused' : '')} lang={language} style={{
    '--ic-resource-width': settings.resourceWidth + 'px',
    '--ic-inspector-width': settings.inspectorWidth + 'px',
    '--ic-resource-col': visibility.resources && !visibility.resourcesOverlay ? settings.resourceWidth + 'px' : '0px',
    '--ic-inspector-col': visibility.inspector && !visibility.inspectorOverlay ? settings.inspectorWidth + 'px' : '0px',
    '--ic-left-handle': visibility.resources && !visibility.resourcesOverlay ? '6px' : '0px',
    '--ic-right-handle': visibility.inspector && !visibility.inspectorOverlay ? '6px' : '0px'
  }}>
  <header className="ic-editor-header">
    <div className="ic-editor-identity">
      <button className="ic-icon-button ic-back" type="button" title={tr('返回平台')} aria-label={tr('返回平台')} onClick={() => {
          if (confirmReplace()) navigate('/content/playlists');
        }}><ArrowLeft size={18} /></button>
      <strong className="ic-brand"><Clapperboard size={21} /><span>XStudio</span></strong>
      <div className="ic-document-heading"><span className="ic-document-name" title={name} data-ic-user-value>{name}</span><span className={'ic-save-state' + (session.modified ? ' is-modified' : !serverSynced ? ' is-draft' : '')}><i aria-hidden="true" />{tr(session.modified ? '有未保存修改' : serverSynced ? '服务器已保存' : '仅保存在本浏览器')}</span></div>
    </div>
    <nav className="ic-file-actions" aria-label={tr('项目操作')}>
      <Command icon={FilePlus2} onClick={newProject} title={tr('新建项目')}>{tr('新建')}</Command>
      <Command icon={FolderOpen} onClick={() => openInput.current.click()} title={tr('打开')}>{tr('打开')}</Command>
      <Command icon={Save} onClick={() => run(() => save())} disabled={busy} className="ic-save-button" title="Ctrl+S">{tr('保存')}</Command>
      <span className="ic-toolbar-divider" />
      <button className="ic-icon-button" type="button" disabled={!session.canUndo} title={tr('撤销') + ' · Ctrl+Z'} aria-label={tr('撤销')} onClick={() => session.undo()}><Undo2 size={17} /></button>
      <button className="ic-icon-button" type="button" disabled={!session.canRedo} title={tr('重做') + ' · Ctrl+Y'} aria-label={tr('重做')} onClick={() => session.redo()}><Redo2 size={17} /></button>
      <Menu label="项目" icon={FolderOpen}><button onClick={newProject}>{tr("新建项目")}<small>Ctrl+N</small></button><button onClick={() => openInput.current.click()}>{tr("打开")}<small>Ctrl+O</small></button>
        <button onClick={() => run(() => save(true))}>{tr('另存为…')}<small>Ctrl+Shift+S</small></button>
        <button onClick={() => setDialog({
            type: 'library'
          })}>{tr('项目库 / 最近项目…')}</button><hr />
        <button onClick={() => setDialog({
            type: 'screen'
          })}>{tr('新建屏幕')}</button><button onClick={() => setDialog({
            type: 'screen-edit'
          })}>{tr('屏幕属性')}</button>
        <button disabled={session.project.screens.length < 2} onClick={() => {
            if (window.confirm(tr('关闭当前屏幕？可用撤销恢复。'))) session.removeScreen(session.screen);
          }}>{tr('关闭屏幕')}</button><hr />
        <button onClick={() => setDialog({
            type: 'about'
          })}>{tr('关于 XStudio')}</button>
      <hr /><button onClick={() => setDialog({
            type: "settings"
          })}>{tr("设置")}</button><button onClick={() => {
            if (confirmReplace()) navigate("/content/playlists");
          }}>{tr("返回平台")}</button></Menu>
      <Menu label="编辑" icon={Pencil}><button disabled={!session.canUndo} onClick={() => session.undo()}>{tr('撤销')}<small>Ctrl+Z</small></button><button disabled={!session.canRedo} onClick={() => session.redo()}>{tr('重做')}<small>Ctrl+Y</small></button><hr /><button onClick={() => session.copy(!session.task)}>{tr('复制')}<small>Ctrl+C</small></button><button disabled={!session.canPaste} onClick={() => session.paste()}>{tr('粘贴')}<small>Ctrl+V</small></button><button onClick={rename}>{tr('重命名')}<small>F2</small></button><button onClick={remove}>{tr('删除')}<small>Delete</small></button><button onClick={() => session.selectAll()}>{tr('全选')}<small>Ctrl+A</small></button></Menu>
    </nav>
    <div className="ic-primary-actions">
      <Command icon={Sparkles} onClick={() => setXmateOpen(true)} title={tr('用自然语言创作原生节目')}>XMate</Command>
      <Menu label="导出" icon={Download}><button onClick={() => run(() => download('package'))}>{tr('导出 XStudio 项目包…')}</button><button onClick={() => run(() => download('json'))}>{tr('导出工程 JSON（不含素材）…')}</button><button disabled={!session.frame} onClick={() => run(() => download('png'))}>{tr('导出节目 PNG…')}</button><button disabled={busy} onClick={() => run(() => playbackExport())}>{tr('导出 JSON 播放包…')}</button></Menu>
      <Command icon={Play} className="primary" onClick={() => setDialog({
          type: 'preview'
        })} title="F5">{tr('预览')}</Command>
      <button className="ic-icon-button" type="button" title={tr('设置')} aria-label={tr('设置')} onClick={() => setDialog({
          type: 'settings'
        })}><Settings2 size={18} /></button>
      <button className="ic-icon-button ic-fullscreen" type="button" title={tr('全屏')} aria-label={tr('全屏')} onClick={() => run(async () => document.fullscreenElement ? document.exitFullscreen() : root.current.requestFullscreen())}><Maximize2 size={18} /></button>
    </div>
  </header>
  <div className="ic-work-area">
    <aside className={'ic-resources ic-pane' + (visibility.resourcesOverlay ? ' is-overlay' : '')} hidden={!visibility.resources} aria-label={tr('资源面板')} role={visibility.resources && visibility.resourcesOverlay ? 'dialog' : undefined} aria-modal={visibility.resources && visibility.resourcesOverlay ? true : undefined}>{visibility.resourcesOverlay && <div className="ic-panel-heading"><h2>{tr('资源面板')}</h2><button type="button" className="ic-icon-button" aria-label={tr('关闭侧栏')} title={tr('关闭侧栏')} onClick={() => setDrawer(null)}><X size={17} /></button></div>}
      <div className="ic-resource-tabs" role="tablist" aria-label={tr('资源面板')} onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 'programs' : event.key === 'End' ? 'media' : resourceTab === 'programs' ? 'media' : 'programs';
          setResourceTab(next);
          event.currentTarget.querySelector('[id="studio-tab-' + next + '"]')?.focus();
        }}>
        <button type="button" id="studio-tab-programs" role="tab" aria-selected={resourceTab === 'programs'} aria-controls="studio-panel-programs" tabIndex={resourceTab === 'programs' ? 0 : -1} className={resourceTab === 'programs' ? 'active' : ''} onClick={() => setResourceTab('programs')}><Layers size={17} />{tr('节目')}</button>
        <button type="button" id="studio-tab-media" role="tab" aria-selected={resourceTab === 'media'} aria-controls="studio-panel-media" tabIndex={resourceTab === 'media' ? 0 : -1} className={resourceTab === 'media' ? 'active' : ''} onClick={() => setResourceTab('media')}><ImageIcon size={17} />{tr('素材库')}</button>
      </div>
      <section className="ic-programs" id="studio-panel-programs" role="tabpanel" aria-labelledby="studio-tab-programs" hidden={resourceTab !== 'programs'}>
        <div className="ic-panel-heading"><h2>{tr('节目列表')}<span className="ic-count">{session.screen.frames.length}</span></h2><button className="ic-icon-button" type="button" title={tr('添加节目')} aria-label={tr('添加节目')} onClick={() => session.addFrame()}><Plus size={18} /></button></div>
        <div className="ic-tree-view-controls"><div className="ic-segmented" role="group" aria-label={tr('节目显示方式')}><button className="ic-icon-button" type="button" aria-pressed={treeTab === 'tree'} title={tr('树形')} aria-label={tr('树形')} onClick={() => setTreeTab('tree')}><Layers size={15} /></button><button className="ic-icon-button" type="button" aria-pressed={treeTab === 'list'} title={tr('列表')} aria-label={tr('列表')} onClick={() => setTreeTab('list')}><List size={15} /></button></div><button className="ic-icon-button" type="button" title={tr(expanded ? '折叠节目' : '展开节目')} aria-label={tr(expanded ? '折叠节目' : '展开节目')} onClick={() => setExpanded(value => !value)}><ChevronsDownUp size={16} /></button></div>
        <div className="ic-tree" role="tree" aria-label={tr("节目列表")} onKeyDown={event => {
            if (event.target.getAttribute('role') !== 'treeitem' || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const rows = [...event.currentTarget.querySelectorAll('[role=treeitem]')],
              index = rows.indexOf(event.target),
              next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
            rows[next]?.focus();
            rows[next]?.click();
          }}>{session.screen.frames.map((frame, index) => <div key={frame.id}>
          <div draggable className={`ic-tree-frame ${session.frame?.id === frame.id && !session.task ? 'selected' : ''}`} role="treeitem" aria-selected={session.frame?.id === frame.id && !session.task} onDragStart={() => {
                dragItem.current = frame;
              }} onDragOver={e => e.preventDefault()} onDrop={e => dropTree(e, frame)} onClick={() => session.selectFrame(frame)} onContextMenu={event => {
                session.selectFrame(frame);
                openContext(event);
              }} aria-level={1} title={frame.name} onDragEnd={() => {
                dragItem.current = null;
              }} onKeyDown={event => {
                if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) {
                  event.preventDefault();
                  session.selectFrame(frame);
                }
              }} aria-expanded={treeTab === 'tree' ? expanded : undefined} tabIndex={session.frame?.id === frame.id && (!session.task || !expanded || treeTab === 'list') ? 0 : -1}>
            <button title={tr(expanded ? '折叠节目' : '展开节目')} onClick={e => {
                  e.stopPropagation();
                  setExpanded(v => !v);
                }}>{expanded && treeTab === 'tree' ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button><input type="checkbox" aria-label={tr("启用 {name}", {
                  name: frame.name
                })} checked={frame.enabled} onClick={e => e.stopPropagation()} onChange={e => session.transact(tr('节目启用状态'), () => {
                  frame.enabled = e.target.checked;
                })} /><Table2 size={18} /><span>{treeTab === 'list' && `${index + 1}. `}{frame.name}</span>
          </div>
          {treeTab === 'tree' && expanded && frame.tasks.map(task => {
                const Icon = icons[task.kind] || FilePlus2;
                return <div role="treeitem" aria-selected={session.selection.some(t => t.id === task.id)} draggable tabIndex={session.task?.id === task.id ? 0 : -1} key={task.id} className={`ic-tree-task ${session.selection.some(t => t.id === task.id) ? 'selected' : ''}`} onClick={event => session.selectTask(task, event.ctrlKey || event.metaKey)} onKeyDown={event => {
                  if (['Enter', ' '].includes(event.key)) {
                    event.preventDefault();
                    session.selectTask(task, event.ctrlKey || event.metaKey);
                  }
                }} onDoubleClick={inspectSelection} onDragStart={e => {
                  e.stopPropagation();
                  dragItem.current = task;
                }} onDragOver={e => e.preventDefault()} onDrop={e => dropTree(e, frame, task)} onContextMenu={event => {
                  session.selectTask(task);
                  openContext(event);
                }} aria-level={2} title={task.name} onDragEnd={() => {
                  dragItem.current = null;
                }}><Icon size={19} /><span>{task.name}</span>{task.locked && <LockKeyhole size={12} />}</div>;
              })}
        </div>)}{!session.screen.frames.length && <p className="ic-empty">{tr("还没有节目")}<br /><button onClick={() => session.addFrame()}>{tr("添加节目")}</button></p>}</div>
        <div className="ic-resource-help"><span>{tr('拖动可调整节目和内容顺序')}</span><kbd>Ctrl</kbd><span>{tr('多选')}</span></div>
      </section>
      <div className="ic-media-panel" id="studio-panel-media" role="tabpanel" aria-labelledby="studio-tab-media" hidden={resourceTab !== 'media'}><WorkspaceMedia assets={assets} folder={mediaFolder} onFolderChange={setMediaFolder} selection={mediaSelection} onSelection={setMediaSelection} mode={mediaMode} onModeChange={setMediaMode} onImport={() => mediaInput.current.click()} onFolderImport={() => folderInput.current.click()} onAdd={paths => run(() => addMediaToTask(paths))} onFiles={files => run(() => importMedia(files))} resetKey={documentVersion.current} onDragStateChange={setDraggingMedia} /></div>
    </aside>
    <div className="ic-splitter" hidden={!visibility.resources || visibility.resourcesOverlay} role="separator" aria-label={tr('调整节目列表宽度')} aria-orientation="vertical" tabIndex={0} onPointerDown={event => resizePane(event, 'resourceWidth')} onKeyDown={event => {
        if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
          event.preventDefault();
          setSettings(value => ({
            ...value,
            resourceWidth: Math.max(200, Math.min(360, value.resourceWidth + (event.key === 'ArrowRight' ? 16 : -16)))
          }));
        }
      }} />
    <main className="ic-center" aria-label={tr('节目制作工作区')}>
      <div className="ic-screen-bar"><button className="ic-icon-button" type="button" title={tr(visibility.resources ? '隐藏资源面板' : '显示资源面板')} aria-label={tr(visibility.resources ? '隐藏资源面板' : '显示资源面板')} aria-pressed={visibility.resources} onClick={toggleResources}><PanelLeft size={18} /></button><nav className="ic-screen-tabs" aria-label={tr('屏幕')}>{session.project.screens.map(screen => <button type="button" className={screen.id === session.screen.id ? 'active' : ''} key={screen.id} onClick={() => {
              session.selectScreen(screen);
              setZoom(screenZooms.current.get(screen.id) ?? (screen.zoom || 0));
            }} onDoubleClick={() => setDialog({
              type: 'screen-edit'
            })}>{screen.name}</button>)}<button className="ic-icon-button" type="button" title={tr('新建屏幕')} aria-label={tr('新建屏幕')} onClick={() => setDialog({
              type: 'screen'
            })}><Plus size={16} /></button></nav><span className="ic-screen-dimensions">{session.screen.width} × {session.screen.height} px</span><button className="ic-icon-button" type="button" title={tr('屏幕属性')} aria-label={tr('屏幕属性')} onClick={() => setDialog({
            type: 'screen-edit'
          })}><Settings2 size={16} /></button><button className="ic-icon-button" type="button" title={tr(visibility.inspector ? '隐藏属性面板' : '显示属性面板')} aria-label={tr(visibility.inspector ? '隐藏属性面板' : '显示属性面板')} aria-pressed={visibility.inspector} onClick={toggleInspector}><PanelRight size={18} /></button></div>
      <div className="ic-content-toolbar"><div className="ic-command-row"><Menu label="添加内容" icon={Plus}>{Object.keys(icons).map(kind => {
                const ContentIcon = icons[kind];
                return <button key={kind} onClick={() => addTask(kind)}><ContentIcon size={17} />{tr(kindLabels[kind])}</button>;
              })}</Menu><span className="ic-toolbar-divider" /><Command icon={ImageIcon} onClick={() => {
              setResourceTab('media');
              setFocusMode(false);
              setSettings(value => ({
                ...value,
                resourcesOpen: true
              }));
              if (visibility.mobile) setDrawer('resources');
            }} title={tr('素材库')}>{tr('素材')}</Command><Command icon={Type} onClick={() => addTask('Text')}>{tr('文字')}</Command></div><div className="ic-command-row ic-arrange-actions"><Menu label="排列" icon={AlignCenter}>{[['左对齐', 'Left'], ['水平居中', 'Horizontal center'], ['右对齐', 'Right'], ['顶对齐', 'Top'], ['垂直居中', 'Vertical center'], ['底对齐', 'Bottom'], ['铺满屏幕', 'Full screen']].map(([label, command]) => <button key={command} disabled={!session.task} onClick={() => session.arrange(command)}>{tr(label)}</button>)}<hr />{[['置于顶层', 1, true], ['上移一层', 1, false], ['下移一层', -1, false], ['置于底层', -1, true]].map(([label, direction, extreme]) => <button key={label} disabled={!session.task} onClick={() => session.layer(direction, extreme)}>{tr(label)}</button>)}</Menu><button className="ic-icon-button" type="button" disabled={!session.task} title={tr('删除内容')} aria-label={tr('删除内容')} onClick={remove}><Trash2 size={17} /></button></div></div>
      <div className="ic-canvas-stage"><ICreateCanvas session={session} assets={assets} zoom={zoom} onZoom={changeViewZoom} onScaleChange={setDisplayScale} onContext={openContext} onEdit={inspectSelection} onFiles={files => run(() => importMedia(files, true))} onMediaPaths={paths => run(() => addMediaToTask(paths))} grid={settings.grid} led={settings.led} onStatus={setStatus} onEscape={() => {
            if (context) {
              setContext(null);
              return true;
            }
            if (drawer) {
              setDrawer(null);
              return true;
            }
            if (focusMode) {
              setFocusMode(false);
              return true;
            }
            return false;
          }} />{!session.frame && <div className="ic-stage-empty"><Layers size={32} /><strong>{tr('从一个节目开始创作')}</strong><p>{tr('添加节目后，导入素材或插入文字。')}</p><button className="primary" type="button" onClick={() => session.addFrame()}><Plus size={17} />{tr('添加节目')}</button></div>}</div>
      <div className="ic-view-toolbar"><span className="ic-stage-hint"><kbd>Space</kbd>{tr('拖动平移')}</span><div className="ic-zoom-controls"><button className="ic-icon-button" type="button" title={tr('缩小')} aria-label={tr('缩小')} onClick={() => stepViewZoom(-1)}><ZoomOut size={17} /></button><select aria-label={tr('画布缩放')} value={zoom} onChange={event => changeViewZoom(Number(event.target.value))}><option value={0}>{tr('适应')} · {zoomLabel(displayScale)}</option>{zoomSteps.map(value => <option key={value} value={value}>{zoomLabel(value)}</option>)}</select><button className="ic-icon-button" type="button" title={tr('放大')} aria-label={tr('放大')} onClick={() => stepViewZoom(1)}><ZoomIn size={17} /></button><button className="ic-icon-button" type="button" title={tr('适应画布') + ' · F'} aria-label={tr('适应画布')} onClick={() => changeViewZoom(0)}><Scan size={18} /></button></div><span className="ic-toolbar-divider" /><div className="ic-command-row"><button className="ic-icon-button" type="button" title={tr(settings.grid ? '隐藏像素网格' : '显示像素网格')} aria-label={tr('显示像素网格')} aria-pressed={settings.grid} onClick={() => setSettings(value => ({
              ...value,
              grid: !value.grid
            }))}><Grid3X3 size={17} /></button><button className="ic-icon-button" type="button" title={tr('LED 灯珠模拟')} aria-label={tr('LED 灯珠模拟')} aria-pressed={settings.led} onClick={() => setSettings(value => ({
              ...value,
              led: !value.led
            }))}><CircleDot size={17} /></button><button className="ic-icon-button" type="button" title={tr(focusMode ? '退出专注模式' : '专注画布')} aria-label={tr(focusMode ? '退出专注模式' : '专注画布')} aria-pressed={focusMode} onClick={() => setFocusMode(value => !value)}><Focus size={18} /></button></div></div>
    </main>
    <div className="ic-splitter" hidden={!visibility.inspector || visibility.inspectorOverlay} role="separator" aria-label={tr('调整属性面板宽度')} aria-orientation="vertical" tabIndex={0} onPointerDown={event => resizePane(event, 'inspectorWidth', true)} onKeyDown={event => {
        if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
          event.preventDefault();
          setSettings(value => ({
            ...value,
            inspectorWidth: Math.max(280, Math.min(440, value.inspectorWidth + (event.key === 'ArrowLeft' ? 16 : -16)))
          }));
        }
      }} />
    <aside ref={inspectorPanel} className={'ic-inspector-panel ic-pane' + (visibility.inspectorOverlay ? ' is-overlay' : '')} hidden={!visibility.inspector} aria-label={tr('属性面板')} role={visibility.inspector && visibility.inspectorOverlay ? 'dialog' : undefined} aria-modal={visibility.inspector && visibility.inspectorOverlay ? true : undefined}><header className="ic-panel-heading"><h2><SlidersHorizontal size={17} />{tr('属性')}</h2><button className="ic-icon-button" type="button" title={tr('隐藏属性面板')} aria-label={tr('隐藏属性面板')} onClick={toggleInspector}><PanelRight size={17} /></button></header><div className="ic-selection-context"><span className="ic-selection-type">{selectionType}</span><strong title={selectedObject?.name}>{selectedObject?.name}</strong></div><Inspector layout="sidebar" session={session} assets={assets} onImportFiles={(files, task, options) => run(() => importMedia(files, !options?.libraryOnly, task))} onStatus={setStatus} /></aside>
    {(visibility.resources && visibility.resourcesOverlay || visibility.inspector && visibility.inspectorOverlay) && <button className="ic-panel-scrim" type="button" title={tr('关闭侧栏')} aria-label={tr('关闭侧栏')} onClick={() => setDrawer(null)} hidden={draggingMedia} />}
  </div>
  <footer className="ic-status"><span role="status" title={tr(status)}>{tr(status)}</span><span>{tr("F5 预览 Ctrl+S 保存")}</span></footer>


{error && <div className="ic-error-notice" role="alert"><span>{tr(error)}</span><button aria-label={tr("关闭错误提示")} onClick={() => setError('')}><X size={16} /></button></div>}


<input hidden type="file" accept=".xstudio,.json" ref={openInput} onChange={e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      run(() => loadFile(file));
    }} />


<input hidden type="file" accept="image/*,video/*,.avi,.wmv,.mpg,.mpeg,.csv,.tsv,.rtf" multiple ref={mediaInput} onChange={e => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      run(() => importMedia(files));
    }} />


<input hidden type="file" multiple webkitdirectory="" ref={folderInput} onChange={e => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      run(() => importMedia(files));
    }} />


{nameDialog && <ScreenDialog screen={dialog.type === 'screen-edit' ? session.screen : null} onClose={() => setDialog(null)} onConfirm={values => run(() => {
      if (dialog.type === 'new') {
        replaceProject(LedProject.create(), new Map(), '未命名项目');
        session.transact(tr('屏幕设置'), () => Object.assign(session.screen, values));
      } else if (dialog.type === 'screen') session.addScreen(values.name, values.width, values.height);else session.transact(tr('屏幕属性'), () => Object.assign(session.screen, values));
      setDialog(null);
    })} />}


{dialog?.type === 'preview' && <Preview session={session} assets={assets} current={dialog.current} settings={settings} onClose={() => setDialog(null)} />}


{dialog?.type === 'text' && session.task && <TextEditDialog session={session} task={session.task} assets={assets} onClose={() => setDialog(null)} />}


{dialog?.type === 'export-report' && <Modal title={tr("离线导出报告")} onClose={() => setDialog(null)}><ul>{dialog.warnings.map((warning, index) => <li key={index}>{tr(warning)}</li>)}</ul></Modal>}


{dialog?.type === 'library' && <ProjectLibrary run={run} onClose={() => setDialog(null)} onOpen={async projectId => {
      if (!confirmReplace()) return;
      const saved = await loadProject(projectId);
      assertStudioAuth(editorAuth.current);
      if (saved.ownerTenantId && saved.ownerTenantId !== editorAuth.current.tenantId) { releaseAssets(saved.assets); throw new Error(tr('此本地工程属于另一个租户，请切换回原账号后打开。')); }
      const remote = saved.serverBindings?.[editorAuth.current.tenantId] || null;
      replaceProject(saved.project, saved.assets, saved.name, isRecoveryProjectId(projectId) ? null : projectId, remote, Boolean(remote && remote.syncedSaveToken === saved.saveToken));
      setLocalSaveToken(saved.saveToken || null);
      setDialog(null);
      setStatus(tr('项目已打开'));
    }} />}


{dialog?.type === 'settings' && <Modal title={tr('设置')} onClose={() => setDialog(null)}><div className="ic-settings"><label><input type="checkbox" checked={settings.grid} onChange={e => setSettings(v => ({
            ...v,
            grid: e.target.checked
          }))} />{tr("显示像素网格")}</label><label><input type="checkbox" checked={settings.led} onChange={e => setSettings(v => ({
            ...v,
            led: e.target.checked
          }))} />{tr("LED 灯珠模拟")}</label><button onClick={() => setSettings(defaultSettings)}>{tr("恢复面板默认布局")}</button><p>{tr("手动保存会将工程和全部素材写入服务器，并在本浏览器缓存。自动草稿仍在本浏览器。导出项目包可另存备份。")}</p></div></Modal>}


{dialog?.type === 'about' && <Modal title={tr("关于 XStudio")} onClose={() => setDialog(null)}><p>{tr("XStudio · 节目制作工作台")}</p><p>{tr("面向 LED 显示屏的多屏节目编排、专业画面编辑与播放预览。")}</p><p>{tr("工程与播放清单统一采用紧凑 JSON。")}</p></Modal>}


{context && <div className="ic-context" style={{
      left: context.x,
      top: context.y
    }} role="menu">{!session.task && session.frame && <><button onClick={() => {
          session.addFrame();
          setContext(null);
        }}>{tr("新建节目")}</button><button onClick={() => {
          session.transact(tr('节目启用状态'), () => {
            session.frame.enabled = !session.frame.enabled;
          });
          setContext(null);
        }}>{tr("启用 / 禁用")}</button></>}<button onClick={() => {
        session.sort(session.task || session.frame, -1);
        setContext(null);
      }}>{tr("上移")}</button><button onClick={() => {
        session.sort(session.task || session.frame, 1);
        setContext(null);
      }}>{tr("下移")}</button><Menu label="添加窗口">{Object.keys(icons).map(kind => <button key={kind} onClick={() => {
          addTask(kind, true);
          setContext(null);
        }}>{tr(kindLabels?.[kind] || kind)}</button>)}</Menu><button onClick={() => {
        session.copy(!session.task);
        setContext(null);
      }}>{tr("复制")}</button><button disabled={!session.canPaste} onClick={() => {
        session.paste();
        setContext(null);
      }}>{tr("粘贴")}</button><button onClick={() => {
        remove();
        setContext(null);
      }}>{tr("删除")}</button><hr />{[['置于顶层', 1, true], ['上移一层', 1, false], ['下移一层', -1, false], ['置于底层', -1, true]].map(([label, direction, extreme]) => <button key={tr(label)} onClick={() => {
        session.layer(direction, extreme);
        setContext(null);
      }}>{tr(label)}</button>)}<Menu label="位置与尺寸">{[['居中', 'Center'], ['水平居中', 'Horizontal center'], ['垂直居中', 'Vertical center'], ['左对齐', 'Left'], ['右对齐', 'Right'], ['顶对齐', 'Top'], ['底对齐', 'Bottom'], ['水平平铺', 'Tile horizontally'], ['垂直平铺', 'Tile vertically'], ['铺满屏幕', 'Full screen'], ...[1, 2, 3, 4].map(n => [tr("宽度 1/{n}", {
          n: n
        }), `Width 1/${n}`]), ...[1, 2, 3, 4].map(n => [tr("高度 1/{n}", {
          n: n
        }), `Height 1/${n}`])].map(([label, command]) => <button key={command} onClick={() => {
          session.arrange(command);
          setContext(null);
        }}>{tr(label)}</button>)}</Menu><button disabled={!session.task} onClick={() => {
        session.transact(tr('锁定窗口'), () => {
          session.task.locked = !session.task.locked;
        });
        setContext(null);
      }}>{tr("锁定 / 解锁")}</button><button onClick={() => {
        rename();
        setContext(null);
      }}>{tr("重命名")}</button><button onClick={() => {
        setDialog({
          type: 'preview',
          current: true
        });
        setContext(null);
      }}>{tr("预览当前节目")}</button></div>}
{xmateOpen && <AIChat studioMode isOpen={xmateOpen} onClose={() => setXmateOpen(false)} />}
</div>;
}

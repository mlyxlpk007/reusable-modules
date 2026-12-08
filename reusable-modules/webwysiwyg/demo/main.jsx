import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import XStudioEditor from '../src/pages/ICreateEditor.jsx';
import { listProjects, saveProject, importProjectPackage, releaseAssets } from '../src/components/icreate/storage.js';
import reference from '../examples/reference.xstudio?raw';
import { demoTenant } from './host.jsx';
import './styles.css';

const fixtureId = 'webwysiwyg-reference-v1';
const editorPath = '/content/studio';
const fixturePath = editorPath + '?projectId=' + fixtureId;
const params = new URLSearchParams(location.search);
const root = createRoot(document.getElementById('root'));

function LibraryEntry() {
  const navigate = useNavigate();
  return <main className="demo-status">
    <button onClick={() => navigate(fixturePath)}>Open WebWYSIWYG reference project</button>
  </main>;
}

async function start() {
  if (params.has('lang')) localStorage.setItem('app_language', params.get('lang') === 'zh-CN' ? 'zh-CN' : 'en-US');
  else if (!localStorage.getItem('app_language')) localStorage.setItem('app_language', 'en-US');
  const language = localStorage.getItem('app_language');
  document.documentElement.lang = language;
  if (!(await listProjects()).some(item => item.id === fixtureId)) {
    const { project, assets, name } = await importProjectPackage(reference);
    try { await saveProject({ id: fixtureId, name, project, assets, ownerTenantId: demoTenant }); }
    finally { releaseAssets(assets); }
  }
  const entry = params.get('new') === '1' ? editorPath + '?new=1' : fixturePath;
  root.render(<MemoryRouter initialEntries={[entry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Routes>
      <Route path={editorPath} element={<XStudioEditor />} />
      <Route path="*" element={<LibraryEntry />} />
    </Routes>
  </MemoryRouter>);
}

start().catch(error => root.render(<p className="demo-status" role="alert">{String(error?.message || error)}</p>));

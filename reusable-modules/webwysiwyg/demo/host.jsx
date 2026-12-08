import React from 'react';
import { Modal } from '../src/components/icreate/Dialogs.jsx';
import { getLanguage } from '../src/components/icreate/i18n.js';

export const demoTenant = 'webwysiwyg-demo';
const identity = Object.freeze({ tenantId: demoTenant, subject: 'local-demo' });
export const useI18n = () => ({ language: getLanguage() });
export const hasStudioHandoff = () => false;
export const captureStudioAuth = () => identity;
export const assertStudioAuth = snapshot => {
  if (snapshot !== identity) throw new Error('DEMO_IDENTITY_CHANGED');
  return identity;
};

const offline = async () => {
  throw new Error(getLanguage() === 'en-US' ? 'This demo uses local project storage.' : '此演示使用浏览器本地工程存储。');
};
export const currentStudioTenant = () => demoTenant;
export const serverProjects = { list: async () => [], load: offline, save: offline };

export default function DemoAssistant({ onClose }) {
  return <Modal title="XMate" onClose={onClose}>
    <p>{getLanguage() === 'en-US' ? 'AI requests require a host integration.' : '智能创作需接入宿主服务。'}</p>
  </Modal>;
}

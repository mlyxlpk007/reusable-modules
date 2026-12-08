import api from '@/lib/api';
import { createServerProjectClient } from './serverProjectClient.js';
import { captureStudioAuth, assertStudioAuth } from './authSession.js';

export const serverProjects = createServerProjectClient(api, { captureAuth: captureStudioAuth, assertAuth: assertStudioAuth });
export const currentStudioTenant = () => localStorage.getItem('tenantId') || '';

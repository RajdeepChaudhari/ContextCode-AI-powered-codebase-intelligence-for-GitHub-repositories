import { api } from './client.js';

const data = (p) => p.then((r) => r.data);

export const authApi = {
  me: () => data(api.get('/auth/me')),
  login: (body) => data(api.post('/auth/login', body)),
  register: (body) => data(api.post('/auth/register', body)),
  logout: () => api.post('/auth/logout'),
  updateProfile: (body) => data(api.patch('/auth/me', body)),
  changePassword: (body) => data(api.post('/auth/password', body)),
  revokeSessions: () => data(api.post('/auth/sessions/revoke')),
  deleteAccount: (password) => api.delete('/auth/me', { data: { password } }),
};

export const githubApi = {
  status: () => data(api.get('/github/status')),
  repositories: (params) => data(api.get('/github/repositories', { params })),
  disconnect: (accountId) => api.delete(`/github/accounts/${accountId}`),
  // Top-level navigation (not XHR): the server redirects to GitHub.
  connectUrl: '/api/github/connect',
};

export const repositoriesApi = {
  list: () => data(api.get('/repositories')),
  get: (id) => data(api.get(`/repositories/${id}`)),
  import: (body) => data(api.post('/repositories', body)),
  remove: (id) => api.delete(`/repositories/${id}`),
  analytics: (id) => data(api.get(`/repositories/${id}/analytics`)),
  syncStatus: (id) => data(api.get(`/repositories/${id}/sync-status`)),
};

export const usageApi = {
  get: (days = 30) => data(api.get('/usage', { params: { days } })),
};

export const systemApi = {
  status: () => data(api.get('/system/status')),
};

export const dashboardApi = {
  get: () => data(api.get('/dashboard')),
};

export const indexingApi = {
  start: (id) => data(api.post(`/repositories/${id}/index`)),
  status: (id) => data(api.get(`/repositories/${id}/index-status`)),
  files: (id) => data(api.get(`/repositories/${id}/files`)),
  // Same-origin SSE: the session cookie authenticates the EventSource.
  eventsUrl: (id) => `/api/repositories/${id}/index-events`,
};

export const chatApi = {
  conversations: (repoId) => data(api.get(`/repositories/${repoId}/conversations`)),
  create: (repoId, body = {}) => data(api.post(`/repositories/${repoId}/conversations`, body)),
  get: (id) => data(api.get(`/conversations/${id}`)),
  rename: (id, title) => data(api.patch(`/conversations/${id}`, { title })),
  remove: (id) => api.delete(`/conversations/${id}`),
  // POST that answers with an SSE stream (see api/sse.js).
  messagesUrl: (id) => `/api/conversations/${id}/messages`,
};

export const workspaceApi = {
  file: (repoId, fileId) => data(api.get(`/repositories/${repoId}/files/${fileId}`)),
  related: (repoId, fileId) => data(api.get(`/repositories/${repoId}/files/${fileId}/related`)),
  search: (repoId, q, limit = 10) => data(api.get(`/repositories/${repoId}/search`, { params: { q, limit } })),
};

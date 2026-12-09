import axios from 'axios';

export const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  timeout: 30_000,
});

/** Normalises any axios error into { status, code, message }. */
export function apiError(err) {
  const status = err?.response?.status ?? 0;
  const body = err?.response?.data?.error;
  return {
    status,
    code: body?.code ?? (status ? 'HTTP_ERROR' : 'NETWORK_ERROR'),
    message: body?.message ?? (status ? 'Request failed' : 'Cannot reach the ContextCode server'),
    details: body?.details,
  };
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => {
  onUnauthorized = fn;
};
/** For requests made outside axios (streaming fetch). */
export const notifyUnauthorized = () => onUnauthorized();

api.interceptors.response.use(
  (res) => res,
  (err) => {
    // A 401 on any call other than the session probe means the session expired.
    if (err?.response?.status === 401 && !err.config?.url?.startsWith('/auth/')) onUnauthorized();
    return Promise.reject(err);
  },
);

import { notifyUnauthorized } from './client.js';

/** Parses one SSE frame ("event: x\ndata: {...}") and hands it to onEvent. Comments (": ping") are ignored. */
function dispatch(frame, onEvent) {
  let event = 'message';
  const data = [];
  for (const line of frame.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (data.length) onEvent(event, JSON.parse(data.join('\n')));
}

/**
 * POSTs JSON and consumes a Server-Sent Events response (EventSource cannot POST).
 * Errors returned before the stream starts are thrown in the same shape as apiError():
 * { status, code, message, details }. Aborting `signal` closes the connection, which the
 * server treats as a client disconnect.
 */
export async function postEventStream(url, body, { signal, onEvent }) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw Object.assign(new Error('Cannot reach the ContextCode server'), { status: 0, code: 'NETWORK_ERROR' });
  }

  if (!res.ok || !String(res.headers.get('content-type')).startsWith('text/event-stream')) {
    let payload = null;
    try {
      payload = await res.json();
    } catch {
      /* non-JSON error body */
    }
    if (res.status === 401) notifyUnauthorized();
    const e = payload?.error;
    throw Object.assign(new Error(e?.message ?? 'Request failed'), { status: res.status, code: e?.code ?? 'HTTP_ERROR', details: e?.details });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let idx;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const frame = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      dispatch(frame, onEvent);
    }
  }
  if (buffer.trim()) dispatch(buffer, onEvent);
}

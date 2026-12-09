import { useEffect, useState } from 'react';
import { indexingApi } from '../api/endpoints.js';

/**
 * Live indexing state for a repository via Server-Sent Events.
 * The server sends a DB snapshot on (re)connect, then every progress update.
 * @returns {{ repository: object|null, job: object|null, connected: boolean }}
 */
export function useIndexingProgress(repositoryId) {
  const [state, setState] = useState({ repository: null, job: null, connected: false });

  useEffect(() => {
    if (!repositoryId || typeof EventSource === 'undefined') return undefined;
    const source = new EventSource(indexingApi.eventsUrl(repositoryId));
    const onData = (e) => {
      try {
        const payload = JSON.parse(e.data);
        setState({ repository: payload.repository, job: payload.job, connected: true });
      } catch {
        /* ignore malformed frames */
      }
    };
    source.addEventListener('snapshot', onData);
    source.addEventListener('progress', onData);
    source.onerror = () => setState((s) => ({ ...s, connected: false })); // EventSource retries on its own
    return () => source.close();
  }, [repositoryId]);

  return state;
}

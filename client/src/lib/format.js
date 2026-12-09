const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const UNITS = [
  ['year', 31536e6],
  ['month', 2592e6],
  ['week', 6048e5],
  ['day', 864e5],
  ['hour', 36e5],
  ['minute', 6e4],
];

export function timeAgo(date) {
  if (!date) return '—';
  const diff = new Date(date).getTime() - Date.now();
  for (const [unit, ms] of UNITS) {
    if (Math.abs(diff) >= ms) return rtf.format(Math.round(diff / ms), unit);
  }
  return 'just now';
}

export const formatNumber = (n) => new Intl.NumberFormat('en', { notation: n >= 10_000 ? 'compact' : 'standard' }).format(n ?? 0);

export function formatSize(kb) {
  if (kb == null) return '—';
  if (kb < 1024) return `${kb} KB`;
  return `${(kb / 1024).toFixed(kb < 10 * 1024 ? 1 : 0)} MB`;
}

// GitHub linguist-ish colours for the languages we index.
export const LANGUAGE_COLORS = {
  JavaScript: '#f1e05a',
  TypeScript: '#3178c6',
  Python: '#3572A5',
  Java: '#b07219',
  Go: '#00ADD8',
  PHP: '#4F5D95',
  HTML: '#e34c26',
  CSS: '#663399',
  JSON: '#8b93a7',
  Markdown: '#6e8bff',
  SQL: '#e38c00',
};

export function formatBytes(bytes) {
  if (bytes == null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export function formatDuration(ms) {
  if (ms == null) return '—';
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  return `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`;
}

/** US dollars with enough precision for fractions of a cent. */
export function formatUsd(v) {
  if (v == null) return '—';
  if (v === 0) return '$0.00';
  if (v < 1) return `$${v.toFixed(4)}`;
  return new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }).format(v);
}

export const languageColor = (lang) => LANGUAGE_COLORS[lang] ?? '#5b6478';

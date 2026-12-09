import { useState } from 'react';
import { Link } from 'react-router';
import { Activity, Info } from 'lucide-react';
import clsx from 'clsx';
import { PageHeader } from '../components/layout/AppShell.jsx';
import { Badge, Card, CardHeader, EmptyState, Skeleton } from '../components/ui/index.js';
import { usageApi } from '../api/endpoints.js';
import { useAsync } from '../hooks/useAsync.js';
import { formatNumber, formatUsd, timeAgo } from '../lib/format.js';

const RANGES = [7, 30, 90];
const OPERATIONS = { index: 'Indexing', chat: 'Chat', search: 'Code search' };

function Stat({ label, value, hint }) {
  return (
    <Card className="px-4 py-3.5">
      <p className="label">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums tracking-tight">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-fg-faint">{hint}</p>}
    </Card>
  );
}

/** Daily token volume, one stacked column per day (generation on top of embedding). */
function DailyChart({ daily, days }) {
  const byDay = new Map();
  for (const d of daily) {
    const row = byDay.get(d.day) ?? { EMBEDDING: 0, GENERATION: 0 };
    row[d.kind] += d.tokens;
    byDay.set(d.day, row);
  }
  const today = new Date();
  const series = Array.from({ length: days }, (_, i) => {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - (days - 1 - i)));
    const key = date.toISOString().slice(0, 10);
    return { key, ...(byDay.get(key) ?? { EMBEDDING: 0, GENERATION: 0 }) };
  });
  const max = Math.max(...series.map((s) => s.EMBEDDING + s.GENERATION), 1);

  return (
    <div>
      <div className="flex h-36 items-end gap-px" role="img" aria-label={`Tokens per day over the last ${days} days`}>
        {series.map((s) => {
          const total = s.EMBEDDING + s.GENERATION;
          return (
            <div key={s.key} className="group relative flex h-full flex-1 flex-col justify-end" title={`${s.key}: ${formatNumber(s.GENERATION)} generation, ${formatNumber(s.EMBEDDING)} embedding tokens`}>
              <div className="rounded-t-sm bg-accent" style={{ height: `${(s.GENERATION / max) * 100}%` }} />
              <div className={clsx('bg-ok/60', !s.GENERATION && 'rounded-t-sm')} style={{ height: `${(s.EMBEDDING / max) * 100}%` }} />
              {!total && <div className="h-px bg-line" />}
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex justify-between text-[10.5px] text-fg-faint">
        <span>{series[0].key}</span>
        <span className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-sm bg-accent" /> Generation
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-sm bg-ok/60" /> Embedding
          </span>
        </span>
        <span>{series.at(-1).key}</span>
      </div>
    </div>
  );
}

export default function UsagePage() {
  const [days, setDays] = useState(30);
  const { data, loading, error } = useAsync(() => usageApi.get(days), [days]);

  return (
    <>
      <PageHeader
        title="AI usage"
        description="Every embedding and generation request ContextCode made to the AI provider for your account."
        actions={
          <div className="flex rounded-lg border border-line bg-ink-900 p-0.5" role="group" aria-label="Time range">
            {RANGES.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={days === d}
                onClick={() => setDays(d)}
                className={clsx('rounded-md px-2.5 py-1 text-xs', days === d ? 'bg-ink-800 text-fg' : 'text-fg-muted hover:text-fg')}
              >
                {d} days
              </button>
            ))}
          </div>
        }
      />
      <div className="space-y-6 px-6 py-6 lg:px-8">
        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-24 rounded-xl" />
            ))}
          </div>
        ) : error ? (
          <EmptyState title="Could not load usage" description={error.message} />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Generation requests" value={formatNumber(data.totals.generationRequests)} hint="Chat answers" />
              <Stat label="Embedding requests" value={formatNumber(data.totals.embeddingRequests)} hint="Indexing, questions and search" />
              <Stat label="Tokens" value={formatNumber(data.totals.inputTokens + data.totals.outputTokens)} hint={`${formatNumber(data.totals.inputTokens)} in · ${formatNumber(data.totals.outputTokens)} out`} />
              <Stat
                label="Estimated cost"
                value={data.pricingConfigured ? formatUsd(data.totals.estimatedCostUsd) : 'Not priced'}
                hint={!data.pricingConfigured ? 'Set AI_PRICING on the server' : data.totals.costIncomplete ? 'Some models have no configured price' : 'From configured prices'}
              />
            </div>

            {!data.pricingConfigured && (
              <p className="flex items-start gap-2 rounded-lg border border-line bg-ink-900 px-4 py-3 text-xs text-fg-muted">
                <Info className="mt-px size-3.5 shrink-0 text-accent" />
                <span>
                  Costs are estimated only from prices you configure, because provider prices change. Set <code className="font-mono text-fg">AI_PRICING</code> in{' '}
                  <code className="font-mono text-fg">server/.env</code> to USD per million tokens, for example{' '}
                  <code className="font-mono text-fg">{'{"gemini-3.8-flash":{"input":0.3,"output":2.5}}'}</code>, using the current prices from your Google AI pricing page.
                </span>
              </p>
            )}

            {data.models.length === 0 ? (
              <Card>
                <EmptyState
                  icon={Activity}
                  title="No AI requests yet"
                  description={`Nothing was sent to the AI provider in the last ${days} days. Index a repository or ask a question to see usage here.`}
                  action={
                    <Link to="/repositories" className="text-sm text-accent hover:text-accent-strong">
                      Go to repositories
                    </Link>
                  }
                />
              </Card>
            ) : (
              <>
                <Card>
                  <CardHeader title="Tokens per day" description="UTC days" />
                  <div className="p-5">
                    <DailyChart daily={data.daily} days={days} />
                  </div>
                </Card>

                <Card>
                  <CardHeader title="By model and operation" />
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[620px] text-xs">
                      <thead className="text-left text-fg-faint">
                        <tr className="border-b border-line">
                          <th className="px-5 py-2 font-medium">Model</th>
                          <th className="px-2 py-2 font-medium">Kind</th>
                          <th className="px-2 py-2 font-medium">Operation</th>
                          <th className="px-2 py-2 text-right font-medium">Requests</th>
                          <th className="px-2 py-2 text-right font-medium">Input tokens</th>
                          <th className="px-2 py-2 text-right font-medium">Output tokens</th>
                          <th className="px-5 py-2 text-right font-medium">Est. cost</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.models.map((m) => (
                          <tr key={`${m.kind}-${m.model}-${m.operation}`} className="border-b border-line/60 last:border-0">
                            <td className="px-5 py-2 font-mono text-fg">{m.model}</td>
                            <td className="px-2 py-2">
                              <Badge tone={m.kind === 'GENERATION' ? 'accent' : 'ok'}>{m.kind === 'GENERATION' ? 'Generation' : 'Embedding'}</Badge>
                            </td>
                            <td className="px-2 py-2 text-fg-muted">{OPERATIONS[m.operation] ?? m.operation}</td>
                            <td className="px-2 py-2 text-right tabular-nums">{formatNumber(m.requests)}</td>
                            <td className="px-2 py-2 text-right tabular-nums">{formatNumber(m.inputTokens)}</td>
                            <td className="px-2 py-2 text-right tabular-nums">{formatNumber(m.outputTokens)}</td>
                            <td className="px-5 py-2 text-right tabular-nums">{formatUsd(m.estimatedCostUsd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="border-t border-line px-5 py-2.5 text-[11px] text-fg-faint">
                    Generation tokens are reported by the provider. Embedding tokens are estimated from text length (about 4 characters per token), because the embedding API does not report them.
                  </p>
                </Card>

                <Card>
                  <CardHeader title="Recent requests" description="The latest 25" />
                  <ul className="divide-y divide-line/60">
                    {data.recent.map((e) => (
                      <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-xs">
                        <Badge tone={e.kind === 'GENERATION' ? 'accent' : 'ok'}>{e.kind === 'GENERATION' ? 'Generation' : 'Embedding'}</Badge>
                        <span className="text-fg-muted">{OPERATIONS[e.operation] ?? e.operation}</span>
                        {e.repository && <span className="font-mono text-fg-faint">{e.repository.fullName}</span>}
                        <span className="ml-auto tabular-nums text-fg-muted">
                          {formatNumber(e.inputTokens + e.outputTokens)} tokens{e.tokensEstimated && ' (est.)'}
                          {e.requests > 1 && ` · ${e.requests} requests`}
                        </span>
                        <span className="w-24 text-right text-fg-faint">{timeAgo(e.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

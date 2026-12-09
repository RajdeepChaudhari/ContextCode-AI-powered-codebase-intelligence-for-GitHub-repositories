import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { logger } from '../../lib/logger.js';

/**
 * Model prices are configuration, not code: they change and differ per account/tier.
 * AI_PRICING is JSON of USD per 1M tokens, e.g.
 *   {"gemini-3.8-flash":{"input":0.30,"output":2.50},"gemini-embedding-2":{"input":0.15}}
 * Models without a configured price get estimatedCostUsd = null ("not configured").
 */
const priceSchema = z.record(z.string(), z.object({ input: z.number().min(0).default(0), output: z.number().min(0).default(0) }));

function loadPricing(raw = process.env.AI_PRICING) {
  if (!raw?.trim()) return {};
  try {
    return priceSchema.parse(JSON.parse(raw));
  } catch (err) {
    logger.warn({ err: err.message }, 'AI_PRICING is not valid JSON of {model: {input, output}}; cost estimates disabled');
    return {};
  }
}

let pricing = loadPricing();
/** Test hook. */
export const setPricing = (p) => {
  pricing = p ?? loadPricing();
};
export const pricingConfigured = () => Object.keys(pricing).length > 0;
export const pricingTable = () => pricing;

/** Rough token estimate for providers that report none (≈4 characters per token for code/English). */
export const estimateTokens = (chars) => Math.ceil(chars / 4);

export function estimateCost(model, inputTokens, outputTokens) {
  const price = pricing[model] ?? pricing[model.replace(/^models\//, '')];
  if (!price) return null;
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

/**
 * Records one usage event. Never throws: usage accounting must not break indexing or chat.
 * @param ctx { userId, repositoryId?, operation }  (no ctx → nothing recorded)
 */
export async function recordUsage(ctx, { kind, model, requests = 1, inputTokens = 0, outputTokens = 0, tokensEstimated = false }) {
  if (!ctx?.userId) return;
  try {
    await prisma.aiUsageEvent.create({
      data: {
        userId: ctx.userId,
        repositoryId: ctx.repositoryId ?? null,
        operation: ctx.operation,
        kind,
        model,
        requests,
        inputTokens,
        outputTokens,
        tokensEstimated,
        estimatedCostUsd: estimateCost(model, inputTokens, outputTokens),
      },
    });
  } catch (err) {
    logger.warn({ err: err.message, kind, model }, 'Could not record AI usage');
  }
}

/** Usage summary for one user over the last `days` days: totals, per model, per day, recent events. */
export async function getUsage(userId, { days = 30 } = {}) {
  const since = new Date(Date.now() - days * 864e5);
  const where = { userId, createdAt: { gte: since } };
  const [byModel, recent, daily] = await Promise.all([
    prisma.aiUsageEvent.groupBy({
      by: ['kind', 'model', 'operation'],
      where,
      _sum: { requests: true, inputTokens: true, outputTokens: true, estimatedCostUsd: true },
      _count: { _all: true },
    }),
    prisma.aiUsageEvent.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 25,
      include: { repository: { select: { id: true, fullName: true } } },
    }),
    prisma.$queryRaw`
      SELECT to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') AS day, "kind"::text AS kind,
             SUM("requests")::int AS requests, SUM("inputTokens" + "outputTokens")::int AS tokens
      FROM "AiUsageEvent" WHERE "userId" = ${userId} AND "createdAt" >= ${since}
      GROUP BY 1, 2 ORDER BY 1`,
  ]);

  const models = byModel.map((g) => ({
    kind: g.kind,
    model: g.model,
    operation: g.operation,
    requests: g._sum.requests ?? 0,
    inputTokens: g._sum.inputTokens ?? 0,
    outputTokens: g._sum.outputTokens ?? 0,
    estimatedCostUsd: pricing[g.model] ? (g._sum.estimatedCostUsd ?? 0) : null,
  }));
  const sum = (kind, key) => models.filter((m) => !kind || m.kind === kind).reduce((a, m) => a + m[key], 0);
  const costs = models.map((m) => m.estimatedCostUsd).filter((c) => c != null);

  return {
    days,
    since,
    pricingConfigured: pricingConfigured(),
    totals: {
      embeddingRequests: sum('EMBEDDING', 'requests'),
      generationRequests: sum('GENERATION', 'requests'),
      inputTokens: sum(null, 'inputTokens'),
      outputTokens: sum(null, 'outputTokens'),
      estimatedCostUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
      costIncomplete: costs.length < models.length,
    },
    models: models.sort((a, b) => b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens)),
    daily: daily.map((d) => ({ day: d.day, kind: d.kind, requests: Number(d.requests), tokens: Number(d.tokens) })),
    recent: recent.map((e) => ({
      id: e.id,
      kind: e.kind,
      operation: e.operation,
      model: e.model,
      requests: e.requests,
      inputTokens: e.inputTokens,
      outputTokens: e.outputTokens,
      tokensEstimated: e.tokensEstimated,
      estimatedCostUsd: e.estimatedCostUsd,
      repository: e.repository,
      createdAt: e.createdAt,
    })),
  };
}

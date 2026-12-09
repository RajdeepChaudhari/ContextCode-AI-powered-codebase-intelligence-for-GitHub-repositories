import { badRequest } from '../lib/errors.js';

/**
 * Validates and replaces req[source] with the parsed (typed, stripped) value.
 * Express 5 makes req.query a getter, so parsed query lives on req.validatedQuery.
 */
export const validate = (schema, source = 'body') => (req, _res, next) => {
  const result = schema.safeParse(req[source] ?? {});
  if (!result.success) {
    const details = result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    throw badRequest(details[0]?.message || 'Invalid request', details);
  }
  if (source === 'query') req.validatedQuery = result.data;
  else req[source] = result.data;
  next();
};

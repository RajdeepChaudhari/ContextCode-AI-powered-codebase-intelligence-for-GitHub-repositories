export class AppError extends Error {
  constructor(status, message, { code, details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (msg, details) => new AppError(400, msg, { code: 'BAD_REQUEST', details });
export const unauthorized = (msg = 'Authentication required') => new AppError(401, msg, { code: 'UNAUTHORIZED' });
export const forbidden = (msg = 'Forbidden') => new AppError(403, msg, { code: 'FORBIDDEN' });
export const notFound = (msg = 'Not found') => new AppError(404, msg, { code: 'NOT_FOUND' });
export const conflict = (msg) => new AppError(409, msg, { code: 'CONFLICT' });
export const unavailable = (msg, code = 'UNAVAILABLE') => new AppError(503, msg, { code });

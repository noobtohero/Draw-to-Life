export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function notFound(message = 'Not found') {
  return new HttpError(404, 'NOT_FOUND', message);
}

export function badRequest(code, message, details) {
  return new HttpError(400, code, message, details);
}

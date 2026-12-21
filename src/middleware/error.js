export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

export function notFoundHandler(req, res, next) {
  next(new HttpError(404, 'not_found', `No route matches ${req.method} ${req.path}`));
}

// Internal failures must not leak stack traces or database details to the
// browser, so unexpected errors are reported with a generic message while the
// real cause stays in the server log.
export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    next(error);
    return;
  }

  // Multer rejects uploads that break the configured limits; those are client
  // errors, not server failures.
  if (error?.name === 'MulterError') {
    const tooLarge = error.code === 'LIMIT_FILE_SIZE';
    res.status(tooLarge ? 413 : 400).json({
      error: {
        code: tooLarge ? 'upload_too_large' : 'upload_rejected',
        message: tooLarge ? 'The uploaded file is too large.' : 'The upload could not be accepted.',
      },
    });
    return;
  }

  const status = Number.isInteger(error?.status) ? error.status : 500;
  if (status >= 500) {
    console.error(`Request failed: ${req.method} ${req.originalUrl}`, error);
  }
  res.status(status).json({
    error: {
      code: error?.code ?? 'internal_error',
      message: status >= 500 ? 'Unexpected server error' : error.message,
    },
  });
}

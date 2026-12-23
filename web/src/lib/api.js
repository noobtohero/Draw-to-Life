export class ApiError extends Error {
  constructor(message, { code = 'REQUEST_FAILED', status = 0, details = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

async function toApiError(response) {
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // non-JSON error body
  }
  const error = payload?.error;
  return new ApiError(error?.message || `Request failed (${response.status})`, {
    code: error?.code || 'REQUEST_FAILED',
    status: response.status,
    details: error?.details ?? null,
  });
}

export async function apiRequest(path, { method = 'GET', body, headers = {}, signal } = {}) {
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const init = { method, headers: { Accept: 'application/json', ...headers }, signal };
  if (body !== undefined) {
    if (isFormData) {
      init.body = body;
    } else {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  let response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new ApiError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง', { code: 'NETWORK_ERROR' });
  }
  if (!response.ok) throw await toApiError(response);
  if (response.status === 204) return null;
  return response.json();
}

export const api = {
  health: () => apiRequest('/api/health'),
  recent: (limit) => apiRequest(`/api/characters/recent?limit=${encodeURIComponent(limit)}`),
  card: (id) => apiRequest(`/api/cards/${encodeURIComponent(id)}`),
  marker: (markerId) => apiRequest(`/api/markers/${encodeURIComponent(markerId)}`),
  uploadImage: (file) => {
    const form = new FormData();
    form.append('image', file, file.name || 'drawing.png');
    return apiRequest('/api/uploads', { method: 'POST', body: form });
  },
  startCutout: (uploadId) => apiRequest(`/api/uploads/${encodeURIComponent(uploadId)}/cutout`, { method: 'POST' }),
  startRedraw: (uploadId) => apiRequest(`/api/uploads/${encodeURIComponent(uploadId)}/redraw`, { method: 'POST' }),
  job: (jobId) => apiRequest(`/api/jobs/${encodeURIComponent(jobId)}`),
  createCard: (payload) => apiRequest('/api/cards', { method: 'POST', body: payload }),
};

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function waitForJob(jobId, { onUpdate, signal, intervalMs = 900, timeoutMs = 240_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const job = await api.job(jobId);
    onUpdate?.(job);
    if (job.status === 'done' || job.status === 'failed') return job;
    if (Date.now() > deadline) {
      throw new ApiError('ใช้เวลาประมวลผลนานเกินไป กรุณาลองใหม่อีกครั้ง', { code: 'JOB_TIMEOUT' });
    }
    await sleep(intervalMs, signal);
  }
}

export const THEME_META = {
  ember: { label: 'EMBER', thai: 'เพลิงพิภพ', swatch: 'from-orange-400 via-red-500 to-rose-700', accent: '#ffb347' },
  tide: { label: 'TIDE', thai: 'วารีนิรันดร์', swatch: 'from-cyan-300 via-blue-500 to-indigo-800', accent: '#7dd3fc' },
  verdant: { label: 'VERDANT', thai: 'พงไพรนิรันดร์', swatch: 'from-lime-300 via-emerald-500 to-green-800', accent: '#86efac' },
  void: { label: 'VOID', thai: 'อเวจีดารา', swatch: 'from-fuchsia-300 via-purple-500 to-violet-900', accent: '#d8b4fe' },
};

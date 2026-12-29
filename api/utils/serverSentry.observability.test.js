import { describe, it, expect, vi } from 'vitest';
import { withApiObservability } from './serverSentry.js';

function makeRes() {
  return {
    headersSent: false,
    statusCode: 0,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.headersSent = true;
      this.body = payload;
      return this;
    },
  };
}

describe('withApiObservability', () => {
  it('passes through normal handler responses', async () => {
    const wrapped = withApiObservability('api.test', async (_req, res) => {
      return res.status(200).json({ ok: true });
    });

    const res = makeRes();
    await wrapped({ method: 'GET', url: '/api/test' }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('captures unhandled errors and returns a safe 500 JSON payload', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const wrapped = withApiObservability('api.boom', async () => {
      throw new Error('database exploded');
    });

    const res = makeRes();
    await wrapped({ method: 'POST', url: '/api/boom?secret=1' }, res);

    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ success: false, error: 'Internal server error' });
    expect(errorSpy).toHaveBeenCalledWith(
      '[server-sentry]',
      expect.stringContaining('"tag":"api.boom"')
    );
    // Query string should be stripped from logged URL
    expect(errorSpy).not.toHaveBeenCalledWith(
      '[server-sentry]',
      expect.stringContaining('secret=1')
    );
    errorSpy.mockRestore();
  });
});

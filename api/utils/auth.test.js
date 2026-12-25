import { describe, it, expect, vi, beforeEach } from 'vitest';

const getUserMock = vi.fn();

vi.mock('./supabaseAdmin.js', () => ({
  getSupabaseAdmin: () => ({
    auth: {
      getUser: getUserMock,
    },
  }),
}));

import { requireAuth } from './auth.js';

function mockRes() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

describe('requireAuth', () => {
  beforeEach(() => {
    getUserMock.mockReset();
  });

  it('returns 401 and null when Authorization header is missing', async () => {
    const res = mockRes();
    const user = await requireAuth({ headers: {} }, res);
    expect(user).toBeNull();
    expect(res.statusCode).toBe(401);
    expect(getUserMock).not.toHaveBeenCalled();
  });

  it('returns 401 and null when Authorization scheme is not Bearer', async () => {
    const res = mockRes();
    const user = await requireAuth({ headers: { authorization: 'Basic abc123' } }, res);
    expect(user).toBeNull();
    expect(res.statusCode).toBe(401);
    expect(getUserMock).not.toHaveBeenCalled();
  });

  it('returns 401 and null when Supabase rejects the token', async () => {
    getUserMock.mockResolvedValueOnce({ data: { user: null }, error: { message: 'expired' } });
    const res = mockRes();
    const user = await requireAuth({ headers: { authorization: 'Bearer bad-jwt' } }, res);
    expect(user).toBeNull();
    expect(res.statusCode).toBe(401);
    expect(getUserMock).toHaveBeenCalledWith('bad-jwt');
  });

  it('returns verified user when Supabase validates the token', async () => {
    const expectedUser = { id: 'user-123', email: 'rider@example.com' };
    getUserMock.mockResolvedValueOnce({ data: { user: expectedUser }, error: null });
    const res = mockRes();
    const user = await requireAuth({ headers: { authorization: 'Bearer good-jwt' } }, res);
    expect(user).toEqual(expectedUser);
    expect(res.statusCode).toBeNull();
  });
});

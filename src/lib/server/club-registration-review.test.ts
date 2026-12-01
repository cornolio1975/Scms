import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { sendMailMock, createTransportMock } = vi.hoisted(() => {
  const sendMailMock = vi.fn();
  const createTransportMock = vi.fn(() => ({ sendMail: sendMailMock }));
  return { sendMailMock, createTransportMock };
});

vi.mock('nodemailer', () => ({
  default: { createTransport: createTransportMock },
  createTransport: createTransportMock,
}));

import { reviewClubRegistration } from './club-registration-review';

function makeSupabaseAdminMock(opts: { rpcResult: string; email?: string; claimFound?: boolean }) {
  const eqClaimedAt = vi.fn().mockResolvedValue({ error: null });
  const eqIdRelease = vi.fn(() => ({ eq: eqClaimedAt }));
  const selectMaybeSingle = vi.fn().mockResolvedValue({
    data: opts.claimFound === false ? null : { user_id: 'user-123' },
    error: null,
  });
  const selectChain = vi.fn(() => ({ maybeSingle: selectMaybeSingle }));
  const orChain = vi.fn(() => ({ select: selectChain }));
  const eqPending = vi.fn(() => ({ or: orChain }));
  const eqIdClaim = vi.fn(() => ({ eq: eqPending, eqClaimedAt }));

  const updateMock = vi.fn((payload: Record<string, unknown>) => {
    if ('approval_email_status' in payload || payload.approval_email_claimed_at === null) {
      return { eq: eqIdRelease };
    }
    return { eq: eqIdClaim };
  });

  return {
    rpc: vi.fn().mockResolvedValue({ data: opts.rpcResult, error: null }),
    from: vi.fn(() => ({ update: updateMock })),
    auth: {
      admin: {
        getUserById: vi.fn().mockResolvedValue({
          data: { user: { email: opts.email ?? 'applicant@example.com' } },
          error: null,
        }),
      },
    },
    _spies: { updateMock, eqClaimedAt },
  } as any;
}

describe('reviewClubRegistration mailer', () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SCMS_SMTP_HOST = 'smtp.hostinger.com';
    process.env.SCMS_SMTP_PORT = '465';
    process.env.SCMS_SMTP_PASSWORD = 'test-secret-password';
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it('sends approval email via Hostinger SMTP 465 TLS and marks SENT', async () => {
    sendMailMock.mockResolvedValueOnce({ accepted: ['applicant@example.com'] });
    const admin = makeSupabaseAdminMock({ rpcResult: 'PENDING' });

    const res = await reviewClubRegistration(admin, 'req-1', 'reviewer-1', 'APPROVE');

    expect(res).toEqual({ success: true, emailSent: true });
    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.hostinger.com',
        port: 465,
        secure: true,
        auth: { user: 'noreply_scms@spsportdatasolution.org', pass: 'test-secret-password' },
      }),
    );
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        from: { name: 'SCMS', address: 'noreply_scms@spsportdatasolution.org' },
        to: 'applicant@example.com',
        subject: 'You’re invited to sign in as your SCMS club administrator',
      }),
    );
    const text = sendMailMock.mock.calls[0][0].text as string;
    expect(text).toContain('https://scms.spsportdatasolution.org/login');
    expect(text).toContain('https://scms.spsportdatasolution.org/forgot-password');
  });

  it('keeps club active and leaves email PENDING when SCMS_SMTP_PASSWORD is missing', async () => {
    delete process.env.SCMS_SMTP_PASSWORD;
    const admin = makeSupabaseAdminMock({ rpcResult: 'PENDING' });

    const res = await reviewClubRegistration(admin, 'req-2', 'reviewer-1', 'APPROVE');

    expect(res).toEqual({ success: true, emailSent: false });
    expect(createTransportMock).not.toHaveBeenCalled();
  });

  it('releases claim and returns emailSent: false when SMTP delivery fails', async () => {
    sendMailMock.mockRejectedValueOnce(Object.assign(new Error('Invalid login'), { code: 'EAUTH' }));
    const admin = makeSupabaseAdminMock({ rpcResult: 'PENDING' });

    const res = await reviewClubRegistration(admin, 'req-3', 'reviewer-1', 'SEND_EMAIL');

    expect(res).toEqual({ success: true, emailSent: false });
    expect(admin._spies.updateMock).toHaveBeenCalledWith({ approval_email_claimed_at: null });
  });

  it('never sends approval email when registration is REJECTED', async () => {
    const admin = makeSupabaseAdminMock({ rpcResult: 'REJECTED' });

    const res = await reviewClubRegistration(admin, 'req-4', 'reviewer-1', 'REJECT');

    expect(res).toEqual({ success: true, emailSent: false });
    expect(createTransportMock).not.toHaveBeenCalled();
  });
});

import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { of, throwError } from 'rxjs';
import { EpsService } from './eps.service';

describe('EPS gateway contract', () => {
  const id = '20261207123456789012';
  const customer = { name: 'Sandbox Member', email: 'member@example.com', phone: '01700000000' };
  const key = 'aGFzaC1rZXktdGVzdC1ub3QtYS1zZWNyZXQ=';
  const values = {
    EPS_MODE: 'demo', FRONTEND_URL: 'http://localhost:3000', BACKEND_URL: 'http://localhost:4000',
    EPS_DEMO_USERNAME: 'sandbox@example.com', EPS_DEMO_PASSWORD: 'test-demo-password',
    EPS_DEMO_HASH_KEY: key, EPS_DEMO_MERCHANT_ID: 'demo-merchant', EPS_DEMO_STORE_ID: 'demo-store',
    EPS_LIVE_USERNAME: 'live@example.com', EPS_LIVE_PASSWORD: 'test-live-password',
    EPS_LIVE_HASH_KEY: 'live-test-key', EPS_LIVE_MERCHANT_ID: 'live-merchant', EPS_LIVE_STORE_ID: 'live-store',
  };
  const hash = (value: string, hashKey = key) => createHmac('sha512', Buffer.from(hashKey, 'utf8')).update(value).digest('base64');
  function setup(overrides: Record<string, string> = {}) {
    const config = { ...values, ...overrides };
    const http = {
      post: jest.fn((url: string) => of({ data: url.endsWith('GetToken') ? { token: 'test-token' } : {
        TransactionId: 'eps-session', RedirectURL: `https://${config.EPS_MODE === 'live' ? 'pg' : 'sandboxpg'}.eps.com.bd/PG?data=eps-session`, ErrorCode: null,
      } })),
      get: jest.fn((_url: string, _options?: unknown) => of({ data: { MerchantTransactionId: id, EPSTransactionId: 'EPS-123',
        TotalAmount: '250.50', Status: 'Success', ErrorCode: '' } })),
    };
    const eps = new EpsService(http as unknown as HttpService, { get: (name: string) => config[name] } as ConfigService);
    return { eps, http };
  }

  it('uses UTF-8 HMAC-SHA512, web transaction type, BDT amount and three backend callbacks', async () => {
    const { eps, http } = setup();
    const result = await eps.createInvoice(250.50, 'order-1', 'premium', customer, id);
    const [authUrl, authBody, authOptions] = http.post.mock.calls[0] as any;
    expect(authUrl).toBe('https://sandboxpgapi.eps.com.bd/v1/Auth/GetToken');
    expect(authBody).toEqual({ userName: values.EPS_DEMO_USERNAME, password: values.EPS_DEMO_PASSWORD });
    expect(authOptions.headers['x-hash']).toBe(hash(values.EPS_DEMO_USERNAME));
    const [url, body, options] = http.post.mock.calls[1] as any;
    expect(url).toBe('https://sandboxpgapi.eps.com.bd/v1/EPSEngine/InitializeEPS');
    expect(body).toMatchObject({ merchantId: 'demo-merchant', storeId: 'demo-store', customerOrderId: 'order-1',
      merchantTransactionId: id, transactionTypeId: 1, totalAmount: 250.50, customerPhone: customer.phone });
    for (const field of ['successUrl', 'failUrl', 'cancelUrl']) {
      const callback = new URL(body[field]);
      expect(callback.origin + callback.pathname).toMatch(/^http:\/\/localhost:4000\/user\/eps-payment-callback\/premium\/order-1\/(success|failed|cancelled)$/);
      expect(callback.search).toBe('');
    }
    expect(options.headers).toEqual({ 'x-hash': hash(id), Authorization: 'Bearer test-token' });
    expect(result).toMatchObject({ paymentId: id, gatewayMode: 'demo', gatewayTransactionId: 'eps-session' });
  });

  it('verifies using merchant ID and exact hashed query; supports V4 and V5 transaction fields', async () => {
    const { eps, http } = setup();
    await expect(eps.verifyInvoice(id)).resolves.toEqual({ invoice_id: id, amount: '250.50', status: 'COMPLETED', transaction_id: 'EPS-123' });
    expect(http.get).toHaveBeenCalledWith('https://sandboxpgapi.eps.com.bd/v1/EPSEngine/CheckMerchantTransactionStatus',
      expect.objectContaining({ params: { merchantTransactionId: id }, headers: { 'x-hash': hash(id), Authorization: 'Bearer test-token' } }));
    http.get.mockReturnValueOnce(of({ data: { MerchantTransactionId: id, TotalAmount: '250.50', Status: 'Success' } }) as any);
    await expect(eps.verifyInvoice(id)).resolves.toMatchObject({ status: 'COMPLETED', transaction_id: undefined });
    expect(http.post).toHaveBeenCalledTimes(1);
  });

  it('selects live endpoints and live-only credentials', async () => {
    const { eps, http } = setup({ EPS_MODE: 'live', FRONTEND_URL: 'https://niqaha.com', BACKEND_URL: 'https://api.niqaha.com' });
    await eps.createInvoice(250, 'live-order', 'connections', customer, id);
    expect(http.post.mock.calls[0]).toEqual(expect.arrayContaining(['https://pgapi.eps.com.bd/v1/Auth/GetToken',
      { userName: values.EPS_LIVE_USERNAME, password: values.EPS_LIVE_PASSWORD }]));
    expect((http.post.mock.calls[1] as any)[1].storeId).toBe('live-store');
  });

  it('matches the live V5 token, initialization and verification contracts', async () => {
    const { eps, http } = setup({ EPS_MODE: 'live', FRONTEND_URL: 'https://niqaha.com', BACKEND_URL: 'https://api.niqaha.com' });
    await eps.createInvoice(250.50, 'live-v5-order', 'premium', { ...customer, address: 'Digital service', city: 'Dhaka' }, id);
    const [authUrl, authBody, authOptions] = http.post.mock.calls[0] as any;
    expect(authUrl).toBe('https://pgapi.eps.com.bd/v1/Auth/GetToken');
    expect(authBody).toEqual({ userName: values.EPS_LIVE_USERNAME, password: values.EPS_LIVE_PASSWORD });
    expect(authOptions.headers['x-hash']).toBe(hash(values.EPS_LIVE_USERNAME, values.EPS_LIVE_HASH_KEY));
    const [url, body, options] = http.post.mock.calls[1] as any;
    expect(url).toBe('https://pgapi.eps.com.bd/v1/EPSEngine/InitializeEPS');
    for (const required of ['merchantId', 'storeId', 'customerOrderId', 'merchantTransactionId', 'customerName',
      'customerEmail', 'customerPhone', 'customerAddress', 'customerCity', 'customerState', 'customerPostcode',
      'customerCountry', 'productName', 'successUrl', 'failUrl', 'cancelUrl']) {
      expect(typeof body[required]).toBe('string');
      expect(body[required].length).toBeGreaterThan(0);
    }
    expect(body).toMatchObject({ totalAmount: 250.50, transactionTypeId: 1, merchantTransactionId: id,
      merchantId: values.EPS_LIVE_MERCHANT_ID, storeId: values.EPS_LIVE_STORE_ID });
    expect(options.headers['x-hash']).toBe(hash(id, values.EPS_LIVE_HASH_KEY));
    for (const key of ['successUrl', 'failUrl', 'cancelUrl']) expect(body[key]).toContain('https://api.niqaha.com/user/eps-payment-callback/premium/live-v5-order/');
    http.get.mockReturnValueOnce(of({ data: { MerchantTransactionId: id, EpsTransactionId: 'C2549190401',
      Status: 'Success', TotalAmount: '250.50', ErrorCode: '', ErrorMessage: '' } }) as any);
    await expect(eps.verifyInvoice(id, 'live', values.EPS_LIVE_MERCHANT_ID)).resolves.toMatchObject({
      invoice_id: id, transaction_id: 'C2549190401', status: 'COMPLETED', amount: '250.50',
    });
    expect(http.get).toHaveBeenCalledWith('https://pgapi.eps.com.bd/v1/EPSEngine/CheckMerchantTransactionStatus',
      expect.objectContaining({ params: { merchantTransactionId: id }, headers: {
        Authorization: 'Bearer test-token', 'x-hash': hash(id, values.EPS_LIVE_HASH_KEY),
      } }));
  });

  it('returns live auth health without exposing its token or credentials', async () => {
    const { eps, http } = setup({ EPS_MODE: 'live' });
    expect(await eps.checkAuthentication()).toEqual({ mode: 'live', authenticated: true });
    expect(http.get).not.toHaveBeenCalled();
  });

  describe.each(['demo', 'live'])('%s checkout with optional customer contacts', mode => {
    const overrides = { EPS_MODE: mode, FRONTEND_URL: 'https://niqaha.com', BACKEND_URL: 'https://api.niqaha.com' };

    describe.each(['name', 'email', 'phone'] as const)('optional %s', field => {
      it.each([undefined, null, '', '   '])('accepts %p without blocking checkout', async value => {
        const { eps, http } = setup(overrides);
        await expect(eps.createInvoice(250, 'order', 'connections', { ...customer, [field]: value }, id))
          .resolves.toMatchObject({ paymentId: id, gatewayMode: mode });
        expect((http.post.mock.calls[1] as any)[1]).toMatchObject({
          customerName: field === 'name' ? '' : customer.name,
          customerEmail: field === 'email' ? '' : customer.email,
          customerPhone: field === 'phone' ? '' : customer.phone,
        });
      });
    });

    it.each(['connections', 'premium'] as const)('starts %s checkout without any contact details', async purpose => {
      const { eps, http } = setup(overrides);
      await expect(eps.createInvoice(250, 'order', purpose, {}, id))
        .resolves.toMatchObject({ paymentId: id, gatewayMode: mode });
      expect((http.post.mock.calls[1] as any)[1]).toMatchObject({
        customerName: '', customerEmail: '', customerPhone: '',
      });
    });
  });

  it('keeps an existing demo order verifiable after switching to live', async () => {
    const { eps, http } = setup({ EPS_MODE: 'live' });
    await eps.verifyInvoice(id, 'demo', 'demo-merchant');
    expect(http.get.mock.calls[0][0]).toContain('sandboxpgapi.eps.com.bd');
    await expect(eps.verifyInvoice(id, 'demo', 'wrong-merchant')).rejects.toThrow('configuration mismatch');
  });

  it('never falls back to demo credentials when live credentials are absent', async () => {
    const { eps, http } = setup({ EPS_MODE: 'live', EPS_LIVE_PASSWORD: '', FRONTEND_URL: 'https://niqaha.com', BACKEND_URL: 'https://api.niqaha.com' });
    expect(eps.isConfigured()).toBe(false);
    await expect(eps.createInvoice(1, 'order', 'connections', customer, id)).rejects.toThrow('configuration incomplete');
    expect(http.post).not.toHaveBeenCalled();
  });

  it.each(['http://niqaha.com', 'http://localhost:3000', 'https://user:pass@niqaha.com'])('rejects unsafe live callback %s', url => {
    expect(setup({ EPS_MODE: 'live', FRONTEND_URL: url, BACKEND_URL: 'https://api.niqaha.com' }).eps.isConfigured()).toBe(false);
  });

  it.each(['https://evil.example/PG', 'https://sandboxpg.eps.com.bd.evil.example/PG', 'http://sandboxpg.eps.com.bd/PG',
    'https://user:pass@sandboxpg.eps.com.bd/PG', 'https://pg.eps.com.bd/PG'])('rejects untrusted/mismatched demo redirect %s', async url => {
    const { eps, http } = setup();
    http.post.mockImplementation((endpoint: string) => of({ data: endpoint.endsWith('GetToken')
      ? { token: 'test-token' } : { RedirectURL: url } }) as any);
    await expect(eps.createInvoice(250, 'order', 'connections', customer, id)).rejects.toThrow('untrusted checkout URL');
  });

  it.each([['Pending', 'PENDING'], ['unknown', 'PENDING'], ['Failed', 'FAILED'], ['Cancel', 'FAILED']])('normalizes %s without ever implying success', async (status, expected) => {
    const { eps, http } = setup();
    http.get.mockReturnValueOnce(of({ data: { MerchantTransactionId: id, TotalAmount: '250.50', Status: status } }) as any);
    expect((await eps.verifyInvoice(id)).status).toBe(expected);
  });

  it('refreshes expired auth once without changing the merchant reference', async () => {
    const { eps, http } = setup();
    http.get.mockReturnValueOnce(throwError(() => ({ isAxiosError: true, response: { status: 401 } })) as any);
    await expect(eps.verifyInvoice(id)).resolves.toMatchObject({ status: 'COMPLETED' });
    expect(http.post).toHaveBeenCalledTimes(2);
    expect(http.get).toHaveBeenCalledTimes(2);
  });

  it('redacts HTTP credentials/PII and preserves ambiguous timeout recovery', async () => {
    const { eps, http } = setup();
    http.get.mockReturnValueOnce(throwError(() => ({ isAxiosError: true, config: { password: 'SECRET' }, message: 'SECRET' })) as any);
    await expect(eps.verifyInvoice(id)).rejects.toMatchObject({ message: 'EPS verify unavailable', retryable: true });
  });

  it('does not trust error responses with success-like fields', async () => {
    const { eps, http } = setup();
    http.get.mockReturnValueOnce(of({ data: { MerchantTransactionId: id, TotalAmount: '250.50', Status: 'Success', ErrorCode: 'INVALID_HASH' } }) as any);
    await expect(eps.verifyInvoice(id)).rejects.toThrow('verify rejected');
  });

  it('generates unique numeric merchant references', () => {
    const { eps } = setup();
    const refs = Array.from({ length: 100 }, () => eps.newTransactionId());
    expect(new Set(refs).size).toBe(100);
    expect(refs.every(ref => /^\d{10,40}$/.test(ref))).toBe(true);
  });
});

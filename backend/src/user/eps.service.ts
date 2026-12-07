import { BadRequestException, Injectable } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomInt } from 'node:crypto';
import { isAxiosError } from 'axios';
import { lastValueFrom } from 'rxjs';

export type EpsMode = 'demo' | 'live';
export type EpsPurpose = 'connections' | 'premium';
export type EpsCustomer = {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
};
export type EpsVerification = {
  invoice_id: string;
  amount: string | number;
  status: 'COMPLETED' | 'FAILED' | 'PENDING';
  transaction_id?: string;
};

// A timeout can occur after EPS accepted the payment. Keep its preallocated
// merchant reference pending so reconciliation can recover it without charging again.
export class EpsRequestError extends Error {
  constructor(message: string, readonly retryable: boolean) { super(message); }
}

@Injectable()
export class EpsService {
  readonly mode: EpsMode;
  private tokens = new Map<EpsMode, { token: string; until: number }>();
  private tokenRequests = new Map<EpsMode, Promise<string>>();

  constructor(private readonly http: HttpService, private readonly config: ConfigService) {
    const mode = (config.get<string>('EPS_MODE') || 'demo').trim().toLowerCase();
    if (!['demo', 'sandbox', 'live'].includes(mode)) throw new Error('EPS_MODE must be demo or live');
    this.mode = mode === 'live' ? 'live' : 'demo';
  }

  newTransactionId(): string {
    return Date.now().toString() + randomInt(0, 1_000_000_000).toString().padStart(9, '0');
  }

  private credentials(mode: EpsMode) {
    const prefix = `EPS_${mode.toUpperCase()}_`;
    const get = (key: string) => this.config.get<string>(prefix + key) || '';
    return { username: get('USERNAME'), password: get('PASSWORD'), hashKey: get('HASH_KEY'),
      merchantId: get('MERCHANT_ID'), storeId: get('STORE_ID') };
  }

  merchantId(mode = this.mode): string { return this.credentials(mode).merchantId; }

  private baseUrl(mode: EpsMode): string {
    return mode === 'live' ? 'https://pgapi.eps.com.bd' : 'https://sandboxpgapi.eps.com.bd';
  }

  private appUrl(kind: 'FRONTEND' | 'BACKEND', mode = this.mode): string {
    const value = (this.config.get<string>(`EPS_${kind}_URL`) ||
      this.config.get<string>(`${kind}_URL`) || '').split(',')[0].trim();
    const url = new URL(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'https:' || (mode === 'demo' && local && url.protocol === 'http:')) ||
      (mode === 'live' && local)) throw new Error(`Invalid EPS ${kind}_URL`);
    return url.toString().replace(/\/+$/, '');
  }

  configurationStatus(mode = this.mode) {
    const missing = Object.entries(this.credentials(mode)).filter(([, value]) => !value).map(([key]) => key);
    for (const kind of ['FRONTEND', 'BACKEND'] as const) {
      try { this.appUrl(kind, mode); } catch { missing.push(`${kind}_URL`); }
    }
    return { mode, configured: !missing.length, missing };
  }

  isConfigured(): boolean { return this.configurationStatus().configured; }

  async checkAuthentication(mode = this.mode) {
    await this.token(mode);
    return { mode, authenticated: true };
  }

  private hash(value: string, mode: EpsMode): string {
    // EPS specifies UTF-8 bytes of the supplied key, not base64-decoded bytes.
    return createHmac('sha512', Buffer.from(this.credentials(mode).hashKey, 'utf8'))
      .update(value, 'utf8').digest('base64');
  }

  private hasError(data: Record<string, unknown>): boolean {
    return Boolean(data.errorCode || data.ErrorCode || data.errorMessage || data.ErrorMessage);
  }

  private async token(mode: EpsMode): Promise<string> {
    const cached = this.tokens.get(mode);
    if (cached && cached.until > Date.now()) return cached.token;
    const pending = this.tokenRequests.get(mode);
    if (pending) return pending;
    const request = (async () => {
      const creds = this.credentials(mode);
      if (Object.values(creds).some(value => !value)) throw new EpsRequestError(`EPS ${mode} credentials missing`, false);
      try {
        const { data } = await lastValueFrom(this.http.post(this.baseUrl(mode) + '/v1/Auth/GetToken', {
          userName: creds.username, password: creds.password,
        }, { headers: { 'x-hash': this.hash(creds.username, mode) }, timeout: 15000, maxRedirects: 0 }));
        if (!data || this.hasError(data) || typeof data.token !== 'string' || !data.token)
          throw new EpsRequestError('EPS authentication rejected', false);
        let expiry = 0;
        try { expiry = Number(JSON.parse(Buffer.from(data.token.split('.')[1], 'base64url').toString()).exp) * 1000; } catch { /* Cache briefly when no JWT expiry is supplied. */ }
        this.tokens.set(mode, { token: data.token, until: Number.isFinite(expiry) && expiry > Date.now()
          ? expiry - 60000 : Date.now() + 60000 });
        return data.token as string;
      } catch (error) { throw this.safeError(error, 'authentication'); }
    })();
    this.tokenRequests.set(mode, request);
    try { return await request; } finally { this.tokenRequests.delete(mode); }
  }

  private safeError(error: unknown, operation: string): EpsRequestError {
    if (error instanceof EpsRequestError) return error;
    const status = isAxiosError(error) ? error.response?.status : undefined;
    // Never surface Axios request/config objects: they contain credentials and PII.
    return new EpsRequestError(`EPS ${operation} unavailable${status ? ` (HTTP ${status})` : ''}`,
      !status || status >= 500 || status === 408 || status === 429);
  }

  private async request(mode: EpsMode, id: string, operation: 'initialize' | 'verify', payload?: object) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.token(mode);
      const options = { headers: { 'x-hash': this.hash(id, mode), Authorization: `Bearer ${token}` },
        timeout: 15000, maxRedirects: 0 };
      try {
        const response = operation === 'initialize'
          ? await lastValueFrom(this.http.post(this.baseUrl(mode) + '/v1/EPSEngine/InitializeEPS', payload, options))
          : await lastValueFrom(this.http.get(this.baseUrl(mode) + '/v1/EPSEngine/CheckMerchantTransactionStatus',
            { ...options, params: { merchantTransactionId: id } }));
        if (!response.data || typeof response.data !== 'object' || this.hasError(response.data))
          throw new EpsRequestError(`EPS ${operation} rejected`, false);
        return response.data as Record<string, unknown>;
      } catch (error) {
        if (attempt === 0 && isAxiosError(error) && error.response?.status === 401) {
          this.tokens.delete(mode);
          continue;
        }
        throw this.safeError(error, operation);
      }
    }
    throw new EpsRequestError('EPS authentication rejected', false);
  }

  resultUrl(orderId: string, purpose: EpsPurpose, mode = this.mode): string {
    const url = new URL(this.appUrl('FRONTEND', mode) + '/payment/successfull');
    url.searchParams.set('purpose', purpose);
    url.searchParams.set('order_id', orderId);
    return url.toString();
  }

  async createInvoice(amount: number, orderId: string, purpose: EpsPurpose,
    customer: EpsCustomer, paymentId = this.newTransactionId()) {
    const mode = this.mode;
    if (!this.isConfigured()) throw new EpsRequestError(`EPS ${mode} configuration incomplete`, false);
    if (!Number.isFinite(amount) || amount <= 0 || !orderId || orderId.length > 150 ||
      !/^\d{10,40}$/.test(paymentId) || !['premium', 'connections'].includes(purpose))
      throw new EpsRequestError('Invalid EPS checkout details', false);
    // V5 marks these customer fields mandatory. Do not send empty live contacts
    // or fabricate contact information for phone-only / incomplete accounts.
    if (mode === 'live' && (!customer.name?.trim() || !customer.email?.trim() || !customer.phone?.trim()))
      throw new BadRequestException('Complete your name, email and phone number in your profile before EPS payment.');
    const callback = (outcome: string) => {
      // Keep our binding in the path: EPS can append its own query string safely.
      const url = new URL(this.appUrl('BACKEND') + '/user/eps-payment-callback/' +
        purpose + '/' + encodeURIComponent(orderId) + '/' + outcome);
      return url.toString();
    };
    const data = await this.request(mode, paymentId, 'initialize', {
      merchantId: this.merchantId(), storeId: this.credentials(mode).storeId,
      customerOrderId: orderId, merchantTransactionId: paymentId, transactionTypeId: 1,
      totalAmount: amount, successUrl: callback('success'), failUrl: callback('failed'), cancelUrl: callback('cancelled'),
      customerName: customer.name || '', customerEmail: customer.email || '', customerPhone: customer.phone || '',
      customerAddress: customer.address || 'N/A', customerCity: customer.city || 'N/A',
      customerState: customer.city || 'N/A', customerPostcode: 'N/A', customerCountry: customer.country || 'BD',
      productName: purpose === 'premium' ? 'Niqaha Premium membership' : 'Niqaha connection package',
      productProfile: 'general', productCategory: 'Services', shippingMethod: 'NO', noOfItem: '1',
      valueA: orderId, valueB: purpose,
    });
    let url: URL;
    try { url = new URL(String(data.RedirectURL || data.redirectURL || '')); }
    catch { throw new EpsRequestError('EPS returned an invalid checkout URL', true); }
    const host = mode === 'live' ? 'pg.eps.com.bd' : 'sandboxpg.eps.com.bd';
    if (url.protocol !== 'https:' || url.hostname !== host || url.port || url.username || url.password)
      throw new EpsRequestError('EPS returned an untrusted checkout URL', true);
    return { paymentUrl: url.toString(), paymentId, gateway: 'eps' as const, gatewayMode: mode,
      gatewayTransactionId: String(data.TransactionId || '') };
  }

  async verifyInvoice(paymentId: string, mode = this.mode, merchantId?: string): Promise<EpsVerification> {
    if (!['demo', 'live'].includes(mode) || !/^\d{10,40}$/.test(paymentId) ||
      (merchantId && merchantId !== this.merchantId(mode))) throw new EpsRequestError('EPS order configuration mismatch', false);
    const data = await this.request(mode, paymentId, 'verify');
    const status = String(data.Status || '').trim().toLowerCase();
    return {
      invoice_id: String(data.MerchantTransactionId || ''),
      amount: typeof data.TotalAmount === 'string' || typeof data.TotalAmount === 'number' ? data.TotalAmount : NaN,
      status: status === 'success' ? 'COMPLETED'
        : ['failed', 'fail', 'cancel', 'cancelled', 'canceled'].includes(status) ? 'FAILED' : 'PENDING',
      transaction_id: typeof (data.EPSTransactionId || data.EpsTransactionId) === 'string'
        ? String(data.EPSTransactionId || data.EpsTransactionId) : undefined,
    };
  }
}

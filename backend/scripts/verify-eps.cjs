// Sandbox network smoke test. No application build or database connection.
const path = require('node:path');
const { randomUUID } = require('node:crypto');
require('ts-node').register({ project: path.join(__dirname, '../tsconfig.spec.json'), transpileOnly: true });
require('reflect-metadata');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
require('dotenv').config({ path: path.join(__dirname, '../.env.eps.local'), quiet: true });
const { HttpService } = require('@nestjs/axios');
const { ConfigService } = require('@nestjs/config');
const { EpsService } = require('../src/user/eps.service');

async function main() {
  const envConfig = new ConfigService({ ...process.env, ...(process.argv.includes('--live') ? { EPS_MODE: 'live' } : {}) });
  const eps = new EpsService(new HttpService(), envConfig);
  if (process.argv.includes('--auth-only')) {
    console.log(JSON.stringify(await eps.checkAuthentication()));
    return;
  }
  if (eps.mode !== 'demo') throw new Error('Network smoke tests require EPS_MODE=demo');
  const config = eps.configurationStatus();
  if (!config.configured) throw new Error('Missing EPS configuration: ' + config.missing.join(', '));
  if (!process.argv.includes('--initialize')) {
    console.log(JSON.stringify({ ...config, hint: 'Pass --initialize to create an unpaid BDT 1 sandbox checkout.' }));
    return;
  }
  const payment = await eps.createInvoice(1, randomUUID(), 'connections', {
    name: 'EPS Sandbox Test', email: 'sandbox@example.com', phone: '01700000000',
    address: 'Sandbox digital service', city: 'Dhaka',
  });
  const result = await eps.verifyInvoice(payment.paymentId);
  if (result.invoice_id !== payment.paymentId || Number(result.amount) !== 1)
    throw new Error('Sandbox verification reference/amount mismatch');
  console.log(JSON.stringify({ mode: eps.mode, checkoutHost: new URL(payment.paymentUrl).hostname,
    referenceMatched: true, amountMatched: true, status: result.status,
    // Unpaid session URL is needed for an interactive sandbox payment test.
    checkoutUrl: payment.paymentUrl }));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });

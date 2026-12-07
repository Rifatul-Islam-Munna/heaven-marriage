const fs = require('node:fs');
const assert = require('node:assert/strict');
const ts = require('typescript');
require.extensions['.ts'] = (mod, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  mod._compile(outputText, filename);
};
const { epsCheckoutUrl } = require('../lib/payment-checkout.ts');
for (const host of ['sandboxpg.eps.com.bd', 'pg.eps.com.bd']) {
  assert.equal(epsCheckoutUrl(`https://${host}/PG?data=session`).hostname, host);
}
for (const url of [
  'javascript:alert(1)', 'data:text/html,payment', '//pg.eps.com.bd/PG',
  'http://pg.eps.com.bd/PG', 'https://pg.eps.com.bd.evil.example/PG',
  'https://eps.com.bd/PG', 'https://pg.eps.com.bd@evil.example/PG',
  'https://user:password@pg.eps.com.bd/PG', 'https://pg.eps.com.bd:8443/PG',
  'https://secure.zinipay.com/checkout',
]) assert.throws(() => epsCheckoutUrl(url));
console.log('EPS checkout URL checks passed (2 valid, 10 rejected).');

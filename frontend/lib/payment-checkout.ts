/** Only backend-created EPS hosted checkouts may receive payment navigation. */
export function epsCheckoutUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
    !['sandboxpg.eps.com.bd', 'pg.eps.com.bd'].includes(url.hostname)) {
    throw new Error('Invalid EPS checkout URL');
  }
  return url;
}

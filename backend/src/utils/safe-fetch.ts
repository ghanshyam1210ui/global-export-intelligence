import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

function isPublicIPv4(address: string): boolean {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = parts;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 192 && b === 0) || (a === 192 && b === 88 && c === 99) || (a === 198 && (b === 18 || b === 19 || b === 51)) ||
    (a === 203 && b === 0 && c === 113));
}

function ipv6Groups(address: string): number[] | null {
  let input = address.toLowerCase().split('%')[0];
  if (input.includes('.')) {
    const lastColon = input.lastIndexOf(':');
    const ipv4 = input.slice(lastColon + 1).split('.').map(Number);
    if (ipv4.length !== 4) return null;
    const hexTail = `${((ipv4[0] << 8) | ipv4[1]).toString(16)}:${((ipv4[2] << 8) | ipv4[3]).toString(16)}`;
    input = `${input.slice(0, lastColon)}:${hexTail}`;
  }
  const halves = input.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').map((part) => parseInt(part || '0', 16)) : [];
  const right = halves[1] ? halves[1].split(':').map((part) => parseInt(part || '0', 16)) : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...left, ...Array(missing).fill(0), ...right];
  return groups.length === 8 && groups.every((part) => Number.isInteger(part) && part >= 0 && part <= 0xffff) ? groups : null;
}

function isPublicIPv6(address: string): boolean {
  const groups = ipv6Groups(address);
  if (!groups) return false;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const mapped = `${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
    return isPublicIPv4(mapped);
  }
  const first = groups[0];
  const globallyRoutable = first >= 0x2000 && first <= 0x3fff;
  const documentation = groups[0] === 0x2001 && groups[1] === 0x0db8;
  const sixToFour = groups[0] === 0x2002;
  return globallyRoutable && !documentation && !sixToFour;
}

function isPublicAddress(address: string): boolean {
  return isIP(address) === 4 ? isPublicIPv4(address) : isIP(address) === 6 && isPublicIPv6(address);
}

export async function assertPublicHttpUrl(input: string): Promise<URL> {
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only public HTTP(S) URLs are allowed');
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Local and internal hosts are not allowed');
  }
  const addresses = isIP(hostname) ? [{ address: hostname }] : await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) throw new Error('URL resolves to a non-public network address');
  return url;
}

export async function safeFetchPublicUrl(input: string, init: RequestInit = {}): Promise<Response> {
  await assertPublicHttpUrl(input);
  // Redirects are rejected so an allowed public URL cannot redirect to an internal host.
  return fetch(input, { ...init, redirect: 'error' });
}

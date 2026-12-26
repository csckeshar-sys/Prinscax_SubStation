export type Pairing = {
  version: 1;
  ssid: string;
  password: string;
  url: string;
  kind: 'upload' | 'download';
};

const prefix = 'prinscax-demo:';

function isPrivateIPv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255)) return false;
  const [first, second] = parts.map(Number);
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}

export function parsePairing(value: string): Pairing {
  if (!value.startsWith(prefix) || value.length > 1500) throw new Error('Scan a PrinScaX mobile test QR.');
  let data: unknown;
  try {
    data = JSON.parse(value.slice(prefix.length));
  } catch {
    throw new Error('The station QR is invalid.');
  }
  if (!data || typeof data !== 'object') throw new Error('The station QR is invalid.');
  const candidate = data as Partial<Pairing>;
  if (candidate.version !== 1 || typeof candidate.ssid !== 'string' || typeof candidate.password !== 'string'
    || !candidate.ssid.trim() || candidate.ssid.length > 32 || candidate.password.length < 8 || candidate.password.length > 64
    || /[\u0000-\u001f\u007f]/.test(candidate.ssid + candidate.password) || typeof candidate.url !== 'string'
    || (candidate.kind !== 'upload' && candidate.kind !== 'download')) {
    throw new Error('The station QR is invalid.');
  }
  const match = /^http:\/\/([0-9.]+)(?::([0-9]{1,5}))?(\/(?:upload|scan-transfer)\/[a-zA-Z0-9_-]+)(?:\?lang=(?:en|ta))?$/.exec(candidate.url);
  const pathPattern = candidate.kind === 'upload' ? /^\/upload\/[a-zA-Z0-9_-]{24,64}$/ : /^\/scan-transfer\/[a-zA-Z0-9_-]{43}$/;
  if (!match || !isPrivateIPv4(match[1]) || (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535))
    || !pathPattern.test(match[3])) {
    throw new Error('This app only accepts a private-network station address.');
  }
  return { version: 1, ssid: candidate.ssid, password: candidate.password, url: candidate.url, kind: candidate.kind };
}

export function makePairing(ssid: string, password: string, url: string, kind: Pairing['kind']): string {
  const value = `${prefix}${JSON.stringify({ version: 1, ssid, password, url, kind })}`;
  parsePairing(value);
  return value;
}

export function apiUrl(pairing: Pairing): string {
  const [scheme, , host, , token] = pairing.url.split(/[/?]/);
  return `${scheme}//${host}/api/${pairing.kind === 'upload' ? 'intake/sessions' : 'scan-transfers'}/${token}`;
}

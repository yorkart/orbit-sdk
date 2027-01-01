// Pure JSON predicates shared by bundled handlers, the worker and the host.
export const maxImIdLength = 512;
export const maxImImages = 256;
const fields = ['id','chat','sender','direct','mentioned','thread','parent','root','text','time','human','images'];
const record = v => !!v && typeof v === 'object' && !Array.isArray(v);
const string = v => typeof v === 'string';
const id = v => string(v) && v.length > 0 && v.length <= maxImIdLength;

function message(m) {
  return record(m) && Object.keys(m).every(key => fields.includes(key)) &&
    id(m.id) && id(m.chat) && id(m.sender) &&
    typeof m.direct === 'boolean' && typeof m.mentioned === 'boolean' && typeof m.human === 'boolean' &&
    string(m.thread) && string(m.parent) && string(m.root) && string(m.text) &&
    Number.isFinite(m.time) && Math.abs(m.time) <= 8640000000000000 &&
    (m.images === undefined || (Array.isArray(m.images) && m.images.length <= maxImImages &&
      m.images.every(id) && new Set(m.images).size === m.images.length));
}

export const maxImEventBytes = 1024 * 1024;
export function assertImEventSize(event) {
  if (Buffer.byteLength(JSON.stringify(event)) > maxImEventBytes) throw new RangeError('IM event exceeds the byte limit');
}
export function isImMessage(value) {
  return isImEvent({ type:'message', message:value });
}
export function isImEvent(event) {
  try { assertImEventSize(event); } catch { return false; }
  if (!record(event)) return false;
  switch (event.type) {
    case 'ready': return true;
    case 'message': return message(event.message);
    case 'invalid': return string(event.reason) && string(event.resource) &&
      string(event.chat) && typeof event.direct === 'boolean';
    default: return false;
  }
}

// Only these public fields may cross IPC. Plugins supply sanitized diagnostics.
export function imFailureInfo(info) {
  if (info?.kind !== 'im' || !['configuration','credentials','authorization','gone','api','invalid'].includes(info.category)
    || !string(info.message) || !info.message.trim() || info.message.length > 4096 ||
    typeof info.retryable !== 'boolean' || (info.code !== undefined && !Number.isSafeInteger(info.code))) return;
  const { category, message, retryable, code } = info;
  return { kind:'im', category, message, retryable, ...(code !== undefined && { code }) };
}

export class ImFailure extends Error {
  constructor(category, message, { retryable = false, code } = {}) {
    super(message);
    this.info = imFailureInfo({ kind:'im', category, message, retryable, code });
    if (!this.info) throw new TypeError('Invalid IM failure');
  }
}

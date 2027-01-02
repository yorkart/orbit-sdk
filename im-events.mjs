// Pure JSON predicates shared by bundled handlers, the worker and the host.
export const maxImIdLength = 512;
export const maxImAttachments = 256;
const fields = ['id','chat','sender','direct','mentioned','thread','parent','root','text','time','human','attachments'];
const record = v => !!v && typeof v === 'object' && !Array.isArray(v);
const string = v => typeof v === 'string';
const id = v => string(v) && v.length > 0 && v.length <= maxImIdLength;

const attachmentFields = ['id','kind','name','mimeType','size'];
export function isImAttachment(a) {
  return record(a) && Object.keys(a).every(key => attachmentFields.includes(key)) &&
    id(a.id) && ['image','file','audio','video'].includes(a.kind) &&
    (a.name === undefined || (id(a.name) && !/[\x00-\x1f\x7f]/u.test(a.name))) &&
    (a.mimeType === undefined || (id(a.mimeType) && /^[a-z0-9][\w.+-]*\/[a-z0-9][\w.+-]*$/iu.test(a.mimeType))) &&
    (a.size === undefined || (Number.isSafeInteger(a.size) && a.size >= 0));
}
export function isImAttachmentList(items) {
  return Array.isArray(items) && items.length <= maxImAttachments &&
    items.every(isImAttachment) && new Set(items.map(item => item.id)).size === items.length;
}

// Fixed-size ranges keep the encoded response below the IPC frame limit.
export const imAttachmentChunkBytes = 4 * 1024 * 1024;
export function isImAttachmentRead(input) {
  return record(input) && id(input.chat) && id(input.messageId) && isImAttachment(input.attachment) &&
    Number.isSafeInteger(input.offset) && input.offset >= 0 && input.offset % imAttachmentChunkBytes === 0;
}
export function isImAttachmentChunk(value, offset) {
  if (!record(value) || !Number.isSafeInteger(offset) || offset < 0 || offset % imAttachmentChunkBytes !== 0 ||
      value.offset !== offset || !Number.isSafeInteger(value.total) || value.total < 0 ||
      (offset > 0 && offset >= value.total) || !string(value.bytes)) return false;
  const length = Math.min(imAttachmentChunkBytes, value.total - offset);
  if (value.bytes.length !== 4 * Math.ceil(length / 3)) return false;
  const data = Buffer.from(value.bytes,'base64');
  return data.length === length && data.toString('base64') === value.bytes;
}

function message(m) {
  return record(m) && Object.keys(m).every(key => fields.includes(key)) &&
    id(m.id) && id(m.chat) && id(m.sender) &&
    typeof m.direct === 'boolean' && typeof m.mentioned === 'boolean' && typeof m.human === 'boolean' &&
    string(m.thread) && string(m.parent) && string(m.root) && string(m.text) &&
    Number.isFinite(m.time) && Math.abs(m.time) <= 8640000000000000 &&
    (m.attachments === undefined || isImAttachmentList(m.attachments));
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

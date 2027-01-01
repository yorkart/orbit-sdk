// Pure JSON predicates shared by bundled handlers, the worker and the host.
export const maxImIdLength = 512;
export const maxImImages = 256;
const fields = ['id','chat','sender','direct','mentioned','thread','parent','root','text','time','human','images'];
const record = v => !!v && typeof v === 'object' && !Array.isArray(v);
const string = v => typeof v === 'string';
const id = v => string(v) && v.length > 0 && v.length <= maxImIdLength;

export function isImMessage(m) {
  return record(m) && Object.keys(m).every(key => fields.includes(key)) &&
    id(m.id) && id(m.chat) && id(m.sender) &&
    typeof m.direct === 'boolean' && typeof m.mentioned === 'boolean' && typeof m.human === 'boolean' &&
    string(m.thread) && string(m.parent) && string(m.root) && string(m.text) &&
    Number.isFinite(m.time) && Math.abs(m.time) <= 8640000000000000 &&
    (m.images === undefined || (Array.isArray(m.images) && m.images.length <= maxImImages &&
      m.images.every(id) && new Set(m.images).size === m.images.length));
}

export function isImEvent(event) {
  if (!record(event)) return false;
  switch (event.type) {
    case 'ready': return true;
    case 'message': return isImMessage(event.message);
    case 'invalid': return string(event.reason) && string(event.resource) &&
      string(event.chat) && typeof event.direct === 'boolean';
    default: return false;
  }
}

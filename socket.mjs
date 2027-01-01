// One binary WebSocket per stream. The worker, never the handler, creates the transport.
const maxFrame = 1024 * 1024;
export function streamSocket(domains, signal, connect = url => new WebSocket(url)) {
  let socket, failure, pending, queued = 0;
  const frames = [];
  const notify = value => {
    if (!pending) return;
    const { resolve, reject, timer } = pending;
    pending = undefined;
    clearTimeout(timer);
    if (failure) reject(failure);
    else resolve(value);
  };
  function close() {
    if (failure) return;
    failure = Error('Stream disconnected');
    signal.removeEventListener('abort', close);
    notify();
    if (socket && socket.readyState < 2) socket.close();
  }
  const wait = (ms, opening) => new Promise((resolve, reject) => {
    pending = { resolve, reject, timer: setTimeout(opening ? close : () => notify(null), ms) };
  });
  return { close, async request({ action, url, bytes, timeout }) {
    signal.throwIfAborted();
    if (failure || pending) throw Error('Stream unavailable');
    if (action === 'open' && !socket) {
      const target = typeof url === 'string' && url.length <= 8192 && URL.parse(url);
      if (!target || target.protocol !== 'wss:' || target.port || target.username || target.password || target.hash ||
          !domains.some(domain => target.hostname.endsWith('.' + domain))) throw Error('Unapproved socket endpoint');
      // Node's WHATWG client rejects handshake redirects. Headers and proxy settings are not plugin inputs.
      socket = connect(target.href);
      signal.addEventListener('abort', close, { once: true });
      socket.binaryType = 'arraybuffer';
      socket.onopen = () => { if (!failure) notify(null); };
      socket.onerror = socket.onclose = close;
      socket.onmessage = ({ data }) => {
        if (failure) return;
        if (!(data instanceof ArrayBuffer) || data.byteLength > maxFrame || frames.length >= 128 ||
            queued + data.byteLength > 4 * maxFrame) return close();
        const frame = Buffer.from(data);
        if (pending) notify(frame.toString('base64'));
        else { frames.push(frame); queued += frame.length; }
      };
      return wait(15000, true);
    }
    if (!socket || socket.readyState !== 1) throw Error('Socket not open');
    if (action === 'send' && typeof bytes === 'string' && bytes.length <= 1398104) {
      const frame = Buffer.from(bytes, 'base64');
      if (frame.length > maxFrame || socket.bufferedAmount > maxFrame) throw Error('Socket write limit exceeded');
      socket.send(frame);
      return;
    }
    if (action === 'read' && Number.isSafeInteger(timeout) && timeout >= 1 && timeout <= 60000) {
      const frame = frames.shift();
      if (!frame) return wait(timeout, false);
      queued -= frame.length;
      return frame.toString('base64');
    }
    throw Error('Invalid socket operation');
  } };
}

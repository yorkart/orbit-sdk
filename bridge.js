// Inline this function before plugin scripts. Only the parent can transfer the initial port.
export function connect() {
  let serial = 0;
  const pending = new Map();
  const channel = new Promise(resolve => {
    function receive(event) {
      if (event.source !== parent || event.data !== 'orbit.connect.v3' || !event.ports[0]) return;
      window.removeEventListener('message', receive);
      const port = event.ports[0];
      port.onmessage = ({ data: { id, value, error } }) => {
        const task = pending.get(id);
        if (!task) return;
        pending.delete(id);
        if (error) task.reject(Error(error)); else task.resolve(value);
      };
      resolve(port);
    }
    window.addEventListener('message', receive);
  });
  async function call(method, params) {
    const port = await channel;
    const id = ++serial;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      port.postMessage({ id, method, params });
    });
  }
  return {
    ready: () => call('ready'), getContext: () => call('getContext'), getConfig: () => call('getConfig'),
    saveConfig: (value, revision, secret) => call('saveConfig', { value, revision, secret }),
    continueAuth: (answer) => call('continueAuth', { answer }),
    cancelAuth: () => call('cancelAuth'),
    session: () => call('session'),
    testDelivery: () => call('testDelivery'),
    receipt: (testId, received) => call('receipt', { testId, received }),
    invoke: (action, input) => call('invoke', { action, input }),
    setDirty: dirty => call('setDirty', dirty), close: () => call('close')
  };
}

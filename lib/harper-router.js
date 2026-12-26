// Serialize configure/lint pairs across all extension surfaces. Cache only
// the worker's acknowledgement, never an extra copy of the Weirpack bytes.
export function createHarperRouter({ readConfiguration, send }) {
  let tail = Promise.resolve();
  let generation = 0;
  let configured = null;
  const pending = new Map();

  function enqueue(work) {
    const result = tail.then(work, work);
    tail = result.catch(() => {});
    return result;
  }

  function invalidate() {
    generation++;
    configured = null;
  }

  async function configure() {
    while (!configured) {
      const revision = generation;
      const config = await readConfiguration();
      if (revision !== generation) continue;
      const reply = await send({ type: "harper:configure", ...config });
      if (revision !== generation) continue;
      if (reply?.type !== "harper:configured") return reply;
      configured = reply;
    }
    return configured;
  }

  async function run(message, retry = true) {
    const active = await configure();
    if (active?.type !== "harper:configured") return active;
    const result = await send({
      ...message,
      dialect: active.dialect,
      configurationRevision: active.configurationRevision,
    });
    // The offscreen host and service worker can restart independently.
    if (retry && result?.type === "harper:error" && (result.error?.code === "stale_configuration"
      || (message.type === "harper:rules" && result.error?.code === "rules_failed"))) {
      invalidate();
      return run(message, false);
    }
    return result;
  }

  function forward(message) {
    if (message?.type === "harper:rules") return enqueue(() => run(message));
    if (message?.type !== "harper:lint") return send(message);

    // Supersede only queued work for this field. Other editors and an
    // already-running request keep their place in the queue.
    const scope = message.scopeId || "default";
    const token = Symbol();
    pending.set(scope, token);
    return enqueue(() => {
      if (pending.get(scope) !== token) return { type: "harper:stale", requestId: message.requestId };
      pending.delete(scope);
      return run(message);
    });
  }

  return { invalidate, configure: () => enqueue(configure), forward };
}

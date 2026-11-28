type WorkerReply = { id?: number; choice?: number | null; error?: string };

type PendingRequest = { resolve: (choice: number | null) => void; timer: number };
let worker: Worker | undefined;
let nextId = 1;
const pending = new Map<number, PendingRequest>();

function releaseWorker() {
  worker?.terminate();
  worker = undefined;
  for (const [id, request] of pending) {
    window.clearTimeout(request.timer);
    request.resolve(null);
    pending.delete(id);
  }
}

function getWorker(): Worker {
  if (!worker) {
    // The single-file build uses a relative base, including on GitHub Pages at /aquaslop/.
    const url = new URL(`${import.meta.env.BASE_URL}tinyai-v8/worker.js`, document.baseURI);
    worker = new Worker(url, { type: "classic", name: "tinyai-local-line-selector" });
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const { id, choice, error } = event.data || {};
      if (!id) return;
      const request = pending.get(id);
      if (!request) return;
      window.clearTimeout(request.timer);
      pending.delete(id);
      request.resolve(error ? null : (choice ?? null));
    };
    worker.onerror = () => releaseWorker();
  }
  return worker;
}

/** Rank only supplied authored lines. Worker output is an index, never generated dialogue. */
export function requestTinyAiLineChoice(input: string, choices: string[]): Promise<number | null> {
  if (choices.length < 2 || choices.length > 12) return Promise.resolve(null);
  const id = nextId++;
  return new Promise((resolve) => {
    let timer = 0;
    try {
      timer = window.setTimeout(() => {
        pending.delete(id);
        resolve(null);
        releaseWorker();
      }, 10_000);
      pending.set(id, { resolve, timer });
      getWorker().postMessage({ id, input: input.slice(0, 180), choices });
    } catch {
      if (timer) window.clearTimeout(timer);
      pending.delete(id);
      resolve(null);
    }
  });
}

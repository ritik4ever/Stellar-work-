/** Each reporter or test can own its own queue and timer. */
export function createMetricsClient<Sample>({
  isEnabled,
  send,
  flushIntervalMs = 5_000,
  maxQueue = 50,
}: {
  isEnabled: () => boolean;
  send: (samples: Sample[]) => void;
  flushIntervalMs?: number;
  maxQueue?: number;
}) {
  let queue: Sample[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush() {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (queue.length === 0) return;

    // Detach the batch before transport. Adjacent lifecycle events cannot send it twice.
    const batch = queue;
    queue = [];
    if (!isEnabled()) return;
    try {
      send(batch);
    } catch {
      // Telemetry never fails the calling user action.
    }
  }

  function report(sample: Sample) {
    if (!isEnabled()) return;
    queue.push(sample);
    if (queue.length >= maxQueue) {
      flush();
    } else if (timer === undefined) {
      timer = setTimeout(flush, flushIntervalMs);
    }
  }

  return { flush, report };
}

export class SideEffectQueue {
  constructor(options = {}) {
    this.send = options.send || defaultWebhookSend;
    this.retries = options.retries ?? 3;
    this.retryDelayMs = options.retryDelayMs ?? 50;
    this.alert = options.alert || ((job, error) => {
      console.error(`[SIDE_EFFECT_ALERT] ${job.type} ${job.id} failed: ${error.message}`);
    });
  }

  enqueue(job) {
    setImmediate(() => {
      void this.#process(job);
    });
  }

  async #process(job) {
    let attempt = 0;
    let lastError;

    while (attempt < this.retries) {
      attempt += 1;
      try {
        await this.send(job);
        return { ok: true, job, attempts: attempt };
      } catch (error) {
        lastError = error;
        if (attempt < this.retries) {
          await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * attempt));
        }
      }
    }

    this.alert(job, lastError);
    return { ok: false, job, attempts: attempt, error: lastError };
  }
}

async function defaultWebhookSend(job) {
  const url = process.env.SUBMISSION_WEBHOOK_URL;
  if (!url) {
    console.log(`[SIDE_EFFECT] Submission ${job.id} queued for notification (no webhook configured)`);
    return;
  }

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(job),
    signal: AbortSignal.timeout(Number(process.env.SIDE_EFFECT_TIMEOUT_MS || 1500)),
  });

  if (!response.ok) {
    throw new Error(`Webhook returned HTTP ${response.status}`);
  }
}

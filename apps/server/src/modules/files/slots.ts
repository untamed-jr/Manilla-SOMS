import { AppError } from '../../lib/errors.ts';

/**
 * Lets only `size` heavy jobs run at once. A job that cannot start within `maxWaitMs` is refused with SERVICE_BUSY
 * (503, "try again"), so nobody waits forever behind a slow file.
 */
export class Slots {
  private running = 0;
  private readonly waiting: (() => void)[] = [];
  private readonly size: number;
  private readonly maxWaitMs: number;
  private readonly busyMessage: string;

  constructor(size: number, maxWaitMs: number, busyMessage: string) {
    this.size = size;
    this.maxWaitMs = maxWaitMs;
    this.busyMessage = busyMessage;
  }

  async run<T>(job: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await job();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.running < this.size) {
      this.running++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      // The slot is handed over directly by release(), so `running` stays counted for the next job.
      const take = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        const at = this.waiting.indexOf(take);
        if (at >= 0) this.waiting.splice(at, 1);
        reject(new AppError('SERVICE_BUSY', this.busyMessage));
      }, this.maxWaitMs);
      this.waiting.push(take);
    });
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.running--;
  }
}

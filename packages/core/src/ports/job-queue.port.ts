export type JobStatus = 'pending' | 'running' | 'done' | 'dead_letter';

export interface QueuedJob<TPayload = unknown> {
  readonly id: string;
  readonly type: string;
  readonly payload: TPayload;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly status: JobStatus;
  readonly runAt: string;
  readonly lockedAt?: string | null;
  readonly lastError?: string | null;
}

export interface EnqueueJobInput<TPayload = unknown> {
  readonly type: string;
  readonly payload: TPayload;
  readonly maxAttempts?: number;
  readonly runAt?: string;
}

export interface JobQueuePort {
  enqueue<TPayload>(input: EnqueueJobInput<TPayload>): Promise<QueuedJob<TPayload>>;
  lease(workerId: string, batchSize?: number): Promise<readonly QueuedJob[]>;
  ack(jobId: string): Promise<void>;
  fail(jobId: string, reason: string): Promise<void>;
}

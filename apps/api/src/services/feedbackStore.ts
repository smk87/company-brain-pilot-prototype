import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Citation, FeedbackRecord, FeedbackRequest } from '@company-brain/shared';

export interface FeedbackStoreOptions {
  logPath: string;
  nowFn?: () => number;
}

const cloneCitation = (citation: Citation): Citation => ({
  doc_id: citation.doc_id,
  file_name: citation.file_name,
  ...(citation.drive_url ? { drive_url: citation.drive_url } : {}),
  title: citation.title,
  status: citation.status,
  owner: citation.owner,
  last_reviewed: citation.last_reviewed,
  ...(citation.access_group ? { access_group: citation.access_group } : {}),
});

export class FeedbackStore {
  private readonly logPath: string;
  private readonly nowFn: () => number;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(options: FeedbackStoreOptions) {
    this.logPath = options.logPath;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  getLogPath(): string {
    return this.logPath;
  }

  async append(input: FeedbackRequest): Promise<FeedbackRecord> {
    const trimmedComment = input.comment?.trim();
    const record: FeedbackRecord = {
      feedbackId: randomUUID(),
      createdAt: new Date(this.nowFn()).toISOString(),
      userId: input.userId.trim(),
      question: input.question.trim(),
      answer: input.answer.trim(),
      mode: input.mode,
      refused: input.refused,
      citations: input.citations.map(cloneCitation),
      reason: input.reason,
      ...(trimmedComment ? { comment: trimmedComment } : {}),
    };

    const writeOperation = async (): Promise<void> => {
      await mkdir(path.dirname(this.logPath), { recursive: true });
      await appendFile(this.logPath, `${JSON.stringify(record)}\n`, 'utf8');
    };

    const queuedWrite = this.writeQueue.then(writeOperation, writeOperation);
    this.writeQueue = queuedWrite.catch(() => {
      // Prevent one failed write from permanently poisoning subsequent appends.
    });
    await queuedWrite;

    return record;
  }
}

export const createFeedbackStore = (options: FeedbackStoreOptions): FeedbackStore =>
  new FeedbackStore(options);

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FeedbackRecord } from '@company-brain/shared';
import { describe, expect, it } from 'vitest';

import { createFeedbackStore } from '../src/services/feedbackStore.js';

describe('FeedbackStore', () => {
  it('creates missing parent directories and appends independent JSONL lines across writes', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'feedback-store-'));
    const logPath = path.join(tempDir, 'nested', 'logs', 'feedback.jsonl');
    let clock = 1_700_000_000_000;

    try {
      const store = createFeedbackStore({
        logPath,
        nowFn: () => {
          clock += 1_000;
          return clock;
        },
      });

      const first = await store.append({
        userId: ' u-nadia ',
        question: ' What is the onboarding checklist? ',
        answer: ' Follow step code OPS-V4-DRAFT. ',
        mode: 'groq',
        refused: false,
        citations: [
          {
            doc_id: 'DOC-002',
            file_name: 'Ops_Checklist_v4_DRAFT.md',
            drive_url: 'https://drive.google.com/file/d/doc-2/view',
            title: 'Operations Onboarding Checklist v4',
            status: 'Draft',
            owner: 'Nadia Rahman',
            last_reviewed: '',
            access_group: 'Ops',
          },
        ],
        reason: 'outdated_or_draft_source',
        comment: ' Cited a draft instead of v3 ',
      });

      const second = await store.append({
        userId: 'u-priya',
        question: 'What are Vendor Z terms?',
        answer: 'I do not know.',
        mode: 'refusal',
        refused: true,
        citations: [],
        reason: 'false_refusal',
        comment: '   ',
      });

      expect(first.feedbackId).toBeTruthy();
      expect(second.feedbackId).toBeTruthy();
      expect(first.feedbackId).not.toBe(second.feedbackId);
      expect(first.createdAt).toBe(new Date(1_700_000_001_000).toISOString());
      expect(second.createdAt).toBe(new Date(1_700_000_002_000).toISOString());
      expect(first.comment).toBe('Cited a draft instead of v3');
      expect(second).not.toHaveProperty('comment');

      const rawLog = await readFile(logPath, 'utf8');
      const lines = rawLog.trim().split('\n');
      expect(lines).toHaveLength(2);

      const parsedFirst = JSON.parse(lines[0]) as FeedbackRecord;
      const parsedSecond = JSON.parse(lines[1]) as FeedbackRecord;
      expect(parsedFirst).toEqual(first);
      expect(parsedSecond).toEqual(second);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

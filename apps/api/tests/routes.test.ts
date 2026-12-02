import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  AskResponse,
  DocumentRecord,
  FeedbackRecord,
  HealthResponse,
  SyncResponse,
  UserProfile,
} from '@company-brain/shared';
import { describe, expect, it } from 'vitest';

import { buildApp } from '../src/app.js';
import type { LlmInvokeFn } from '../src/services/qaGraph.js';
import { createMockDriveFetch } from './helpers/mockDriveFetch.js';

const mockLlmInvoke: LlmInvokeFn = (messages) => {
  const rawContent: unknown = messages[1].content;
  const content = typeof rawContent === 'string' ? rawContent : '';
  return Promise.resolve(`Synthesized:\n${content}`);
};

const buildFixtureApp = (
  nowFn?: () => number,
  includeLlm = true,
  feedbackLogPath?: string,
) => {
  const mockDrive = createMockDriveFetch({
    usersCsv: [
      'user_id,name,title,role,email,access_groups',
      'u-nadia,Nadia Rahman,Operations Manager,Member,nadia@cedarline.test,Everyone; Ops',
      'u-priya,Priya Nair,Finance Coordinator,Member,priya@cedarline.test,Everyone; Finance',
      'u-tariq,Tariq Haddad,Head of Operations,Admin,tariq@cedarline.test,Everyone; Ops; Finance',
    ].join('\n'),
    manifestCsv: [
      'doc_id,file_name,title,owner,status,last_modified,last_reviewed,access_group',
      'DOC-001,Ops_Checklist_v3.md,Operations Onboarding Checklist v3,Nadia Rahman,Approved,2026-01-10,2026-02-01,Ops',
      'DOC-002,Ops_Checklist_v4_DRAFT.md,Operations Onboarding Checklist v4,Nadia Rahman,Draft,2026-03-01,,Ops',
      'DOC-007,Vendor_Z_Payment_Terms.md,Vendor Z Payment Terms Agreement,Priya Nair,Approved,2026-02-12,2026-02-15,Finance',
      'DOC-009,Public_Holiday_Calendar.md,Cedarline Holiday Calendar,Tariq Haddad,Approved,2026-01-01,2026-01-15,Everyone',
    ].join('\n'),
    docs: [
      {
        name: 'Ops_Checklist_v3.md',
        content: '# Operations Onboarding Checklist v3\nFollow step code OPS-V3-2026.',
      },
      {
        name: 'Ops_Checklist_v4_DRAFT.md',
        content: '# Operations Onboarding Checklist v4\nDraft step code OPS-V4-DRAFT.',
      },
      {
        name: 'Vendor_Z_Payment_Terms.md',
        content: '# Vendor Z Payment Terms Agreement\nVendor Z invoices are due Net 45.',
      },
      {
        name: 'Public_Holiday_Calendar.md',
        content:
          '# Cedarline Holiday Calendar\nCompany offices observe standard federal holidays.',
      },
    ],
  });

  return {
    mockDrive,
    start: () =>
      buildApp(
        {
          googleDriveFolderId: 'drive-root-123',
          googleDriveApiKey: 'test-api-key',
          driveSyncTtlMs: 60_000,
          groqApiKey: includeLlm ? 'test-groq-key' : '',
          ...(feedbackLogPath ? { feedbackLogPath } : {}),
        },
        {
          fetchFn: mockDrive.fetchFn,
          nowFn,
          llmInvoke: includeLlm ? mockLlmInvoke : undefined,
        },
      ),
  };
};

describe('API routes', () => {
  it('GET /api/users returns all loaded users with roles and access_groups', async () => {
    const { start } = buildFixtureApp();
    const { app } = await start();

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/users',
      });

      expect(response.statusCode).toBe(200);
      const users = response.json<UserProfile[]>();
      expect(users.map((u) => u.user_id)).toEqual(['u-nadia', 'u-priya', 'u-tariq']);
      expect(users.find((u) => u.user_id === 'u-tariq')?.role).toBe('Admin');
    } finally {
      await app.close();
    }
  });

  it('GET /api/documents filters strictly by userId access groups and validates userId', async () => {
    const { start } = buildFixtureApp();
    const { app } = await start();

    try {
      const missingQuery = await app.inject({
        method: 'GET',
        url: '/api/documents',
      });
      expect(missingQuery.statusCode).toBe(400);

      const unknownUser = await app.inject({
        method: 'GET',
        url: '/api/documents?userId=u-unknown',
      });
      expect(unknownUser.statusCode).toBe(404);

      const nadiaDocsRes = await app.inject({
        method: 'GET',
        url: '/api/documents?userId=u-nadia',
      });
      expect(nadiaDocsRes.statusCode).toBe(200);
      expect(nadiaDocsRes.json<DocumentRecord[]>().map((d) => d.doc_id)).toEqual([
        'DOC-001',
        'DOC-002',
        'DOC-009',
      ]);

      const priyaDocsRes = await app.inject({
        method: 'GET',
        url: '/api/documents?userId=u-priya',
      });
      expect(priyaDocsRes.statusCode).toBe(200);
      expect(priyaDocsRes.json<DocumentRecord[]>().map((d) => d.doc_id)).toEqual([
        'DOC-007',
        'DOC-009',
      ]);
    } finally {
      await app.close();
    }
  });

  it('POST /api/ask reads latest users.csv from Google Drive immediately within TTL', async () => {
    let clock = 1_000;
    const { mockDrive, start } = buildFixtureApp(() => clock);
    const { app } = await start();

    try {
      clock += 1_000; // Still well within 60_000ms TTL.
      const beforeEdit = await app.inject({
        method: 'POST',
        url: '/api/ask',
        payload: {
          userId: 'u-priya',
          question: 'What are the payment terms for Vendor Z?',
        },
      });
      expect(beforeEdit.statusCode).toBe(200);
      expect(beforeEdit.json<AskResponse>().refused).toBe(false);
      expect(beforeEdit.json<AskResponse>().citations.map((c) => c.doc_id)).toEqual([
        'DOC-007',
      ]);

      // Remove Finance directly in Drive users.csv without waiting for TTL or calling POST /api/sync.
      mockDrive.dataset.usersCsv = [
        'user_id,name,title,role,email,access_groups',
        'u-nadia,Nadia Rahman,Operations Manager,Member,nadia@cedarline.test,Everyone; Ops',
        'u-priya,Priya Nair,Finance Coordinator,Member,priya@cedarline.test,Everyone',
        'u-tariq,Tariq Haddad,Head of Operations,Admin,tariq@cedarline.test,Everyone; Ops; Finance',
      ].join('\n');

      clock += 1_000;
      const afterRevokeInDrive = await app.inject({
        method: 'POST',
        url: '/api/ask',
        payload: {
          userId: 'u-priya',
          question: 'What are the payment terms for Vendor Z?',
        },
      });
      expect(afterRevokeInDrive.statusCode).toBe(200);
      expect(afterRevokeInDrive.json<AskResponse>().refused).toBe(true);
      expect(afterRevokeInDrive.json<AskResponse>().citations).toEqual([]);

      // Restore Finance directly in Drive users.csv -> immediately allowed on next question.
      mockDrive.dataset.usersCsv = [
        'user_id,name,title,role,email,access_groups',
        'u-nadia,Nadia Rahman,Operations Manager,Member,nadia@cedarline.test,Everyone; Ops',
        'u-priya,Priya Nair,Finance Coordinator,Member,priya@cedarline.test,Everyone; Finance',
        'u-tariq,Tariq Haddad,Head of Operations,Admin,tariq@cedarline.test,Everyone; Ops; Finance',
      ].join('\n');

      clock += 1_000;
      const afterRestoreInDrive = await app.inject({
        method: 'POST',
        url: '/api/ask',
        payload: {
          userId: 'u-priya',
          question: 'What are the payment terms for Vendor Z?',
        },
      });
      expect(afterRestoreInDrive.statusCode).toBe(200);
      expect(afterRestoreInDrive.json<AskResponse>().refused).toBe(false);
      expect(
        afterRestoreInDrive.json<AskResponse>().citations.map((c) => c.doc_id),
      ).toEqual(['DOC-007']);
    } finally {
      await app.close();
    }
  });

  it('GET /api/sync and POST /api/sync refresh Google Drive data immediately', async () => {
    const { mockDrive, start } = buildFixtureApp();
    const { app } = await start();

    try {
      const initialSyncRes = await app.inject({
        method: 'GET',
        url: '/api/sync',
      });
      expect(initialSyncRes.statusCode).toBe(200);
      const initialSync = initialSyncRes.json<SyncResponse>();
      expect(initialSync.configured).toBe(true);
      expect(initialSync.userCount).toBe(3);
      expect(initialSync.documentCount).toBe(4);

      // Add a new Everyone document in Google Drive and trigger manual POST /api/sync.
      mockDrive.dataset.manifestCsv +=
        '\nDOC-010,New_Remote_Policy.md,Remote Work Policy,Tariq Haddad,Approved,2026-02-22,2026-02-22,Everyone';
      mockDrive.dataset.docs?.push({
        name: 'New_Remote_Policy.md',
        content: '# Remote Work Policy\nStaff may work remotely up to 2 days weekly.',
      });

      const refreshRes = await app.inject({
        method: 'POST',
        url: '/api/sync',
      });
      expect(refreshRes.statusCode).toBe(200);
      const refreshBody = refreshRes.json<SyncResponse>();
      expect(refreshBody.documentCount).toBe(5);

      const priyaDocsRes = await app.inject({
        method: 'GET',
        url: '/api/documents?userId=u-priya',
      });
      expect(priyaDocsRes.json<DocumentRecord[]>().map((d) => d.doc_id)).toEqual([
        'DOC-007',
        'DOC-009',
        'DOC-010',
      ]);
    } finally {
      await app.close();
    }
  });

  it('POST /api/ask validates payloads and handles unknown users and trusted answers', async () => {
    const { start } = buildFixtureApp();
    const { app } = await start();

    try {
      const invalidBody = await app.inject({
        method: 'POST',
        url: '/api/ask',
        payload: { userId: 'u-nadia', question: '   ' },
      });
      expect(invalidBody.statusCode).toBe(400);

      const unknownUser = await app.inject({
        method: 'POST',
        url: '/api/ask',
        payload: {
          userId: 'u-missing',
          question: 'What is the onboarding checklist?',
        },
      });
      expect(unknownUser.statusCode).toBe(404);

      const opsAsk = await app.inject({
        method: 'POST',
        url: '/api/ask',
        payload: {
          userId: 'u-nadia',
          question: 'What is the current operations onboarding checklist?',
        },
      });
      expect(opsAsk.statusCode).toBe(200);
      const opsBody = opsAsk.json<AskResponse>();
      expect(opsBody.refused).toBe(false);
      expect(opsBody.mode).toBe('groq');
      expect(opsBody.answer).toContain('OPS-V3-2026');
      expect(opsBody.citations.map((c) => c.doc_id)).toEqual(['DOC-001']);
    } finally {
      await app.close();
    }
  });

  it('POST /api/ask returns 503 when GROQ_API_KEY is missing and documents match', async () => {
    const { start } = buildFixtureApp(undefined, false);
    const { app } = await start();

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/ask',
        payload: {
          userId: 'u-nadia',
          question: 'What is the current operations onboarding checklist?',
        },
      });
      expect(response.statusCode).toBe(503);
      expect(response.json<{ error: string }>().error).toContain('GROQ_API_KEY');
    } finally {
      await app.close();
    }
  });

  it('POST /api/feedback validates payloads, enforces live users.csv, and persists JSONL records', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'routes-feedback-'));
    const feedbackLogPath = path.join(tempDir, 'logs', 'feedback.jsonl');
    const { mockDrive, start } = buildFixtureApp(undefined, true, feedbackLogPath);
    const { app } = await start();

    try {
      const invalidMissingQuestion = await app.inject({
        method: 'POST',
        url: '/api/feedback',
        payload: {
          userId: 'u-nadia',
          question: '   ',
          answer: 'Some answer',
          mode: 'groq',
          refused: false,
          citations: [],
          reason: 'incorrect_answer',
        },
      });
      expect(invalidMissingQuestion.statusCode).toBe(400);

      const invalidReason = await app.inject({
        method: 'POST',
        url: '/api/feedback',
        payload: {
          userId: 'u-nadia',
          question: 'What is the onboarding checklist?',
          answer: 'Some answer',
          mode: 'groq',
          refused: false,
          citations: [],
          reason: 'unsupported_reason',
        },
      });
      expect(invalidReason.statusCode).toBe(400);

      const unknownUser = await app.inject({
        method: 'POST',
        url: '/api/feedback',
        payload: {
          userId: 'u-missing',
          question: 'What is the onboarding checklist?',
          answer: 'Some answer',
          mode: 'groq',
          refused: false,
          citations: [],
          reason: 'incorrect_answer',
        },
      });
      expect(unknownUser.statusCode).toBe(404);

      // Verify rejected requests wrote nothing to feedbackLogPath.
      await expect(access(feedbackLogPath)).rejects.toThrow();

      const groqFeedbackRes = await app.inject({
        method: 'POST',
        url: '/api/feedback',
        payload: {
          userId: 'u-nadia',
          question: 'What is the current operations onboarding checklist?',
          answer: 'Follow OPS-V3-2026.',
          mode: 'groq',
          refused: false,
          citations: [
            {
              doc_id: 'DOC-001',
              file_name: 'Ops_Checklist_v3.md',
              title: 'Operations Onboarding Checklist v3',
              status: 'Approved',
              owner: 'Nadia Rahman',
              last_reviewed: '2026-02-01',
              access_group: 'Ops',
            },
          ],
          reason: 'incorrect_answer',
          comment: 'Missed escalation step 4.',
        },
      });
      expect(groqFeedbackRes.statusCode).toBe(201);
      const groqRecord = groqFeedbackRes.json<FeedbackRecord>();
      expect(groqRecord.feedbackId).toBeTruthy();
      expect(groqRecord.createdAt).toBeTruthy();
      expect(groqRecord.comment).toBe('Missed escalation step 4.');

      const refusalFeedbackRes = await app.inject({
        method: 'POST',
        url: '/api/feedback',
        payload: {
          userId: 'u-priya',
          question: 'What are Vendor Z terms?',
          answer: "I don't know based on authorized documents.",
          mode: 'refusal',
          refused: true,
          citations: [],
          reason: 'false_refusal',
        },
      });
      expect(refusalFeedbackRes.statusCode).toBe(201);
      const refusalRecord = refusalFeedbackRes.json<FeedbackRecord>();
      expect(refusalRecord.mode).toBe('refusal');
      expect(refusalRecord.refused).toBe(true);
      expect(refusalRecord.citations).toEqual([]);

      // Remove u-priya from Drive users.csv -> immediate 404 on next feedback call.
      mockDrive.dataset.usersCsv = [
        'user_id,name,title,role,email,access_groups',
        'u-nadia,Nadia Rahman,Operations Manager,Member,nadia@cedarline.test,Everyone; Ops',
        'u-tariq,Tariq Haddad,Head of Operations,Admin,tariq@cedarline.test,Everyone; Ops; Finance',
      ].join('\n');

      const removedUserRes = await app.inject({
        method: 'POST',
        url: '/api/feedback',
        payload: {
          userId: 'u-priya',
          question: 'What are Vendor Z terms?',
          answer: "I don't know.",
          mode: 'refusal',
          refused: true,
          citations: [],
          reason: 'false_refusal',
        },
      });
      expect(removedUserRes.statusCode).toBe(404);

      const logContent = await readFile(feedbackLogPath, 'utf8');
      const lines = logContent.trim().split('\n');
      expect(lines).toHaveLength(2);
      expect(JSON.parse(lines[0])).toEqual(groqRecord);
      expect(JSON.parse(lines[1])).toEqual(refusalRecord);
    } finally {
      await app.close();
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('serves /api/health immediately with deferInitialSync and awaits initial sync for data routes', async () => {
    const mockDrive = createMockDriveFetch({
      usersCsv: [
        'user_id,name,title,role,email,access_groups',
        'u-nadia,Nadia Rahman,Operations Manager,Member,nadia@cedarline.test,Everyone; Ops',
      ].join('\n'),
      manifestCsv: [
        'doc_id,file_name,title,owner,status,last_modified,last_reviewed,access_group',
        'DOC-001,Ops_Checklist_v3.md,Operations Onboarding Checklist v3,Nadia Rahman,Approved,2026-01-10,2026-02-01,Ops',
      ].join('\n'),
      docs: [
        {
          name: 'Ops_Checklist_v3.md',
          content: '# Operations Onboarding Checklist v3\nFollow step code OPS-V3-2026.',
        },
      ],
    });

    let releaseDrive!: () => void;
    const driveGate = new Promise<void>((resolve) => {
      releaseDrive = resolve;
    });

    const gatedFetch: typeof fetch = async (input, init) => {
      await driveGate;
      return mockDrive.fetchFn(input, init);
    };

    const { app, dataStore } = await buildApp(
      {
        googleDriveFolderId: 'drive-root-123',
        googleDriveApiKey: 'test-api-key',
        driveSyncTtlMs: 60_000,
      },
      {
        fetchFn: gatedFetch,
        deferInitialSync: true,
      },
    );

    try {
      expect(mockDrive.getListCallCount()).toBe(0);

      const initialSyncPromise = dataStore.ensureFresh();

      const healthRes = await app.inject({
        method: 'GET',
        url: '/api/health',
      });
      expect(healthRes.statusCode).toBe(200);
      expect(healthRes.json<HealthResponse>().status).toBe('ok');

      const usersPromise = app.inject({
        method: 'GET',
        url: '/api/users',
      });
      const syncPromise = app.inject({
        method: 'GET',
        url: '/api/sync',
      });

      // Allow Fastify's inject pipeline to enter the route handlers while Drive is still blocked.
      await new Promise((resolve) => setTimeout(resolve, 10));
      releaseDrive();
      await initialSyncPromise;

      const [usersRes, syncRes] = await Promise.all([usersPromise, syncPromise]);
      expect(usersRes.statusCode).toBe(200);
      expect(usersRes.json<UserProfile[]>().map((u) => u.user_id)).toEqual(['u-nadia']);

      expect(syncRes.statusCode).toBe(200);
      expect(syncRes.json<SyncResponse>().userCount).toBe(1);
      expect(syncRes.json<SyncResponse>().documentCount).toBe(1);
      expect(mockDrive.getListCallCount()).toBe(2);
    } finally {
      releaseDrive();
      await app.close();
    }
  });
});

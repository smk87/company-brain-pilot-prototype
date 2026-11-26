import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AskResponse, DocumentRecord, UserProfile } from '@company-brain/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../src/app.js';

const tempDirs: string[] = [];

const createFixtureDataDir = async (): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'company-brain-routes-'));
  tempDirs.push(dir);

  const docsDir = path.join(dir, 'documents');
  await mkdir(docsDir, { recursive: true });

  await writeFile(
    path.join(dir, 'users.csv'),
    [
      'user_id,name,title,role,email,access_groups',
      'u-nadia,Nadia Rahman,Operations Manager,Member,nadia@cedarline.test,Everyone; Ops',
      'u-priya,Priya Nair,Finance Coordinator,Member,priya@cedarline.test,Everyone; Finance',
      'u-tariq,Tariq Haddad,Head of Operations,Admin,tariq@cedarline.test,Everyone; Ops; Finance',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    path.join(dir, 'manifest.csv'),
    [
      'doc_id,file_name,title,owner,status,last_modified,last_reviewed,access_group',
      'DOC-001,Ops_Checklist_v3.md,Operations Onboarding Checklist v3,Nadia Rahman,Approved,2026-01-10,2026-02-01,Ops',
      'DOC-002,Ops_Checklist_v4_DRAFT.md,Operations Onboarding Checklist v4,Nadia Rahman,Draft,2026-03-01,,Ops',
      'DOC-007,Vendor_Z_Payment_Terms.md,Vendor Z Payment Terms Agreement,Priya Nair,Approved,2026-02-12,2026-02-15,Finance',
      'DOC-009,Public_Holiday_Calendar.md,Cedarline Holiday Calendar,Tariq Haddad,Approved,2026-01-01,2026-01-15,Everyone',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    path.join(docsDir, 'Ops_Checklist_v3.md'),
    '# Operations Onboarding Checklist v3\nFollow step code OPS-V3-2026.',
    'utf8',
  );
  await writeFile(
    path.join(docsDir, 'Ops_Checklist_v4_DRAFT.md'),
    '# Operations Onboarding Checklist v4\nDraft step code OPS-V4-DRAFT.',
    'utf8',
  );
  await writeFile(
    path.join(docsDir, 'Vendor_Z_Payment_Terms.md'),
    '# Vendor Z Payment Terms Agreement\nVendor Z invoices are due Net 45.',
    'utf8',
  );
  await writeFile(
    path.join(docsDir, 'Public_Holiday_Calendar.md'),
    '# Cedarline Holiday Calendar\nCompany offices observe standard federal holidays.',
    'utf8',
  );

  return dir;
};

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('API routes', () => {
  it('GET /api/users returns all loaded users with roles and access_groups', async () => {
    const dataDir = await createFixtureDataDir();
    const { app } = await buildApp({ dataDir });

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
    const dataDir = await createFixtureDataDir();
    const { app } = await buildApp({ dataDir });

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
      const nadiaDocs = nadiaDocsRes.json<DocumentRecord[]>();
      expect(nadiaDocs.map((d) => d.doc_id)).toEqual(['DOC-001', 'DOC-002', 'DOC-009']);

      const priyaDocsRes = await app.inject({
        method: 'GET',
        url: '/api/documents?userId=u-priya',
      });
      expect(priyaDocsRes.statusCode).toBe(200);
      const priyaDocs = priyaDocsRes.json<DocumentRecord[]>();
      expect(priyaDocs.map((d) => d.doc_id)).toEqual(['DOC-007', 'DOC-009']);
    } finally {
      await app.close();
    }
  });

  it('PATCH /api/users/:userId/access-groups enforces Admin role and takes immediate effect on POST /api/ask', async () => {
    const dataDir = await createFixtureDataDir();
    const { app } = await buildApp({ dataDir });

    try {
      // Priya with Finance access can ask about Vendor Z payment terms.
      const allowedAsk = await app.inject({
        method: 'POST',
        url: '/api/ask',
        payload: {
          userId: 'u-priya',
          question: 'What are the payment terms for Vendor Z?',
        },
      });
      expect(allowedAsk.statusCode).toBe(200);
      const allowedBody = allowedAsk.json<AskResponse>();
      expect(allowedBody.refused).toBe(false);
      expect(allowedBody.citations.map((c) => c.doc_id)).toEqual(['DOC-007']);

      // Member Nadia cannot update Priya's access groups -> 403.
      const forbiddenPatch = await app.inject({
        method: 'PATCH',
        url: '/api/users/u-priya/access-groups',
        payload: {
          actorUserId: 'u-nadia',
          accessGroups: ['Everyone'],
        },
      });
      expect(forbiddenPatch.statusCode).toBe(403);

      // Unknown target user -> 404.
      const unknownTargetPatch = await app.inject({
        method: 'PATCH',
        url: '/api/users/u-nobody/access-groups',
        payload: {
          actorUserId: 'u-tariq',
          accessGroups: ['Everyone'],
        },
      });
      expect(unknownTargetPatch.statusCode).toBe(404);

      // Admin Tariq removes Finance from Priya -> 200.
      const adminPatch = await app.inject({
        method: 'PATCH',
        url: '/api/users/u-priya/access-groups',
        payload: {
          actorUserId: 'u-tariq',
          accessGroups: ['Everyone'],
        },
      });
      expect(adminPatch.statusCode).toBe(200);
      const updatedPriya = adminPatch.json<UserProfile>();
      expect(updatedPriya.access_groups).toEqual(['Everyone']);

      // Authorized documents reflect change immediately.
      const priyaDocsAfter = await app.inject({
        method: 'GET',
        url: '/api/documents?userId=u-priya',
      });
      expect(priyaDocsAfter.json<DocumentRecord[]>().map((d) => d.doc_id)).toEqual([
        'DOC-009',
      ]);

      // Next POST /api/ask from Priya for Vendor Z is immediately refused with zero citations.
      const deniedAfterPatch = await app.inject({
        method: 'POST',
        url: '/api/ask',
        payload: {
          userId: 'u-priya',
          question: 'What are the payment terms for Vendor Z?',
        },
      });
      expect(deniedAfterPatch.statusCode).toBe(200);
      const deniedBody = deniedAfterPatch.json<AskResponse>();
      expect(deniedBody.refused).toBe(true);
      expect(deniedBody.mode).toBe('refusal');
      expect(deniedBody.citations).toEqual([]);
      expect(deniedBody.answer.toLowerCase()).toContain("i don't know");
    } finally {
      await app.close();
    }
  });

  it('POST /api/ask validates payloads and handles unknown users and trusted answers', async () => {
    const dataDir = await createFixtureDataDir();
    const { app } = await buildApp({ dataDir });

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
      expect(opsBody.answer).toContain('OPS-V3-2026');
      expect(opsBody.citations.map((c) => c.doc_id)).toEqual(['DOC-001']);
    } finally {
      await app.close();
    }
  });
});

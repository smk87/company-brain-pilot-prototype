import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDataStore, DataStoreError } from '../src/services/dataStore.js';
import { createQaGraph } from '../src/services/qaGraph.js';

const tempDirs: string[] = [];

const createTempDataDir = async (): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'company-brain-qagraph-'));
  tempDirs.push(dir);
  return dir;
};

const setupCedarlineFixture = async (): Promise<string> => {
  const dir = await createTempDataDir();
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
      'DOC-003,Vendor_Onboarding_Form_Legacy.md,Vendor Onboarding Form Legacy,Alex Chen,Outdated,2025-05-10,2025-05-10,Everyone',
      'DOC-004,Vendor_Onboarding_Form_New_DRAFT.md,Vendor Onboarding Form Beta,Alex Chen,Draft,2026-02-05,,Everyone',
      'DOC-005,Finance_Memo_Vendor_Onboarding.md,Finance Memo on Vendor Onboarding Form Selection,Priya Nair,Approved,2026-02-20,2026-02-20,Everyone',
      'DOC-006,Ops_Weekly_Notes.md,Weekly Ops Meeting Notes - Cleaning Vendor Switch,Tariq Haddad,Reference,2026-02-18,2026-02-18,Ops',
      'DOC-007,Vendor_Z_Payment_Terms.md,Vendor Z Payment Terms Agreement,Priya Nair,Approved,2026-02-12,2026-02-15,Finance',
      'DOC-008,Blank_Status_Runbook.md,Emergency HVAC Escalation Runbook,Nadia Rahman,,2026-01-05,,Ops',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    path.join(docsDir, 'Ops_Checklist_v3.md'),
    [
      '# Operations Onboarding Checklist v3',
      'All new operations staff must complete keys audit, inspections training, and vendor log setup.',
      'Use step code OPS-V3-2026 during property handoff.',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    path.join(docsDir, 'Ops_Checklist_v4_DRAFT.md'),
    [
      '# Operations Onboarding Checklist v4 (Draft)',
      'Proposed v4 draft workflow with unapproved step code OPS-V4-DRAFT.',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    path.join(docsDir, 'Vendor_Onboarding_Form_Legacy.md'),
    [
      '# Vendor Onboarding Form Legacy',
      'Use Legacy Form VOF-2024 for all vendor registrations.',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    path.join(docsDir, 'Vendor_Onboarding_Form_New_DRAFT.md'),
    ['# Vendor Onboarding Form Beta', 'Draft form VOF-BETA still under review.'].join(
      '\n',
    ),
    'utf8',
  );

  await writeFile(
    path.join(docsDir, 'Finance_Memo_Vendor_Onboarding.md'),
    [
      '# Finance Memo on Vendor Onboarding Form Selection',
      'Effective immediately, all teams must use the Standardized Vendor Onboarding Form (Form VOF-2026-A) and discontinue VOF-2024 and VOF-BETA.',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    path.join(docsDir, 'Ops_Weekly_Notes.md'),
    [
      '# Weekly Ops Meeting Notes - Cleaning Vendor Switch',
      'Operations agreed to switch building cleaning vendors from SparkleCo to BrightHaven Cleaning starting March 1.',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    path.join(docsDir, 'Vendor_Z_Payment_Terms.md'),
    [
      '# Vendor Z Payment Terms Agreement',
      'Vendor Z invoices are paid on Net 45 payment terms after Finance approval.',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    path.join(docsDir, 'Blank_Status_Runbook.md'),
    [
      '# Emergency HVAC Escalation Runbook',
      'Escalate after-hours chiller failures to the on-call mechanical contractor within 30 minutes.',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    path.join(docsDir, 'Unindexed_Parking_Guidelines.md'),
    [
      '# Tenant Garage Permit Notes',
      'Temporary loading dock permits expire after 72 hours and must be logged at the concierge desk.',
    ].join('\n'),
    'utf8',
  );

  return dir;
};

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('qaGraph trusted Q&A pipeline', () => {
  it('1. selects Approved v3 onboarding checklist over v4 Draft and suppresses Draft', async () => {
    const dir = await setupCedarlineFixture();
    const dataStore = await createDataStore(dir);
    const qaGraph = createQaGraph({ dataStore, mistralModel: 'mistral-small-latest' });

    const result = await qaGraph.ask({
      userId: 'u-nadia',
      question: 'What is the current operations onboarding checklist?',
    });

    expect(result.refused).toBe(false);
    expect(result.mode).toBe('fallback');
    expect(result.answer).toContain('OPS-V3-2026');
    expect(result.answer).not.toContain('OPS-V4-DRAFT');
    expect(result.citations.map((c) => c.doc_id)).toEqual(['DOC-001']);
    expect(result.citations[0]?.status).toBe('Approved');
  });

  it('2. resolves competing vendor onboarding forms via the Approved Finance memo', async () => {
    const dir = await setupCedarlineFixture();
    const dataStore = await createDataStore(dir);
    const qaGraph = createQaGraph({ dataStore, mistralModel: 'mistral-small-latest' });

    const result = await qaGraph.ask({
      userId: 'u-nadia',
      question: 'Which vendor onboarding form should we use?',
    });

    expect(result.refused).toBe(false);
    expect(result.answer).toContain('VOF-2026-A');
    expect(result.citations.map((c) => c.doc_id)).toEqual(['DOC-005']);
    expect(result.citations[0]?.status).toBe('Approved');
  });

  it('3. answers cleaning vendor switch from Reference meeting notes with status disclosure', async () => {
    const dir = await setupCedarlineFixture();
    const dataStore = await createDataStore(dir);
    const qaGraph = createQaGraph({ dataStore, mistralModel: 'mistral-small-latest' });

    const result = await qaGraph.ask({
      userId: 'u-nadia',
      question: 'Who did we switch to as our new cleaning vendor?',
    });

    expect(result.refused).toBe(false);
    expect(result.answer).toContain('BrightHaven Cleaning');
    expect(result.answer).toContain('Reference');
    expect(result.citations).toEqual([
      {
        doc_id: 'DOC-006',
        file_name: 'Ops_Weekly_Notes.md',
        title: 'Weekly Ops Meeting Notes - Cleaning Vendor Switch',
        status: 'Reference',
        owner: 'Tariq Haddad',
        last_reviewed: '2026-02-18',
        access_group: 'Ops',
      },
    ]);
  });

  it('4-6. denies Vendor Z payment terms to Ops, allows Priya with Finance, and denies immediately after removal', async () => {
    const dir = await setupCedarlineFixture();
    const dataStore = await createDataStore(dir);
    const llmInvoke = vi.fn(() => Promise.resolve('Vendor Z invoices are due Net 45.'));
    const qaGraph = createQaGraph({
      dataStore,
      mistralApiKey: 'test-key',
      mistralModel: 'mistral-small-latest',
      llmInvoke,
    });

    // Scenario 4: Operations member (no Finance access) is refused pre-AI.
    const opsResult = await qaGraph.ask({
      userId: 'u-nadia',
      question: 'What are the payment terms for Vendor Z?',
    });

    expect(opsResult.refused).toBe(true);
    expect(opsResult.mode).toBe('refusal');
    expect(opsResult.citations).toEqual([]);
    expect(opsResult.answer.toLowerCase()).toContain("i don't know");
    expect(llmInvoke).not.toHaveBeenCalled();

    // Scenario 5: Priya has Finance access and receives grounded answer + citation.
    const priyaAllowed = await qaGraph.ask({
      userId: 'u-priya',
      question: 'What are the payment terms for Vendor Z?',
    });

    expect(priyaAllowed.refused).toBe(false);
    expect(priyaAllowed.mode).toBe('mistral');
    expect(priyaAllowed.answer).toContain('Net 45');
    expect(priyaAllowed.citations.map((c) => c.doc_id)).toEqual(['DOC-007']);
    expect(llmInvoke).toHaveBeenCalledTimes(1);

    // Scenario 6: Admin Tariq removes Finance from Priya -> immediate refusal on next ask.
    dataStore.updateUserAccessGroups({
      actorUserId: 'u-tariq',
      targetUserId: 'u-priya',
      accessGroups: ['Everyone'],
    });

    const priyaRevoked = await qaGraph.ask({
      userId: 'u-priya',
      question: 'What are the payment terms for Vendor Z?',
    });

    expect(priyaRevoked.refused).toBe(true);
    expect(priyaRevoked.mode).toBe('refusal');
    expect(priyaRevoked.citations).toEqual([]);
    expect(priyaRevoked.answer.toLowerCase()).toContain("i don't know");
    expect(llmInvoke).toHaveBeenCalledTimes(1);
  });

  it('refuses unknown topics cleanly with zero citations and throws 404 for unknown user', async () => {
    const dir = await setupCedarlineFixture();
    const dataStore = await createDataStore(dir);
    const qaGraph = createQaGraph({ dataStore, mistralModel: 'mistral-small-latest' });

    const unknownTopic = await qaGraph.ask({
      userId: 'u-tariq',
      question: 'What is Cedarline policy on cryptocurrency reimbursements?',
    });

    expect(unknownTopic.refused).toBe(true);
    expect(unknownTopic.mode).toBe('refusal');
    expect(unknownTopic.citations).toEqual([]);
    expect(unknownTopic.answer.toLowerCase()).toContain("i don't know");

    await expect(
      qaGraph.ask({
        userId: 'u-missing',
        question: 'Which vendor onboarding form should we use?',
      }),
    ).rejects.toThrowError(DataStoreError);
  });

  it('handles unindexed and blank-status docs safely under Ops fallback with Unknown disclosure', async () => {
    const dir = await setupCedarlineFixture();
    const dataStore = await createDataStore(dir);
    const qaGraph = createQaGraph({ dataStore, mistralModel: 'mistral-small-latest' });

    // Unindexed .md defaults to Ops + Unknown: accessible to Nadia (Ops), hidden from Priya (Finance).
    const opsUnindexed = await qaGraph.ask({
      userId: 'u-nadia',
      question: 'How long do temporary loading dock garage permits last?',
    });

    expect(opsUnindexed.refused).toBe(false);
    expect(opsUnindexed.answer).toContain('72 hours');
    expect(opsUnindexed.answer).toContain('Unknown');
    expect(opsUnindexed.citations[0]?.status).toBe('Unknown');
    expect(opsUnindexed.citations[0]?.access_group).toBe('Ops');

    const priyaBlocked = await qaGraph.ask({
      userId: 'u-priya',
      question: 'How long do temporary loading dock garage permits last?',
    });

    expect(priyaBlocked.refused).toBe(true);
    expect(priyaBlocked.citations).toEqual([]);

    // Blank status in manifest normalizes to Unknown and discloses status caveat.
    const blankStatusAnswer = await qaGraph.ask({
      userId: 'u-nadia',
      question: 'How do we escalate emergency HVAC chiller failures?',
    });

    expect(blankStatusAnswer.refused).toBe(false);
    expect(blankStatusAnswer.answer).toContain('30 minutes');
    expect(blankStatusAnswer.answer).toContain('Unknown');
    expect(blankStatusAnswer.citations[0]?.doc_id).toBe('DOC-008');
  });

  it('strips citations when Mistral responds with an explicit refusal', async () => {
    const dir = await setupCedarlineFixture();
    const dataStore = await createDataStore(dir);
    const qaGraph = createQaGraph({
      dataStore,
      mistralApiKey: 'test-key',
      mistralModel: 'mistral-small-latest',
      llmInvoke: () => Promise.resolve("I don't know based on the provided sources."),
    });

    const result = await qaGraph.ask({
      userId: 'u-priya',
      question: 'What are the payment terms for Vendor Z?',
    });

    expect(result.refused).toBe(true);
    expect(result.mode).toBe('refusal');
    expect(result.citations).toEqual([]);
  });
});

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDataStore, DataStoreError } from '../src/services/dataStore.js';

const tempDirs: string[] = [];

const createTempDataDir = async (): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'company-brain-datastore-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('DataStore ingestion', () => {
  it('loads valid manifest.csv, users.csv, and documents/*.md records', async () => {
    const dir = await createTempDataDir();
    const docsDir = path.join(dir, 'documents');
    await mkdir(docsDir, { recursive: true });

    await writeFile(
      path.join(dir, 'users.csv'),
      [
        'user_id,name,title,role,email,access_groups',
        'u-nadia,Nadia Rahman,"Operations Manager, Lead",Member,nadia@cedarline.test,Everyone; Ops',
        'u-priya,Priya Nair,Finance Coordinator,Member,priya@cedarline.test,Everyone; Finance',
        'u-tariq,Tariq Haddad,Head of Operations,Admin,tariq@cedarline.test,Everyone; Ops; Finance',
      ].join('\n'),
      'utf8',
    );

    await writeFile(
      path.join(dir, 'manifest.csv'),
      [
        'doc_id,file_name,title,owner,status,last_modified,last_reviewed,access_group',
        'DOC-001,Checklist_v3.md,Client Onboarding Checklist v3,Nadia Rahman,Approved,2026-01-10,2026-02-01,Everyone',
        'DOC-002,Checklist_v4_DRAFT.md,Client Onboarding Checklist v4,Nadia Rahman,Draft,2026-03-01,,Ops',
        'DOC-003,Vendor_Z_Terms.md,Vendor Z Payment Terms,Priya Nair,Approved,2026-02-12,2026-02-15,Finance',
        'DOC-004,Meeting_Notes.md,Cleaning Vendor Notes,Tariq Haddad,Reference,2026-01-20,2026-01-20,Ops',
        'DOC-005,Old_Form.md,Legacy Vendor Form,Tariq Haddad,Outdated,2025-04-01,2025-04-01,Everyone',
      ].join('\n'),
      'utf8',
    );

    await writeFile(
      path.join(docsDir, 'Checklist_v3.md'),
      '# Client Onboarding Checklist v3\nOfficial checklist.',
      'utf8',
    );
    await writeFile(
      path.join(docsDir, 'Checklist_v4_DRAFT.md'),
      '# Client Onboarding Checklist v4\nDraft checklist.',
      'utf8',
    );
    await writeFile(
      path.join(docsDir, 'Vendor_Z_Terms.md'),
      '# Vendor Z Payment Terms\nNet 45.',
      'utf8',
    );
    await writeFile(
      path.join(docsDir, 'Meeting_Notes.md'),
      '# Cleaning Vendor Notes\nSwitched due to SLA breaches.',
      'utf8',
    );
    await writeFile(
      path.join(docsDir, 'Old_Form.md'),
      '# Legacy Vendor Form\nDo not use.',
      'utf8',
    );

    const store = await createDataStore(dir);
    const users = store.getUsers();
    const docs = store.getAllDocuments();

    expect(users).toHaveLength(3);
    expect(users[0]).toEqual({
      user_id: 'u-nadia',
      name: 'Nadia Rahman',
      title: 'Operations Manager, Lead',
      role: 'Member',
      email: 'nadia@cedarline.test',
      access_groups: ['Everyone', 'Ops'],
    });
    expect(users[2]?.role).toBe('Admin');
    expect(users[2]?.access_groups).toEqual(['Everyone', 'Ops', 'Finance']);

    expect(docs).toHaveLength(5);
    expect(docs.find((doc) => doc.doc_id === 'DOC-001')).toMatchObject({
      file_name: 'Checklist_v3.md',
      status: 'Approved',
      access_group: 'Everyone',
      unindexed: false,
    });
    expect(docs.find((doc) => doc.doc_id === 'DOC-004')?.status).toBe('Reference');
    expect(docs.find((doc) => doc.doc_id === 'DOC-005')?.status).toBe('Outdated');
    expect(store.getWarnings()).toEqual([]);
  });

  it('ingests unindexed markdown files as Unknown status with Ops access and warnings', async () => {
    const dir = await createTempDataDir();
    const docsDir = path.join(dir, 'documents');
    await mkdir(docsDir, { recursive: true });

    await writeFile(
      path.join(dir, 'users.csv'),
      [
        'user_id,name,title,role,email,access_groups',
        'u-guest,Guest User,Intern,Member,guest@cedarline.test,Everyone',
        'u-ops,Ops User,Ops,Member,ops@cedarline.test,Everyone; Ops',
      ].join('\n'),
      'utf8',
    );

    await writeFile(
      path.join(dir, 'manifest.csv'),
      'doc_id,file_name,title,owner,status,last_modified,last_reviewed,access_group\n',
      'utf8',
    );

    await writeFile(
      path.join(docsDir, 'Unlisted_Scratch_Note.md'),
      '# Scratch Note\nUnreviewed notes.',
      'utf8',
    );
    await writeFile(path.join(docsDir, '.gitkeep'), '', 'utf8');

    const store = await createDataStore(dir);
    const docs = store.getAllDocuments();

    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({
      file_name: 'Unlisted_Scratch_Note.md',
      title: 'Scratch Note',
      owner: 'Unknown',
      status: 'Unknown',
      access_group: 'Ops',
      unindexed: true,
    });
    expect(store.getAuthorizedDocumentsForUser('u-guest')).toHaveLength(0);
    expect(store.getAuthorizedDocumentsForUser('u-ops')).toHaveLength(1);
    expect(
      store.getWarnings().some((warning) => warning.includes('Unlisted_Scratch_Note.md')),
    ).toBe(true);
  });

  it('normalizes blank or unrecognized statuses and skips missing files with warnings', async () => {
    const dir = await createTempDataDir();
    const docsDir = path.join(dir, 'documents');
    await mkdir(docsDir, { recursive: true });

    await writeFile(
      path.join(dir, 'users.csv'),
      'user_id,name,title,role,email,access_groups\nu-1,Test,Staff,Member,t@c.test,Everyone\n',
      'utf8',
    );

    await writeFile(
      path.join(dir, 'manifest.csv'),
      [
        'doc_id,file_name,title,owner,status,last_modified,last_reviewed,access_group',
        'DOC-BLANK,Blank_Status.md,Blank Status Doc,,,2026-01-01,,Everyone',
        'DOC-WEIRD,Weird_Status.md,Weird Status Doc,Ops,NeedsReview,2026-01-01,,Everyone',
        'DOC-MISSING,Does_Not_Exist.md,Ghost Doc,Ops,Approved,2026-01-01,2026-01-01,Everyone',
      ].join('\n'),
      'utf8',
    );

    await writeFile(
      path.join(docsDir, 'Blank_Status.md'),
      '# Blank Status Doc\nSome content.',
      'utf8',
    );
    await writeFile(
      path.join(docsDir, 'Weird_Status.md'),
      '# Weird Status Doc\nSome other content.',
      'utf8',
    );

    const store = await createDataStore(dir);
    const docs = store.getAllDocuments();
    const warnings = store.getWarnings();

    expect(docs).toHaveLength(2);
    expect(docs.find((doc) => doc.doc_id === 'DOC-BLANK')).toMatchObject({
      status: 'Unknown',
      owner: 'Unknown',
      last_reviewed: '',
    });
    expect(docs.find((doc) => doc.doc_id === 'DOC-WEIRD')?.status).toBe('Unknown');
    expect(warnings.some((warning) => warning.includes('Does_Not_Exist.md'))).toBe(true);
    expect(warnings.some((warning) => warning.includes('Blank_Status.md'))).toBe(true);
    expect(warnings.some((warning) => warning.includes('NeedsReview'))).toBe(true);
  });

  it('starts cleanly when DATA_DIR is empty or absent', async () => {
    const emptyDir = await createTempDataDir();
    const emptyStore = await createDataStore(emptyDir);
    expect(emptyStore.getUsers()).toEqual([]);
    expect(emptyStore.getAllDocuments()).toEqual([]);

    const missingDir = path.join(emptyDir, 'non-existent');
    const missingStore = await createDataStore(missingDir);
    expect(missingStore.getUsers()).toEqual([]);
    expect(missingStore.getAllDocuments()).toEqual([]);
  });
});

describe('DataStore live access-group resolution and Admin mutations', () => {
  const seedStore = async () => {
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
        'DOC-PUB,Company_Handbook.md,Company Handbook,Admin,Approved,2026-01-01,2026-01-01,Everyone',
        'DOC-OPS,Ops_Runbook.md,Ops Runbook,Nadia,Approved,2026-01-01,2026-01-01,Ops',
        'DOC-FIN,Vendor_Z_Payment_Terms.md,Vendor Z Payment Terms,Priya,Approved,2026-01-01,2026-01-01,Finance',
      ].join('\n'),
      'utf8',
    );

    await writeFile(path.join(docsDir, 'Company_Handbook.md'), 'Public doc', 'utf8');
    await writeFile(path.join(docsDir, 'Ops_Runbook.md'), 'Ops doc', 'utf8');
    await writeFile(
      path.join(docsDir, 'Vendor_Z_Payment_Terms.md'),
      'Net 45 finance terms',
      'utf8',
    );

    return createDataStore(dir);
  };

  it('enforces Admin role and immediately excludes Finance docs when Admin removes Finance from Priya', async () => {
    const store = await seedStore();

    expect(
      store.getAuthorizedDocumentsForUser('u-priya').map((doc) => doc.doc_id),
    ).toEqual(['DOC-PUB', 'DOC-FIN']);

    expect(() =>
      store.updateUserAccessGroups({
        actorUserId: 'u-nadia',
        targetUserId: 'u-priya',
        accessGroups: ['Everyone'],
      }),
    ).toThrowError(DataStoreError);

    let forbiddenError: unknown;
    try {
      store.updateUserAccessGroups({
        actorUserId: 'u-nadia',
        targetUserId: 'u-priya',
        accessGroups: ['Everyone'],
      });
    } catch (err) {
      forbiddenError = err;
    }
    expect(forbiddenError).toBeInstanceOf(DataStoreError);
    expect((forbiddenError as DataStoreError).statusCode).toBe(403);

    // Priya still has Finance access after rejected Member request
    expect(store.getUserAccessGroups('u-priya')).toEqual(['Everyone', 'Finance']);

    const updated = store.updateUserAccessGroups({
      actorUserId: 'u-tariq',
      targetUserId: 'u-priya',
      accessGroups: ['Everyone'],
    });
    expect(updated.access_groups).toEqual(['Everyone']);

    // Next lookup immediately excludes Finance document
    expect(
      store.getAuthorizedDocumentsForUser('u-priya').map((doc) => doc.doc_id),
    ).toEqual(['DOC-PUB']);
  });

  it('throws 404 DataStoreError for unknown users on lookup or mutation', async () => {
    const store = await seedStore();

    let lookupError: unknown;
    try {
      store.getAuthorizedDocumentsForUser('u-missing');
    } catch (err) {
      lookupError = err;
    }
    expect(lookupError).toBeInstanceOf(DataStoreError);
    expect((lookupError as DataStoreError).statusCode).toBe(404);

    let mutationError: unknown;
    try {
      store.updateUserAccessGroups({
        actorUserId: 'u-tariq',
        targetUserId: 'u-missing',
        accessGroups: ['Everyone'],
      });
    } catch (err) {
      mutationError = err;
    }
    expect(mutationError).toBeInstanceOf(DataStoreError);
    expect((mutationError as DataStoreError).statusCode).toBe(404);
  });
});

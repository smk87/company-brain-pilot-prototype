import { describe, expect, it } from 'vitest';

import { extractDriveFolderId } from '../src/config.js';
import { createDataStore, DataStoreError } from '../src/services/dataStore.js';
import {
  DRIVE_DOC_MIME_TYPE,
  DRIVE_SHEET_MIME_TYPE,
} from '../src/services/driveClient.js';
import { createMockDriveFetch } from './helpers/mockDriveFetch.js';

describe('DataStore Google Drive ingestion', () => {
  it('loads valid manifest.csv, users.csv, and documents/*.md from Google Drive', async () => {
    const mockDrive = createMockDriveFetch({
      usersCsv: [
        'user_id,name,title,role,email,access_groups',
        'u-nadia,Nadia Rahman,"Operations Manager, Lead",Member,nadia@cedarline.test,Everyone; Ops',
        'u-priya,Priya Nair,Finance Coordinator,Member,priya@cedarline.test,Everyone; Finance',
        'u-tariq,Tariq Haddad,Head of Operations,Admin,tariq@cedarline.test,Everyone; Ops; Finance',
      ].join('\n'),
      manifestCsv: [
        'doc_id,file_name,title,owner,status,last_modified,last_reviewed,access_group',
        'DOC-001,Checklist_v3.md,Client Onboarding Checklist v3,Nadia Rahman,Approved,2026-01-10,2026-02-01,Everyone',
        'DOC-002,Checklist_v4_DRAFT.md,Client Onboarding Checklist v4,Nadia Rahman,Draft,2026-03-01,,Ops',
        'DOC-003,Vendor_Z_Terms.md,Vendor Z Payment Terms,Priya Nair,Approved,2026-02-12,2026-02-15,Finance',
        'DOC-004,Meeting_Notes.md,Cleaning Vendor Notes,Tariq Haddad,Reference,2026-01-20,2026-01-20,Ops',
        'DOC-005,Old_Form.md,Legacy Vendor Form,Tariq Haddad,Outdated,2025-04-01,2025-04-01,Everyone',
      ].join('\n'),
      docs: [
        {
          name: 'Checklist_v3.md',
          content: '# Client Onboarding Checklist v3\nOfficial checklist.',
        },
        {
          name: 'Checklist_v4_DRAFT.md',
          content: '# Client Onboarding Checklist v4\nDraft checklist.',
        },
        {
          name: 'Vendor_Z_Terms.md',
          content: '# Vendor Z Payment Terms\nNet 45 terms.',
        },
        {
          name: 'Meeting_Notes.md',
          content: '# Cleaning Vendor Notes\nSwitched to Acme Clean.',
        },
        {
          name: 'Old_Form.md',
          content: '# Legacy Vendor Form\nOutdated form.',
        },
      ],
    });

    const store = await createDataStore({
      googleDriveFolderId: 'drive-root-123',
      googleDriveApiKey: 'test-api-key',
      fetchFn: mockDrive.fetchFn,
    });

    expect(store.getWarnings()).toEqual([]);
    expect(store.getSyncStatus().configured).toBe(true);
    expect(store.getUsers()).toHaveLength(3);
    expect(store.getUserAccessGroups('u-nadia')).toEqual(['Everyone', 'Ops']);
    expect(store.getUserById('u-nadia')?.title).toBe('Operations Manager, Lead');
    expect(store.getAllDocuments()).toHaveLength(5);

    const nadiaDocs = store.getAuthorizedDocumentsForUser('u-nadia');
    expect(nadiaDocs.map((d) => d.doc_id)).toEqual([
      'DOC-001',
      'DOC-002',
      'DOC-004',
      'DOC-005',
    ]);
    expect(nadiaDocs[0]?.drive_url).toBe(
      'https://drive.google.com/file/d/doc-file-1/view',
    );
  });

  it('supports Google Sheets and Google Docs exports plus URL folder ID extraction', async () => {
    const folderId = extractDriveFolderId(
      'https://drive.google.com/drive/folders/abc123_XYZ?usp=sharing',
    );
    expect(folderId).toBe('abc123_XYZ');

    const mockDrive = createMockDriveFetch({
      folderId: 'abc123_XYZ',
      usersFileName: 'users',
      usersMimeType: DRIVE_SHEET_MIME_TYPE,
      usersCsv: [
        'user_id,name,title,role,email,access_groups',
        'u-priya,Priya Nair,Finance Manager,Member,priya@cedarline.test,Everyone; Finance',
      ].join('\n'),
      manifestFileName: 'manifest',
      manifestMimeType: DRIVE_SHEET_MIME_TYPE,
      manifestCsv: [
        'doc_id,file_name,title,owner,status,last_modified,last_reviewed,access_group',
        'DOC-010,Finance_Handbook.md,Finance Handbook,Priya Nair,Approved,2026-02-01,2026-02-01,Finance',
      ].join('\n'),
      docs: [
        {
          name: 'Finance_Handbook',
          mimeType: DRIVE_DOC_MIME_TYPE,
          webViewLink: 'https://docs.google.com/document/d/finance-doc-id/edit',
          content: '# Finance Handbook\nApproved finance policies.',
        },
      ],
    });

    const store = await createDataStore({
      googleDriveFolderId: folderId,
      googleDriveApiKey: 'test-api-key',
      fetchFn: mockDrive.fetchFn,
    });

    expect(store.getUsers()).toHaveLength(1);
    expect(store.getAllDocuments()).toHaveLength(1);
    expect(store.getAllDocuments()[0]?.content).toContain('Approved finance policies');
    expect(store.getAllDocuments()[0]?.drive_url).toBe(
      'https://docs.google.com/document/d/finance-doc-id/edit',
    );
  });

  it('ingests unindexed .md files with Unknown status and Ops access, skipping missing files safely', async () => {
    const mockDrive = createMockDriveFetch({
      manifestCsv: [
        'doc_id,file_name,title,owner,status,last_modified,last_reviewed,access_group',
        'DOC-010,Blank_Status.md,,Tariq Haddad,,2026-02-01,,',
        'DOC-011,Weird_Status.md,Custom Doc,Nadia Rahman,Archived,2026-02-01,,Ops',
        'DOC-012,Missing_Doc.md,Missing Doc,Nadia Rahman,Approved,2026-02-01,2026-02-01,Everyone',
      ].join('\n'),
      docs: [
        {
          name: 'Blank_Status.md',
          content: '# Derived Blank Heading\nDetails here.',
        },
        {
          name: 'Weird_Status.md',
          content: '# Custom Doc\nWeird status content.',
        },
        {
          name: 'Unindexed_Draft_Notes.md',
          modifiedTime: '2026-02-14T10:20:00.000Z',
          content: '# Unindexed Notes Heading\nInternal notes.',
        },
      ],
    });

    const store = await createDataStore({
      googleDriveFolderId: 'drive-root-123',
      googleDriveApiKey: 'test-api-key',
      fetchFn: mockDrive.fetchFn,
    });

    const docs = store.getAllDocuments();
    expect(docs).toHaveLength(3);

    const unindexed = docs.find((d) => d.file_name === 'Unindexed_Draft_Notes.md');
    expect(unindexed?.status).toBe('Unknown');
    expect(unindexed?.access_group).toBe('Ops');
    expect(unindexed?.unindexed).toBe(true);
    expect(unindexed?.last_modified).toBe('2026-02-14');

    const blankStatus = docs.find((d) => d.doc_id === 'DOC-010');
    expect(blankStatus?.status).toBe('Unknown');
    expect(blankStatus?.access_group).toBe('Ops');
    expect(blankStatus?.title).toBe('Derived Blank Heading');

    const warnings = store.getWarnings().join('\n');
    expect(warnings).toContain('Missing_Doc.md');
    expect(warnings).toContain('Unindexed_Draft_Notes.md');
  });

  it('starts cleanly when Google Drive configuration is absent or Drive folder is empty', async () => {
    const unconfigured = await createDataStore({});
    expect(unconfigured.getUsers()).toEqual([]);
    expect(unconfigured.getAllDocuments()).toEqual([]);
    expect(unconfigured.getSyncStatus().configured).toBe(false);
    expect(unconfigured.getWarnings()[0]).toContain('Google Drive is not configured');

    const emptyDrive = createMockDriveFetch({ includeDocumentsFolder: false });
    const emptyStore = await createDataStore({
      googleDriveFolderId: 'drive-root-123',
      googleDriveApiKey: 'test-api-key',
      fetchFn: emptyDrive.fetchFn,
    });
    expect(emptyStore.getUsers()).toEqual([]);
    expect(emptyStore.getAllDocuments()).toEqual([]);
    expect(emptyStore.getWarnings().length).toBeGreaterThan(0);
  });

  it('refreshes dynamically on TTL expiration and applies users.csv edits immediately', async () => {
    let clock = 1_000;
    const mockDrive = createMockDriveFetch({
      usersCsv: [
        'user_id,name,title,role,email,access_groups',
        'u-nadia,Nadia Rahman,Operations Manager,Member,nadia@cedarline.test,Everyone; Ops',
        'u-priya,Priya Nair,Finance Coordinator,Member,priya@cedarline.test,Everyone; Finance',
        'u-tariq,Tariq Haddad,Head of Operations,Admin,tariq@cedarline.test,Everyone; Ops; Finance',
      ].join('\n'),
      manifestCsv: [
        'doc_id,file_name,title,owner,status,last_modified,last_reviewed,access_group',
        'DOC-001,Public_Guide.md,Public Guide,Tariq Haddad,Approved,2026-01-01,2026-01-01,Everyone',
        'DOC-002,Finance_Only.md,Finance Budget,Priya Nair,Approved,2026-01-02,2026-01-02,Finance',
      ].join('\n'),
      docs: [
        { name: 'Public_Guide.md', content: '# Public Guide\nOpen info.' },
        { name: 'Finance_Only.md', content: '# Finance Budget\nConfidential.' },
      ],
    });

    const store = await createDataStore({
      googleDriveFolderId: 'drive-root-123',
      googleDriveApiKey: 'test-api-key',
      driveSyncTtlMs: 5_000,
      fetchFn: mockDrive.fetchFn,
      nowFn: () => clock,
    });

    expect(mockDrive.getListCallCount()).toBe(2);

    // Within TTL (<5000ms): ensureFresh does not re-fetch Drive.
    clock += 2_000;
    await store.ensureFresh();
    expect(mockDrive.getListCallCount()).toBe(2);

    // Within TTL: editing users.csv in Drive is picked up immediately by refreshUsers()
    // with only a root folder list (no documents subfolder list).
    mockDrive.dataset.usersCsv = [
      'user_id,name,title,role,email,access_groups',
      'u-nadia,Nadia Rahman,Operations Manager,Member,nadia@cedarline.test,Everyone; Ops',
      'u-priya,Priya Nair,Finance Coordinator,Member,priya@cedarline.test,Everyone',
      'u-tariq,Tariq Haddad,Head of Operations,Admin,tariq@cedarline.test,Everyone; Ops; Finance',
    ].join('\n');

    await store.refreshUsers();
    expect(mockDrive.getListCallCount()).toBe(3);
    expect(store.getUserAccessGroups('u-priya')).toEqual(['Everyone']);
    expect(store.getAuthorizedDocumentsForUser('u-priya').map((d) => d.doc_id)).toEqual([
      'DOC-001',
    ]);

    // New document added to Drive + TTL expired -> full auto-refresh picks it up.
    mockDrive.dataset.manifestCsv +=
      '\nDOC-003,New_Public_FAQ.md,New Public FAQ,Tariq Haddad,Approved,2026-02-20,2026-02-20,Everyone';
    mockDrive.dataset.docs?.push({
      name: 'New_Public_FAQ.md',
      content: '# New Public FAQ\nUpdated policy.',
    });

    clock += 5_000;
    await store.ensureFresh();
    expect(mockDrive.getListCallCount()).toBe(5);
    expect(store.getAuthorizedDocumentsForUser('u-priya').map((d) => d.doc_id)).toEqual([
      'DOC-001',
      'DOC-003',
    ]);

    // Transient Drive failure during background TTL keeps previously cached data,
    // while explicit sync() throws 502 DataStoreError.
    mockDrive.dataset.failRequests = true;
    clock += 5_000;
    await store.ensureFresh();
    expect(store.getUsers()).toHaveLength(3);
    expect(store.getSyncStatus().error).toContain('Drive rate limit exceeded');

    await expect(store.sync()).rejects.toThrowError(DataStoreError);
  });

  it('skips redundant file downloads when modifiedTime is unchanged and summarizes HTML 403 errors', async () => {
    let clock = 1_000;
    let usersModifiedTime = '2026-12-01T10:00:00.000Z';
    let docModifiedTime = '2026-12-01T10:00:00.000Z';
    let usersText =
      'user_id,name,title,role,email,access_groups\nu-nadia,Nadia,Mgr,Member,n@x.test,Everyone';
    let docText = '# Guide\nInitial content.';
    let downloadCalls = 0;
    let blockDownloads = false;

    const customFetch: typeof fetch = (input) => {
      const rawUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const url = new URL(rawUrl);

      if (url.pathname.endsWith('/drive/v3/files')) {
        const query = url.searchParams.get('q') ?? '';
        const files = query.includes("'drive-root-123' in parents")
          ? [
              {
                id: 'file-users',
                name: 'users.csv',
                mimeType: 'text/csv',
                modifiedTime: usersModifiedTime,
              },
              {
                id: 'file-manifest',
                name: 'manifest.csv',
                mimeType: 'text/csv',
                modifiedTime: '2026-12-01T10:00:00.000Z',
              },
              {
                id: 'docs-folder',
                name: 'documents',
                mimeType: 'application/vnd.google-apps.folder',
              },
            ]
          : [
              {
                id: 'doc-1',
                name: 'Guide.md',
                mimeType: 'text/markdown',
                modifiedTime: docModifiedTime,
              },
            ];

        return Promise.resolve(
          new Response(JSON.stringify({ files }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }

      downloadCalls += 1;
      if (blockDownloads) {
        return Promise.resolve(
          new Response(
            "<html><head><title>Sorry...</title></head><body><h1>We're sorry...</h1><p>...automated queries...</p></body></html>",
            {
              status: 403,
              headers: { 'Content-Type': 'text/html' },
            },
          ),
        );
      }

      if (url.pathname.includes('file-users')) {
        return Promise.resolve(new Response(usersText, { status: 200 }));
      }
      if (url.pathname.includes('file-manifest')) {
        return Promise.resolve(
          new Response(
            'doc_id,file_name,title,owner,status,last_modified,last_reviewed,access_group\nDOC-1,Guide.md,Guide,Nadia,Approved,2026-12-01,2026-12-01,Everyone',
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response(docText, { status: 200 }));
    };

    const store = await createDataStore({
      googleDriveFolderId: 'drive-root-123',
      googleDriveApiKey: 'test-api-key',
      driveSyncTtlMs: 5_000,
      fetchFn: customFetch,
      nowFn: () => clock,
    });

    expect(downloadCalls).toBe(3);

    // Unchanged modifiedTime: refreshUsers and TTL ensureFresh skip all file downloads.
    await store.refreshUsers();
    clock += 5_000;
    await store.ensureFresh();
    expect(downloadCalls).toBe(3);

    // Bump users.csv and Guide.md modifiedTime -> only those updated files re-download.
    usersModifiedTime = '2026-12-01T10:05:00.000Z';
    usersText =
      'user_id,name,title,role,email,access_groups\nu-nadia,Nadia,Mgr,Admin,n@x.test,Everyone';
    await store.refreshUsers();
    expect(downloadCalls).toBe(4);
    expect(store.getUserById('u-nadia')?.role).toBe('Admin');

    docModifiedTime = '2026-12-01T10:06:00.000Z';
    docText = '# Guide\nUpdated content.';
    clock += 5_000;
    await store.ensureFresh();
    expect(downloadCalls).toBe(5);
    expect(store.getAllDocuments()[0]?.content).toContain('Updated content.');

    // HTML 403 anti-bot response is summarized cleanly without raw HTML tags.
    blockDownloads = true;
    await expect(store.sync()).rejects.toThrow(/automated queries/i);
    expect(store.getSyncStatus().error).not.toContain('<html');
  });
});

import { useEffect, useState, type FormEvent } from 'react';
import type {
  AskResponse,
  DocumentRecord,
  SyncResponse,
  UserProfile,
} from '@company-brain/shared';

import {
  askQuestion,
  fetchAuthorizedDocuments,
  fetchHealth,
  fetchSyncStatus,
  fetchUsers,
  triggerDriveSync,
  updateUserAccessGroups,
} from './api.js';
import { AdminAccessPanel } from './components/AdminAccessPanel.js';
import { AnswerSection } from './components/AnswerSection.js';
import { QuestionPanel } from './components/QuestionPanel.js';
import { UserSwitcher } from './components/UserSwitcher.js';

const formatSyncTime = (iso: string | null): string => {
  if (!iso) {
    return 'Never synced';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleTimeString();
};

const App = () => {
  const [apiStatus, setApiStatus] = useState<'loading' | 'ok' | 'offline'>('loading');
  const [syncStatus, setSyncStatus] = useState<SyncResponse | null>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [activeUserId, setActiveUserId] = useState<string>('');
  const [authorizedDocs, setAuthorizedDocs] = useState<DocumentRecord[]>([]);

  const [question, setQuestion] = useState<string>('');
  const [isAsking, setIsAsking] = useState<boolean>(false);
  const [askResponse, setAskResponse] = useState<AskResponse | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [adminStatusMessage, setAdminStatusMessage] = useState<string | null>(null);
  const [adminErrorMessage, setAdminErrorMessage] = useState<string | null>(null);

  const activeUser =
    users.find((user) => user.user_id === activeUserId) ?? users[0] ?? null;

  useEffect(() => {
    let cancelled = false;

    const loadInitial = async () => {
      try {
        const [health, loadedUsers, currentSync] = await Promise.all([
          fetchHealth(),
          fetchUsers(),
          fetchSyncStatus(),
        ]);
        if (cancelled) {
          return;
        }
        setApiStatus(health.status === 'ok' ? 'ok' : 'offline');
        setUsers(loadedUsers);
        setSyncStatus(currentSync);
        const firstUser = loadedUsers[0];
        if (firstUser) {
          setActiveUserId(firstUser.user_id);
        }
      } catch {
        if (!cancelled) {
          setApiStatus('offline');
        }
      }
    };

    void loadInitial();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const userId = activeUser?.user_id;
    if (!userId) {
      return;
    }

    let cancelled = false;

    const loadDocs = async () => {
      try {
        const docs = await fetchAuthorizedDocuments(userId);
        if (!cancelled) {
          setAuthorizedDocs(docs);
        }
      } catch {
        if (!cancelled) {
          setAuthorizedDocs([]);
        }
      }
    };

    void loadDocs();
    return () => {
      cancelled = true;
    };
  }, [activeUser?.user_id, activeUser?.access_groups, syncStatus?.syncedAt]);

  const handleSelectUser = (userId: string) => {
    setActiveUserId(userId);
    setAskResponse(null);
    setAskError(null);
    setAdminStatusMessage(null);
    setAdminErrorMessage(null);
  };

  const handleSyncDrive = async () => {
    setIsSyncing(true);
    setSyncError(null);
    try {
      const nextSync = await triggerDriveSync();
      const refreshedUsers = await fetchUsers();
      setSyncStatus(nextSync);
      setUsers(refreshedUsers);
      if (!refreshedUsers.some((u) => u.user_id === activeUserId)) {
        const firstUser = refreshedUsers[0];
        setActiveUserId(firstUser ? firstUser.user_id : '');
      }
    } catch (error) {
      setSyncError(
        error instanceof Error ? error.message : 'Failed to sync Google Drive.',
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleAskSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeUser || question.trim().length === 0) {
      return;
    }

    setIsAsking(true);
    setAskError(null);
    try {
      const response = await askQuestion({
        userId: activeUser.user_id,
        question: question.trim(),
      });
      setAskResponse(response);
    } catch (error) {
      setAskResponse(null);
      setAskError(
        error instanceof Error ? error.message : 'Unable to process question.',
      );
    } finally {
      setIsAsking(false);
    }
  };

  const handleToggleGroup = async (targetUser: UserProfile, group: string) => {
    if (activeUser?.role !== 'Admin') {
      return;
    }

    const hasGroup = targetUser.access_groups.includes(group);
    const nextGroups = hasGroup
      ? targetUser.access_groups.filter((existing) => existing !== group)
      : [...targetUser.access_groups, group];

    setUpdatingUserId(targetUser.user_id);
    setAdminStatusMessage(null);
    setAdminErrorMessage(null);

    try {
      await updateUserAccessGroups(targetUser.user_id, {
        actorUserId: activeUser.user_id,
        accessGroups: nextGroups,
      });
      const refreshedUsers = await fetchUsers();
      setUsers(refreshedUsers);
      setAdminStatusMessage(
        `${hasGroup ? 'Removed' : 'Granted'} "${group}" ${hasGroup ? 'from' : 'to'} ${targetUser.name}.`,
      );
    } catch (error) {
      setAdminErrorMessage(
        error instanceof Error ? error.message : 'Failed to update access groups.',
      );
    } finally {
      setUpdatingUserId(null);
    }
  };

  return (
    <main className="container">
      <header className="page-header">
        <div>
          <p className="eyebrow">Cedarline Property Management</p>
          <h1>Company Brain Pilot</h1>
          <p className="subtitle">
            Permission-aware, trust-prioritized Q&amp;A synced dynamically from Google
            Drive.
          </p>
        </div>
        <div className="header-controls">
          <span className={`api-pill api-${apiStatus}`}>
            API: {apiStatus === 'ok' ? 'Connected' : apiStatus}
          </span>
          <button
            type="button"
            className="sync-button"
            disabled={apiStatus !== 'ok' || isSyncing}
            onClick={() => {
              void handleSyncDrive();
            }}
          >
            {isSyncing ? 'Syncing Drive...' : 'Sync Drive'}
          </button>
          {syncStatus ? (
            <span className="sync-meta">
              {syncStatus.configured
                ? `Synced ${formatSyncTime(syncStatus.syncedAt)} · ${String(syncStatus.documentCount)} docs`
                : 'Drive not configured'}
            </span>
          ) : null}
        </div>
      </header>

      {syncError ? (
        <div className="sync-banner sync-banner-error" role="alert">
          Google Drive sync error: {syncError}
        </div>
      ) : null}

      {syncStatus && (!syncStatus.configured || syncStatus.error) ? (
        <div className="sync-banner sync-banner-warning" role="status">
          {syncStatus.error
            ? `Drive sync issue (serving cached data if available): ${syncStatus.error}`
            : (syncStatus.warnings[0] ??
              'Google Drive credentials are not configured.')}
        </div>
      ) : null}

      {syncError ? (
        <div className="sync-banner sync-banner-error" role="alert">
          Google Drive sync error: {syncError}
        </div>
      ) : null}

      <div className="stack">
        <UserSwitcher
          users={users}
          activeUser={activeUser}
          onSelectUser={handleSelectUser}
        />

        <QuestionPanel
          activeUser={activeUser}
          authorizedDocs={authorizedDocs}
          question={question}
          isAsking={isAsking}
          onQuestionChange={setQuestion}
          onSubmit={(event) => {
            void handleAskSubmit(event);
          }}
        />

        <AnswerSection response={askResponse} errorMessage={askError} />

        {activeUser?.role === 'Admin' ? (
          <AdminAccessPanel
            actorUser={activeUser}
            users={users}
            updatingUserId={updatingUserId}
            statusMessage={adminStatusMessage}
            errorMessage={adminErrorMessage}
            onToggleGroup={(targetUser, group) => {
              void handleToggleGroup(targetUser, group);
            }}
          />
        ) : null}
      </div>
    </main>
  );
};

export default App;

import { useEffect, useState, type FormEvent } from 'react';
import type {
  AskResponse,
  DocumentRecord,
  FeedbackReason,
  FeedbackRecord,
  SyncResponse,
  UserProfile,
} from '@company-brain/shared';

import {
  askQuestion,
  fetchAuthorizedDocuments,
  fetchHealth,
  fetchSyncStatus,
  fetchUsers,
  submitAnswerFeedback,
  triggerDriveSync,
} from './api.js';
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
  const [submittedQuestion, setSubmittedQuestion] = useState<string>('');
  const [isAsking, setIsAsking] = useState<boolean>(false);
  const [askResponse, setAskResponse] = useState<AskResponse | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [answerSequence, setAnswerSequence] = useState<number>(0);

  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState<boolean>(false);
  const [submittedFeedback, setSubmittedFeedback] = useState<FeedbackRecord | null>(
    null,
  );
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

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
    setSubmittedQuestion('');
    setSubmittedFeedback(null);
    setFeedbackError(null);
    setIsSubmittingFeedback(false);
    void fetchUsers()
      .then((refreshedUsers) => {
        setUsers(refreshedUsers);
      })
      .catch(() => {
        // Keep current cached users list if background refresh fails.
      });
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
    const trimmedQuestion = question.trim();
    if (!activeUser || trimmedQuestion.length === 0) {
      return;
    }

    setIsAsking(true);
    setAskError(null);
    setSubmittedFeedback(null);
    setFeedbackError(null);
    setIsSubmittingFeedback(false);
    try {
      const response = await askQuestion({
        userId: activeUser.user_id,
        question: trimmedQuestion,
      });
      setSubmittedQuestion(trimmedQuestion);
      setAskResponse(response);
      setAnswerSequence((prev) => prev + 1);
      void fetchUsers()
        .then((refreshedUsers) => {
          setUsers(refreshedUsers);
        })
        .catch(() => {
          // Ignore background user refresh failure after answer succeeds.
        });
    } catch (error) {
      setAskResponse(null);
      setSubmittedQuestion('');
      setAskError(
        error instanceof Error ? error.message : 'Unable to process question.',
      );
    } finally {
      setIsAsking(false);
    }
  };

  const handleSubmitFeedback = async (reason: FeedbackReason, comment?: string) => {
    if (
      !activeUser ||
      !askResponse ||
      submittedQuestion.length === 0 ||
      submittedFeedback ||
      isSubmittingFeedback
    ) {
      return;
    }

    setIsSubmittingFeedback(true);
    setFeedbackError(null);
    try {
      const record = await submitAnswerFeedback({
        userId: activeUser.user_id,
        question: submittedQuestion,
        answer: askResponse.answer,
        mode: askResponse.mode,
        refused: askResponse.refused,
        citations: askResponse.citations,
        reason,
        ...(comment?.trim() ? { comment: comment.trim() } : {}),
      });
      setSubmittedFeedback(record);
    } catch (error) {
      setFeedbackError(
        error instanceof Error ? error.message : 'Unable to submit feedback.',
      );
    } finally {
      setIsSubmittingFeedback(false);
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

        <AnswerSection
          response={askResponse}
          errorMessage={askError}
          answerKey={`${activeUser?.user_id ?? ''}-${String(answerSequence)}`}
          canSubmitFeedback={Boolean(activeUser && submittedQuestion.length > 0)}
          isSubmittingFeedback={isSubmittingFeedback}
          submittedFeedback={submittedFeedback}
          feedbackError={feedbackError}
          onSubmitFeedback={handleSubmitFeedback}
        />
      </div>
    </main>
  );
};

export default App;

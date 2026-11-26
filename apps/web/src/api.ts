import type {
  AskRequest,
  AskResponse,
  DocumentRecord,
  HealthResponse,
  SyncResponse,
  UpdateUserAccessGroupsRequest,
  UserProfile,
} from '@company-brain/shared';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';

interface ApiErrorPayload {
  error?: string;
}

const requestJson = async <T>(url: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(`${API_BASE}${url}`, init);
  if (!response.ok) {
    let message = `Request failed with status ${String(response.status)}`;
    try {
      const payload = (await response.json()) as ApiErrorPayload;
      if (typeof payload.error === 'string' && payload.error.trim().length > 0) {
        message = payload.error;
      }
    } catch {
      // Preserve HTTP status fallback when body is not JSON.
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
};

export const fetchHealth = (): Promise<HealthResponse> =>
  requestJson<HealthResponse>('/api/health');

export const fetchSyncStatus = (): Promise<SyncResponse> =>
  requestJson<SyncResponse>('/api/sync');

export const triggerDriveSync = (): Promise<SyncResponse> =>
requestJson<SyncResponse>('/api/sync', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: '{}',
});

export const fetchUsers = (): Promise<UserProfile[]> =>
  requestJson<UserProfile[]>('/api/users');

export const fetchAuthorizedDocuments = (userId: string): Promise<DocumentRecord[]> =>
  requestJson<DocumentRecord[]>(`/api/documents?userId=${encodeURIComponent(userId)}`);

export const askQuestion = (payload: AskRequest): Promise<AskResponse> =>
  requestJson<AskResponse>('/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

export const updateUserAccessGroups = (
  targetUserId: string,
  payload: UpdateUserAccessGroupsRequest,
): Promise<UserProfile> =>
  requestJson<UserProfile>(
    `/api/users/${encodeURIComponent(targetUserId)}/access-groups`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );

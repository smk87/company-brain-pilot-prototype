export interface HealthResponse {
  status: 'ok';
  timestamp: string;
}

export type UserRole = 'Admin' | 'Member';

export interface UserProfile {
  user_id: string;
  name: string;
  title: string;
  role: UserRole;
  email: string;
  access_groups: string[];
}

export type DocumentStatus =
  'Approved' | 'Draft' | 'Outdated' | 'Reference' | 'Unknown';

export interface DocumentRecord {
  doc_id: string;
  file_name: string;
  title: string;
  owner: string;
  status: DocumentStatus;
  last_modified: string;
  last_reviewed: string;
  access_group: string;
  content: string;
  unindexed?: boolean;
}

export interface Citation {
  doc_id: string;
  file_name: string;
  title: string;
  status: DocumentStatus;
  owner: string;
  last_reviewed: string;
  access_group?: string;
}

export interface AskRequest {
  userId: string;
  question: string;
}

export type SynthesisMode = 'mistral' | 'fallback' | 'refusal';

export interface AskResponse {
  answer: string;
  citations: Citation[];
  refused: boolean;
  mode: SynthesisMode;
}

export interface UpdateUserAccessGroupsRequest {
  actorUserId: string;
  accessGroups: string[];
}

export interface SyncResponse {
  configured: boolean;
  syncedAt: string | null;
  userCount: number;
  documentCount: number;
  warnings: string[];
  error?: string;
}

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
  drive_url?: string;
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
  drive_url?: string;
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

export type SynthesisMode = 'groq' | 'refusal';

export interface AskResponse {
  answer: string;
  citations: Citation[];
  refused: boolean;
  mode: SynthesisMode;
}

export interface SyncResponse {
  configured: boolean;
  syncedAt: string | null;
  userCount: number;
  documentCount: number;
  warnings: string[];
  error?: string;
}

export type FeedbackReason =
  | 'incorrect_answer'
  | 'outdated_or_draft_source'
  | 'false_refusal'
  | 'wrong_or_missing_citation'
  | 'other';

export interface FeedbackRequest {
  userId: string;
  question: string;
  answer: string;
  mode: SynthesisMode;
  refused: boolean;
  citations: Citation[];
  reason: FeedbackReason;
  comment?: string;
}

export interface FeedbackRecord extends FeedbackRequest {
  feedbackId: string;
  createdAt: string;
}

import type { FastifyPluginCallback } from 'fastify';
import type {
  Citation,
  DocumentStatus,
  FeedbackReason,
  FeedbackRequest,
  SynthesisMode,
} from '@company-brain/shared';

import { handleRouteError } from '../helpers/routeErrors.js';
import type { DataStore } from '../services/dataStore.js';
import type { FeedbackStore } from '../services/feedbackStore.js';

export interface FeedbackRoutesOptions {
  dataStore: DataStore;
  feedbackStore: FeedbackStore;
}

const VALID_MODES = new Set<SynthesisMode>(['groq', 'refusal']);

const VALID_REASONS = new Set<FeedbackReason>([
  'incorrect_answer',
  'outdated_or_draft_source',
  'false_refusal',
  'wrong_or_missing_citation',
  'other',
]);

const VALID_STATUSES = new Set<DocumentStatus>([
  'Approved',
  'Draft',
  'Outdated',
  'Reference',
  'Unknown',
]);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isValidCitation = (value: unknown): value is Citation => {
  if (!isPlainObject(value)) {
    return false;
  }
  const hasRequiredStrings =
    typeof value.doc_id === 'string' &&
    value.doc_id.trim().length > 0 &&
    typeof value.file_name === 'string' &&
    value.file_name.trim().length > 0 &&
    typeof value.title === 'string' &&
    typeof value.owner === 'string' &&
    typeof value.last_reviewed === 'string';
  if (!hasRequiredStrings) {
    return false;
  }
  if (
    typeof value.status !== 'string' ||
    !VALID_STATUSES.has(value.status as DocumentStatus)
  ) {
    return false;
  }
  if (value.drive_url !== undefined && typeof value.drive_url !== 'string') {
    return false;
  }
  if (value.access_group !== undefined && typeof value.access_group !== 'string') {
    return false;
  }
  return true;
};

const parseFeedbackPayload = (body: unknown): FeedbackRequest | string => {
  if (!isPlainObject(body)) {
    return 'Request body must be a JSON object.';
  }

  const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  const answer = typeof body.answer === 'string' ? body.answer.trim() : '';
  if (!userId || !question || !answer) {
    return 'userId, question, and answer must be non-empty strings.';
  }

  if (typeof body.mode !== 'string' || !VALID_MODES.has(body.mode as SynthesisMode)) {
    return 'mode must be "groq" or "refusal".';
  }
  const mode = body.mode as SynthesisMode;

  if (typeof body.refused !== 'boolean') {
    return 'refused must be a boolean.';
  }

  if (!Array.isArray(body.citations) || !body.citations.every(isValidCitation)) {
    return 'citations must be an array of valid citation objects.';
  }

  if (
    typeof body.reason !== 'string' ||
    !VALID_REASONS.has(body.reason as FeedbackReason)
  ) {
    return 'reason must be a valid feedback reason.';
  }
  const reason = body.reason as FeedbackReason;

  if (body.comment !== undefined && typeof body.comment !== 'string') {
    return 'comment must be a string when provided.';
  }
  const trimmedComment = typeof body.comment === 'string' ? body.comment.trim() : '';

  return {
    userId,
    question,
    answer,
    mode,
    refused: body.refused,
    citations: body.citations,
    reason,
    ...(trimmedComment ? { comment: trimmedComment } : {}),
  };
};

export const feedbackRoutes: FastifyPluginCallback<FeedbackRoutesOptions> = (
  fastify,
  { dataStore, feedbackStore },
  done,
) => {
  fastify.post('/api/feedback', async (request, reply) => {
    const parsed = parseFeedbackPayload(request.body);
    if (typeof parsed === 'string') {
      return reply.code(400).send({ error: parsed });
    }

    try {
      await dataStore.refreshUsers();
      const user = dataStore.getUserById(parsed.userId);
      if (!user) {
        return reply.code(404).send({
          error: `User "${parsed.userId}" not found.`,
        });
      }

      const record = await feedbackStore.append(parsed);
      return reply.code(201).send(record);
    } catch (error) {
      return handleRouteError(reply, error);
    }
  });

  done();
};

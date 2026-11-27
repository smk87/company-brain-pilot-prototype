import { useState, type FormEvent } from 'react';
import type {
  AskResponse,
  FeedbackReason,
  FeedbackRecord,
  SynthesisMode,
} from '@company-brain/shared';

export interface AnswerSectionProps {
  response: AskResponse | null;
  errorMessage: string | null;
  answerKey: string;
  canSubmitFeedback: boolean;
  isSubmittingFeedback: boolean;
  submittedFeedback: FeedbackRecord | null;
  feedbackError: string | null;
  onSubmitFeedback: (reason: FeedbackReason, comment?: string) => Promise<void>;
}

const FEEDBACK_REASON_OPTIONS: readonly {
  value: FeedbackReason;
  label: string;
}[] = [
  { value: 'incorrect_answer', label: 'Incorrect answer' },
  { value: 'outdated_or_draft_source', label: 'Used outdated or draft source' },
  { value: 'false_refusal', label: 'False refusal / missing info' },
  { value: 'wrong_or_missing_citation', label: 'Wrong or missing citation' },
  { value: 'other', label: 'Other' },
];

const formatModeLabel = (mode: SynthesisMode): string =>
  mode === 'groq' ? 'Groq AI Synthesis' : 'Refusal Guard';

const formatReasonLabel = (reason: FeedbackReason): string =>
  FEEDBACK_REASON_OPTIONS.find((option) => option.value === reason)?.label ?? reason;

interface AnswerFeedbackControlsProps {
  defaultReason: FeedbackReason;
  canSubmitFeedback: boolean;
  isSubmittingFeedback: boolean;
  submittedFeedback: FeedbackRecord | null;
  feedbackError: string | null;
  onSubmitFeedback: (reason: FeedbackReason, comment?: string) => Promise<void>;
}

const AnswerFeedbackControls = ({
  defaultReason,
  canSubmitFeedback,
  isSubmittingFeedback,
  submittedFeedback,
  feedbackError,
  onSubmitFeedback,
}: AnswerFeedbackControlsProps) => {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [reason, setReason] = useState<FeedbackReason>(defaultReason);
  const [comment, setComment] = useState<string>('');

  if (submittedFeedback) {
    return (
      <div className="feedback-block">
        <div className="feedback-confirmation" role="status">
          <strong>Feedback recorded</strong>
          <span>
            Reason: {formatReasonLabel(submittedFeedback.reason)}
            {submittedFeedback.comment ? ` · "${submittedFeedback.comment}"` : ''}
          </span>
        </div>
      </div>
    );
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmitFeedback || isSubmittingFeedback) {
      return;
    }
    void onSubmitFeedback(reason, comment);
  };

  return (
    <div className="feedback-block">
      {!isOpen ? (
        <div className="feedback-trigger-row">
          <button
            type="button"
            className="secondary-button"
            disabled={!canSubmitFeedback}
            onClick={() => {
              setReason(defaultReason);
              setIsOpen(true);
            }}
          >
            Report wrong answer
          </button>
        </div>
      ) : (
        <form className="feedback-form" onSubmit={handleSubmit}>
          <div className="feedback-form-header">
            <h3>Report wrong answer</h3>
            <button
              type="button"
              className="link-button"
              disabled={isSubmittingFeedback}
              onClick={() => {
                setIsOpen(false);
              }}
            >
              Cancel
            </button>
          </div>

          <label className="feedback-field">
            <span>What was wrong?</span>
            <select
              value={reason}
              disabled={isSubmittingFeedback}
              onChange={(event) => {
                setReason(event.target.value as FeedbackReason);
              }}
            >
              {FEEDBACK_REASON_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <label className="feedback-field">
            <span>Correction or notes (optional)</span>
            <textarea
              rows={2}
              value={comment}
              disabled={isSubmittingFeedback}
              placeholder="Describe what the answer missed or which approved document should apply..."
              onChange={(event) => {
                setComment(event.target.value);
              }}
            />
          </label>

          {feedbackError ? (
            <p className="feedback-error" role="alert">
              {feedbackError}
            </p>
          ) : null}

          <div className="feedback-actions">
            <button
              type="submit"
              className="primary-button"
              disabled={!canSubmitFeedback || isSubmittingFeedback}
            >
              {isSubmittingFeedback ? 'Submitting...' : 'Submit feedback'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};

export const AnswerSection = ({
  response,
  errorMessage,
  answerKey,
  canSubmitFeedback,
  isSubmittingFeedback,
  submittedFeedback,
  feedbackError,
  onSubmitFeedback,
}: AnswerSectionProps) => {
  if (errorMessage) {
    return (
      <section className="card error-card" role="alert">
        <h2>Request Error</h2>
        <p>{errorMessage}</p>
      </section>
    );
  }

  if (!response) {
    return null;
  }

  const defaultReason: FeedbackReason = response.refused
    ? 'false_refusal'
    : 'incorrect_answer';

  if (response.refused) {
    return (
      <section
        className="card refusal-card"
        aria-label="Restricted or Insufficient Evidence"
      >
        <div className="answer-header">
          <h2>Answer</h2>
          <span className="badge refusal-badge">Refused / Restricted</span>
        </div>
        <p className="answer-body">{response.answer}</p>
        <p className="muted refusal-hint">
          No authorized documents supported this question, so zero citations are shown.
        </p>
        <AnswerFeedbackControls
          key={answerKey}
          defaultReason={defaultReason}
          canSubmitFeedback={canSubmitFeedback}
          isSubmittingFeedback={isSubmittingFeedback}
          submittedFeedback={submittedFeedback}
          feedbackError={feedbackError}
          onSubmitFeedback={onSubmitFeedback}
        />
      </section>
    );
  }

  return (
    <section className="card answer-card" aria-label="Grounded Answer and Citations">
      <div className="answer-header">
        <h2>Answer</h2>
        <span className="badge mode-badge">{formatModeLabel(response.mode)}</span>
      </div>
      <div className="answer-body preformatted-answer">{response.answer}</div>

      <div className="citations-block">
        <h3>Sources ({response.citations.length})</h3>
        {response.citations.length === 0 ? (
          <p className="muted">No sources cited.</p>
        ) : (
          <div className="citation-grid">
            {response.citations.map((citation) => (
              <article key={citation.doc_id} className="citation-card">
                <div className="citation-top">
                  <strong>{citation.title}</strong>
                  <span
                    className={`badge status-badge status-${citation.status.toLowerCase()}`}
                  >
                    {citation.status}
                  </span>
                </div>
                <dl className="citation-meta">
                  <div>
                    <dt>Doc ID</dt>
                    <dd>{citation.doc_id}</dd>
                  </div>
                  <div>
                    <dt>File</dt>
                    <dd>
                      {citation.drive_url ? (
                        <a
                          className="citation-link"
                          href={citation.drive_url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {citation.file_name}
                        </a>
                      ) : (
                        citation.file_name
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Owner</dt>
                    <dd>{citation.owner}</dd>
                  </div>
                  <div>
                    <dt>Last Reviewed</dt>
                    <dd>
                      {citation.last_reviewed.trim().length > 0
                        ? citation.last_reviewed
                        : 'Unreviewed'}
                    </dd>
                  </div>
                  {citation.access_group ? (
                    <div>
                      <dt>Access Group</dt>
                      <dd>{citation.access_group}</dd>
                    </div>
                  ) : null}
                </dl>
              </article>
            ))}
          </div>
        )}
      </div>

      <AnswerFeedbackControls
        key={answerKey}
        defaultReason={defaultReason}
        canSubmitFeedback={canSubmitFeedback}
        isSubmittingFeedback={isSubmittingFeedback}
        submittedFeedback={submittedFeedback}
        feedbackError={feedbackError}
        onSubmitFeedback={onSubmitFeedback}
      />
    </section>
  );
};

import type { FormEvent } from 'react';
import type { DocumentRecord, UserProfile } from '@company-brain/shared';

import { QUICK_QUESTION_PRESETS } from '../data/quickQuestions.js';

export interface QuestionPanelProps {
  activeUser: UserProfile | null;
  authorizedDocs: DocumentRecord[];
  question: string;
  isAsking: boolean;
  onQuestionChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export const QuestionPanel = ({
  activeUser,
  authorizedDocs,
  question,
  isAsking,
  onQuestionChange,
  onSubmit,
}: QuestionPanelProps) => (
  <section className="card" aria-label="Ask Company Brain">
    <div className="section-header">
      <div>
        <h2>Ask Company Brain</h2>
        <p className="muted">
          {activeUser
            ? `Queries run exclusively against ${String(authorizedDocs.length)} document${authorizedDocs.length === 1 ? '' : 's'} authorized for ${activeUser.name}.`
            : 'Select a user above to ask a question.'}
        </p>
      </div>
      {activeUser ? (
        <details className="docs-disclosure">
          <summary>Authorized docs ({authorizedDocs.length})</summary>
          <ul className="authorized-doc-list">
            {authorizedDocs.map((doc) => (
              <li key={doc.doc_id}>
                <span className="doc-mini-id">{doc.doc_id}</span>
                <span>{doc.title}</span>
                <span
                  className={`badge status-badge status-${doc.status.toLowerCase()}`}
                >
                  {doc.status}
                </span>
                <span className="pill group-pill">{doc.access_group}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>

    <div className="preset-block">
      <span className="preset-label">Quick-fill pilot questions:</span>
      <div className="preset-list">
        {QUICK_QUESTION_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="preset-button"
            disabled={!activeUser || isAsking}
            onClick={() => {
              onQuestionChange(preset.question);
            }}
          >
            {preset.label}
          </button>
        ))}
      </div>
    </div>

    <form className="ask-form" onSubmit={onSubmit}>
      <label className="sr-only" htmlFor="question-input">
        Question
      </label>
      <textarea
        id="question-input"
        rows={3}
        value={question}
        disabled={!activeUser || isAsking}
        placeholder="Ask about Cedarline policies, vendor onboarding, ops checklists, or payment terms..."
        onChange={(event) => {
          onQuestionChange(event.target.value);
        }}
      />
      <div className="form-actions">
        <button
          type="submit"
          className="primary-button"
          disabled={!activeUser || isAsking || question.trim().length === 0}
        >
          {isAsking ? 'Synthesizing answer...' : 'Ask Question'}
        </button>
      </div>
    </form>
  </section>
);

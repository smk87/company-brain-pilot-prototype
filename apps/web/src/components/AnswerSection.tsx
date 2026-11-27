import type { AskResponse, SynthesisMode } from '@company-brain/shared';

export interface AnswerSectionProps {
  response: AskResponse | null;
  errorMessage: string | null;
}

const formatModeLabel = (mode: SynthesisMode): string =>
  mode === 'groq' ? 'Groq AI Synthesis' : 'Refusal Guard';

export const AnswerSection = ({ response, errorMessage }: AnswerSectionProps) => {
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
    </section>
  );
};

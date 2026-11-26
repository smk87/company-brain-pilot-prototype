import type { Citation, DocumentRecord, DocumentStatus } from '@company-brain/shared';

export interface RankedDocument {
  document: DocumentRecord;
  trustRank: number;
  relevanceScore: number;
  recencyScore: number;
  matchedTerms: string[];
}

const TRUST_RANK: Record<DocumentStatus, number> = {
  Approved: 4,
  Reference: 3,
  Draft: 2,
  Outdated: 1,
  Unknown: 0,
};

const STOP_WORDS = new Set([
  'a',
  'about',
  'active',
  'all',
  'am',
  'an',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'been',
  'being',
  'but',
  'by',
  'can',
  'could',
  'current',
  'currently',
  'did',
  'do',
  'does',
  'for',
  'from',
  'had',
  'has',
  'have',
  'how',
  'i',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'latest',
  'may',
  'me',
  'might',
  'must',
  'new',
  'not',
  'now',
  'of',
  'on',
  'onto',
  'or',
  'our',
  'out',
  'please',
  'recent',
  'recently',
  'shall',
  'should',
  'so',
  'some',
  'tell',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'those',
  'to',
  'up',
  'us',
  'use',
  'using',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
]);

// Generic document words carry less topical specificity than domain terms.
const GENERIC_DOC_WORDS = new Set([
  'checklist',
  'doc',
  'document',
  'file',
  'form',
  'guideline',
  'info',
  'information',
  'memo',
  'note',
  'policy',
  'procedure',
  'process',
  'rule',
  'sop',
  'standard',
  'vendor',
]);

const normalizeToken = (raw: string): string => {
  const lower = raw.toLowerCase();
  if (lower.length > 4 && lower.endsWith('ies')) {
    return `${lower.slice(0, -3)}y`;
  }
  if (lower.length > 4 && (lower.endsWith('es') || lower.endsWith('ed'))) {
    return lower.slice(0, -2);
  }
  if (lower.length > 4 && lower.endsWith('ing')) {
    return lower.slice(0, -3);
  }
  if (lower.length > 3 && lower.endsWith('s') && !lower.endsWith('ss')) {
    return lower.slice(0, -1);
  }
  return lower;
};

export const extractQueryTerms = (text: string): string[] => {
  const rawMatches = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const significant: string[] = [];

  for (let i = 0; i < rawMatches.length; i += 1) {
    const token = rawMatches[i];
    if (!token || STOP_WORDS.has(token)) {
      continue;
    }
    if (token.length === 1) {
      // Keep single-character identifiers like "Vendor Z" or "Plan B".
      const prev = i > 0 ? rawMatches[i - 1] : undefined;
      if (prev && !STOP_WORDS.has(prev)) {
        significant.push(`${prev} ${token}`);
      }
      continue;
    }
    significant.push(normalizeToken(token));
  }

  return Array.from(new Set(significant));
};

const extractDocumentTokenSet = (text: string): Set<string> => {
  const rawMatches = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const tokens = new Set<string>();

  for (let i = 0; i < rawMatches.length; i += 1) {
    const token = rawMatches[i];
    if (!token) {
      continue;
    }
    tokens.add(token);
    tokens.add(normalizeToken(token));
    if (token.length === 1 && i > 0) {
      const prev = rawMatches[i - 1];
      if (prev) {
        tokens.add(`${prev} ${token}`);
        tokens.add(`${normalizeToken(prev)} ${token}`);
      }
    }
  }

  return tokens;
};

const termMatchesText = (
  term: string,
  normalizedLowerText: string,
  tokenSet: Set<string>,
): boolean => {
  if (term.includes(' ')) {
    return normalizedLowerText.includes(term) || tokenSet.has(term);
  }
  if (tokenSet.has(term)) {
    return true;
  }
  // Support mild stem variations such as "pay" <-> "payment" on longer roots.
  if (term.length >= 3) {
    for (const candidate of tokenSet) {
      if (
        candidate.startsWith(term) ||
        (candidate.length >= 3 && term.startsWith(candidate))
      ) {
        return true;
      }
    }
  }
  return false;
};

const parseRecencyTimestamp = (doc: DocumentRecord): number => {
  const candidates = [doc.last_reviewed, doc.last_modified];
  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return 0;
};

const scoreDocument = (
  question: string,
  queryTerms: string[],
  doc: DocumentRecord,
): RankedDocument | null => {
  if (queryTerms.length === 0) {
    return null;
  }

  const titleLower = `${doc.title} ${doc.file_name}`.toLowerCase();
  const bodyLower = doc.content.toLowerCase();
  const titleTokens = extractDocumentTokenSet(titleLower);
  const bodyTokens = extractDocumentTokenSet(bodyLower);
  const combinedTokens = new Set([...titleTokens, ...bodyTokens]);

  const matchedTerms: string[] = [];
  let weightedScore = 0;
  let specificMatches = 0;
  let specificTotal = 0;
  let totalWeight = 0;

  for (const term of queryTerms) {
    const isSpecific = !GENERIC_DOC_WORDS.has(term);
    const weight = term.includes(' ') ? 3 : isSpecific ? 2 : 0.75;
    totalWeight += weight;
    if (isSpecific) {
      specificTotal += 1;
    }

    const inTitle = termMatchesText(term, titleLower, titleTokens);
    const inBody = termMatchesText(term, bodyLower, bodyTokens);

    if (inTitle || inBody) {
      matchedTerms.push(term);
      if (isSpecific) {
        specificMatches += 1;
      }
      weightedScore += weight * (inTitle ? 1.5 : 1);
    }
  }

  // Reject vague or coincidental single-word overlaps on multi-term questions.
  const minMatched = queryTerms.length === 1 ? 1 : 2;
  if (matchedTerms.length < minMatched) {
    return null;
  }
  if (specificTotal > 0 && specificMatches === 0) {
    return null;
  }

  const coverageRatio =
    totalWeight > 0
      ? matchedTerms.reduce((acc, term) => {
          const weight = term.includes(' ') ? 3 : GENERIC_DOC_WORDS.has(term) ? 0.75 : 2;
          return acc + weight;
        }, 0) / totalWeight
      : 0;

  const minCoverage = queryTerms.length <= 2 ? 0.5 : 0.45;
  if (coverageRatio < minCoverage) {
    return null;
  }

  // Exact question phrase or distinctive entity phrase boosts relevance.
  const normalizedQuestion = question.trim().toLowerCase();
  const phraseBonus =
    normalizedQuestion.length > 8 &&
    (`${titleLower}\n${bodyLower}`.includes(normalizedQuestion) ||
      queryTerms.some((term) => term.includes(' ') && combinedTokens.has(term)))
      ? 1.5
      : 0;

  return {
    document: doc,
    trustRank: TRUST_RANK[doc.status],
    relevanceScore: weightedScore + phraseBonus + coverageRatio,
    recencyScore: parseRecencyTimestamp(doc),
    matchedTerms,
  };
};

export const selectRankedDocuments = (
  question: string,
  authorizedDocs: DocumentRecord[],
  maxResults = 3,
): RankedDocument[] => {
  const queryTerms = extractQueryTerms(question);
  if (queryTerms.length === 0 || authorizedDocs.length === 0) {
    return [];
  }

  const candidates: RankedDocument[] = [];
  for (const doc of authorizedDocs) {
    const scored = scoreDocument(question, queryTerms, doc);
    if (scored) {
      candidates.push(scored);
    }
  }

  if (candidates.length === 0) {
    return [];
  }

  // Primary sort: trust tier; secondary: relevance; tertiary: recency.
  candidates.sort((a, b) => {
    if (b.trustRank !== a.trustRank) {
      return b.trustRank - a.trustRank;
    }
    if (Math.abs(b.relevanceScore - a.relevanceScore) > 0.05) {
      return b.relevanceScore - a.relevanceScore;
    }
    if (b.recencyScore !== a.recencyScore) {
      return b.recencyScore - a.recencyScore;
    }
    return a.document.file_name.localeCompare(b.document.file_name);
  });

  const hasApproved = candidates.some((item) => item.document.status === 'Approved');
  const filtered = hasApproved
    ? candidates.filter(
        (item) =>
          item.document.status !== 'Draft' &&
          item.document.status !== 'Outdated' &&
          item.document.status !== 'Unknown',
      )
    : candidates;

  const top = filtered[0];
  if (!top) {
    return [];
  }

  // Keep only documents in the highest surviving tier that match equally well.
  return filtered
    .filter(
      (item, index) =>
        index === 0 ||
        (item.trustRank === top.trustRank &&
          item.relevanceScore >= top.relevanceScore * 0.8 &&
          item.matchedTerms.length >= top.matchedTerms.length),
    )
    .slice(0, maxResults);
};

export const toCitation = (doc: DocumentRecord): Citation => ({
  doc_id: doc.doc_id,
  file_name: doc.file_name,
  title: doc.title,
  status: doc.status,
  owner: doc.owner,
  last_reviewed: doc.last_reviewed,
  access_group: doc.access_group,
});

const splitContentSnippets = (content: string): string[] => {
  const lines = content
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^#+\s*/, '')
        .replace(/^[-*]\s+/, '')
        .trim(),
    )
    .filter((line) => line.length > 0);

  const snippets: string[] = [];
  for (const line of lines) {
    if (line.length <= 220) {
      snippets.push(line);
      continue;
    }
    const sentences = line
      .split(/(?<=[.!?])\s+/)
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    snippets.push(...sentences);
  }
  return snippets;
};

const extractRelevantSnippets = (
  doc: DocumentRecord,
  queryTerms: string[],
  limit = 4,
): string[] => {
  const snippets = splitContentSnippets(doc.content);
  if (snippets.length === 0) {
    return [];
  }

  const normalizedTitle = doc.title.trim().toLowerCase();
  const substantive = snippets.filter(
    (line, index) => !(index === 0 && line.toLowerCase() === normalizedTitle),
  );
  const pool = substantive.length > 0 ? substantive : snippets;

  if (pool.length <= limit) {
    return pool;
  }

  const scored = pool.map((snippet, index) => {
    const lower = snippet.toLowerCase();
    const tokens = extractDocumentTokenSet(lower);
    let score = 0;
    for (const term of queryTerms) {
      if (termMatchesText(term, lower, tokens)) {
        score += term.includes(' ') ? 3 : GENERIC_DOC_WORDS.has(term) ? 0.5 : 2;
      }
    }
    return { snippet, index, score };
  });

  const matching = scored
    .filter((item) => item.score > 0)
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index))
    .slice(0, limit)
    .sort((a, b) => a.index - b.index)
    .map((item) => item.snippet);

  if (matching.length > 0) {
    return matching;
  }

  return pool.slice(0, limit);
};

const buildStatusNotice = (doc: DocumentRecord): string | null => {
  if (doc.status === 'Approved') {
    return null;
  }
  if (doc.status === 'Reference') {
    return `Note: This answer relies on Reference documentation (${doc.title}, ${doc.file_name}) rather than a formally Approved policy.`;
  }
  if (doc.status === 'Unknown') {
    return `Note: This document (${doc.title}, ${doc.file_name}) has Unknown verification status (missing or unindexed metadata) because no Approved policy matched your question.`;
  }
  return `Note: No Approved policy matched; this relies on ${doc.status} documentation (${doc.title}, ${doc.file_name}).`;
};

export const buildFallbackAnswer = (
  question: string,
  rankedDocs: RankedDocument[],
): string => {
  const primary = rankedDocs[0];
  if (!primary) {
    return "I don't know based on the documents you are authorized to access.";
  }

  const queryTerms = extractQueryTerms(question);
  const parts: string[] = [];
  const notice = buildStatusNotice(primary.document);
  if (notice) {
    parts.push(notice);
  }

  const snippets = extractRelevantSnippets(primary.document, queryTerms, 4);
  if (snippets.length > 0) {
    parts.push(
      `According to ${primary.document.title} (${primary.document.file_name}):\n- ${snippets.join('\n- ')}`,
    );
  } else {
    parts.push(
      `Matched ${primary.document.title} (${primary.document.file_name}), though the document contains no body text.`,
    );
  }

  return parts.join('\n\n');
};

export const buildPromptContext = (rankedDocs: RankedDocument[]): string =>
  rankedDocs
    .map(({ document }, index) =>
      [
        `[Source ${String(index + 1)}]`,
        `doc_id: ${document.doc_id}`,
        `file_name: ${document.file_name}`,
        `title: ${document.title}`,
        `status: ${document.status}`,
        `owner: ${document.owner}`,
        `last_reviewed: ${document.last_reviewed}`,
        `access_group: ${document.access_group}`,
        'content:',
        document.content,
      ].join('\n'),
    )
    .join('\n\n---\n\n');

export const isRefusalAnswer = (answer: string): boolean => {
  const normalized = answer.trim().toLowerCase();
  return (
    normalized.startsWith("i don't know") ||
    normalized.startsWith('i do not know') ||
    normalized.includes("i don't know based on")
  );
};

export const DEFAULT_REFUSAL_ANSWER =
  "I don't know based on the documents you are authorized to access. No authorized Cedarline document supports an answer to this question.";

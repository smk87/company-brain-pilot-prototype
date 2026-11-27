import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { ChatGroq } from '@langchain/groq';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';

import type { AskResponse, DocumentRecord } from '@company-brain/shared';

import {
  DEFAULT_REFUSAL_ANSWER,
  buildPromptContext,
  isRefusalAnswer,
  selectRankedDocuments,
  toCitation,
  type RankedDocument,
} from '../helpers/qaGraph.js';
import type { DataStore } from './dataStore.js';

export class QaGraphError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'QaGraphError';
    this.statusCode = statusCode;
  }
}

export type LlmInvokeFn = (messages: [SystemMessage, HumanMessage]) => Promise<string>;

export interface QaGraphDeps {
  dataStore: DataStore;
  groqApiKey?: string;
  groqModel: string;
  llmInvoke?: LlmInvokeFn;
  fetchFn?: typeof fetch;
}

export interface QaGraphService {
  ask: (input: { userId: string; question: string }) => Promise<AskResponse>;
}

const QaStateAnnotation = Annotation.Root({
  userId: Annotation<string>,
  question: Annotation<string>,
  authorizedDocs: Annotation<DocumentRecord[]>,
  rankedDocs: Annotation<RankedDocument[]>,
  response: Annotation<AskResponse | undefined>,
});

type QaState = typeof QaStateAnnotation.State;

const SYSTEM_PROMPT = [
  "You are Cedarline Property Management's internal Company Brain assistant.",
  'Answer the user question ONLY using the provided authorized source documents.',
  'Follow the trust hierarchy strictly: Approved > Reference > Draft > Outdated > Unknown.',
  'If the best available source has status Reference, Draft, Outdated, or Unknown (not Approved), explicitly state that status caveat in your answer.',
  'If the provided sources do not contain enough evidence to answer the question, respond starting with "I don\'t know" and explain why without guessing.',
  'Keep the answer clear, concise, and grounded in exact details from the sources.',
].join(' ');

const extractMessageText = (content: unknown): string => {
  if (typeof content === 'string') {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') {
          return part;
        }
        if (typeof part === 'object' && part !== null && 'text' in part) {
          const textValue = (part as { text?: unknown }).text;
          if (typeof textValue === 'string') {
            return textValue;
          }
        }
        return '';
      })
      .join('\n')
      .trim();
  }
  return '';
};

const extractErrorStatus = (error: unknown): number => {
  if (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof (error as { status?: unknown }).status === 'number'
  ) {
    const status = (error as { status: number }).status;
    return status >= 500 ? 502 : status;
  }
  return 502;
};

const createGroqInvoker = (
  groqApiKey: string | undefined,
  groqModel: string,
  customInvoker?: LlmInvokeFn,
  fetchFn?: typeof fetch,
): LlmInvokeFn | undefined => {
  if (customInvoker) {
    return customInvoker;
  }

  const trimmedKey = groqApiKey?.trim();
  if (!trimmedKey) {
    return undefined;
  }

  const model = new ChatGroq({
    apiKey: trimmedKey,
    model: groqModel,
    temperature: 0.15,
    ...(fetchFn ? { fetch: fetchFn } : {}),
  });

  return async (messages) => {
    try {
      const result = await model.invoke(messages);
      return extractMessageText(result.content);
    } catch (error) {
      if (error instanceof QaGraphError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new QaGraphError(extractErrorStatus(error), `Groq API error: ${message}`);
    }
  };
};

export const createQaGraph = (deps: QaGraphDeps): QaGraphService => {
  const llmInvoke = createGroqInvoker(
    deps.groqApiKey,
    deps.groqModel,
    deps.llmInvoke,
    deps.fetchFn,
  );

  // Stage 1: ensure cached Drive corpus is fresh and read latest users.csv,
  // then enforce user access control strictly.
  const filterAuthorizedDocs = async (state: QaState): Promise<Partial<QaState>> => {
    await deps.dataStore.refreshUsers();
    const authorizedDocs = deps.dataStore.getAuthorizedDocumentsForUser(state.userId);
    return { authorizedDocs };
  };

  // Stage 2: rank authorized documents by trust tier, relevance, and recency.
  const rankAndSelectDocs = (state: QaState): Partial<QaState> => {
    const rankedDocs = selectRankedDocuments(state.question, state.authorizedDocs);
    return { rankedDocs };
  };

  // Stage 3: synthesize grounded answer via Groq AI, or refuse when no evidence exists.
  const synthesizeOrRefuse = async (state: QaState): Promise<Partial<QaState>> => {
    if (!state.question.trim() || state.rankedDocs.length === 0) {
      return {
        response: {
          answer: DEFAULT_REFUSAL_ANSWER,
          citations: [],
          refused: true,
          mode: 'refusal',
        },
      };
    }

    if (!llmInvoke) {
      throw new QaGraphError(
        503,
        'GROQ_API_KEY is not configured. Set GROQ_API_KEY in .env to generate answers.',
      );
    }

    const citations = state.rankedDocs.map((item) => toCitation(item.document));
    const promptContext = buildPromptContext(state.rankedDocs);
    const messages: [SystemMessage, HumanMessage] = [
      new SystemMessage(SYSTEM_PROMPT),
      new HumanMessage(
        `Question: ${state.question}\n\nAuthorized Sources:\n${promptContext}`,
      ),
    ];
    const answer = (await llmInvoke(messages)).trim();

    if (!answer || isRefusalAnswer(answer)) {
      return {
        response: {
          answer: answer || DEFAULT_REFUSAL_ANSWER,
          citations: [],
          refused: true,
          mode: 'refusal',
        },
      };
    }

    return {
      response: {
        answer,
        citations,
        refused: false,
        mode: 'groq',
      },
    };
  };

  const compiled = new StateGraph(QaStateAnnotation)
    .addNode('filterAuthorizedDocs', filterAuthorizedDocs)
    .addNode('rankAndSelectDocs', rankAndSelectDocs)
    .addNode('synthesizeOrRefuse', synthesizeOrRefuse)
    .addEdge(START, 'filterAuthorizedDocs')
    .addEdge('filterAuthorizedDocs', 'rankAndSelectDocs')
    .addEdge('rankAndSelectDocs', 'synthesizeOrRefuse')
    .addEdge('synthesizeOrRefuse', END)
    .compile();

  return {
    ask: async ({ userId, question }) => {
      const finalState = await compiled.invoke({
        userId,
        question,
        authorizedDocs: [],
        rankedDocs: [],
        response: undefined,
      });

      if (!finalState.response) {
        return {
          answer: DEFAULT_REFUSAL_ANSWER,
          citations: [],
          refused: true,
          mode: 'refusal',
        };
      }

      return finalState.response;
    },
  };
};

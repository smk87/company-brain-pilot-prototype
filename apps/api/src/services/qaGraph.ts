import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { ChatMistralAI } from '@langchain/mistralai';

import type { AskResponse, DocumentRecord } from '@company-brain/shared';

import {
  DEFAULT_REFUSAL_ANSWER,
  buildFallbackAnswer,
  buildPromptContext,
  isRefusalAnswer,
  selectRankedDocuments,
  toCitation,
  type RankedDocument,
} from '../helpers/qaGraph.js';
import type { DataStore } from './dataStore.js';

export type LlmInvokeFn = (messages: [SystemMessage, HumanMessage]) => Promise<string>;

export interface QaGraphDeps {
  dataStore: DataStore;
  mistralApiKey?: string;
  mistralModel: string;
  llmInvoke?: LlmInvokeFn;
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

const createMistralInvoker = (
  mistralApiKey: string | undefined,
  mistralModel: string,
  customInvoker?: LlmInvokeFn,
): LlmInvokeFn | undefined => {
  if (customInvoker) {
    return customInvoker;
  }

  const trimmedKey = mistralApiKey?.trim();
  if (!trimmedKey) {
    return undefined;
  }

  const model = new ChatMistralAI({
    apiKey: trimmedKey,
    model: mistralModel,
    temperature: 0,
  });

  return async (messages) => {
    const result = await model.invoke(messages);
    return extractMessageText(result.content);
  };
};

export const createQaGraph = (deps: QaGraphDeps): QaGraphService => {
  const llmInvoke = createMistralInvoker(
    deps.mistralApiKey,
    deps.mistralModel,
    deps.llmInvoke,
  );

  // Stage 1: refresh cached Drive data if stale, then enforce user access control strictly.
  const filterAuthorizedDocs = async (state: QaState): Promise<Partial<QaState>> => {
    await deps.dataStore.ensureFresh();
    const authorizedDocs = deps.dataStore.getAuthorizedDocumentsForUser(state.userId);
    return { authorizedDocs };
  };

  // Stage 2: rank authorized documents by trust tier, relevance, and recency.
  const rankAndSelectDocs = (state: QaState): Partial<QaState> => {
    const rankedDocs = selectRankedDocuments(state.question, state.authorizedDocs);
    return { rankedDocs };
  };

  // Stage 3: synthesize grounded answer via Mistral or deterministic fallback, or refuse.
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

    const citations = state.rankedDocs.map((item) => toCitation(item.document));

    if (llmInvoke) {
      const promptContext = buildPromptContext(state.rankedDocs);
      const messages: [SystemMessage, HumanMessage] = [
        new SystemMessage(SYSTEM_PROMPT),
        new HumanMessage(
          `Question: ${state.question}\n\nAuthorized Sources:\n${promptContext}`,
        ),
      ];
      const synthesized = (await llmInvoke(messages)).trim();
      const hasSynthesized = synthesized.length > 0;
      const answer = hasSynthesized
        ? synthesized
        : buildFallbackAnswer(state.question, state.rankedDocs);

      if (isRefusalAnswer(answer)) {
        return {
          response: {
            answer,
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
          mode: hasSynthesized ? 'mistral' : 'fallback',
        },
      };
    }

    const fallbackAnswer = buildFallbackAnswer(state.question, state.rankedDocs);
    return {
      response: {
        answer: fallbackAnswer,
        citations,
        refused: false,
        mode: 'fallback',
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

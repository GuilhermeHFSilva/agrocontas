import { EmbedContentRequest, GoogleGenerativeAI, TaskType } from "@google/generative-ai";
import { nfeResponseSchema } from "../schemas/nfeSchema";
import {
  NFE_EXTRACTION_SYSTEM_INSTRUCTION,
  NFE_EXTRACTION_USER_PROMPT,
  RAG_SYSTEM_INSTRUCTION,
} from "./promptTemplate";
import { NfeExtracao } from "../../src/types/nfe";
import { arrayBufferToBase64 } from "../utils/binaryConverter";
import { ServiceError } from "../utils/serviceError";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_MODEL_ROTATION = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-2.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-2.5-flash",
  "gemini-3-flash-preview",
  "gemini-4-hydrogen",
];
const OBSOLETE_MODELS = ["gemini-1.5-flash", "gemini-1.5-pro", "gemini-1.0-pro"];
const OBSOLETE_EMBEDDING_MODELS = ["text-embedding-004", "embedding-001"];
const DEFAULT_EMBEDDING_MODELS = ["gemini-embedding-001"];
export const EMBEDDING_OUTPUT_DIMENSIONALITY = 768;
const EMBEDDING_BATCH_SIZE = 50;

interface EmbedContentRequestWithDimensionality extends EmbedContentRequest {
  outputDimensionality?: number;
}

function isRateLimitError(message: string): boolean {
  return /\b(429|quota|rate|resource_exhausted)\b/i.test(message);
}

function isTransientError(message: string): boolean {
  return /\b(429|500|502|503|504|quota|rate|temporarily|overloaded)\b/i.test(message);
}

function buildEmbeddingError(prefix: string, rawError: string): ServiceError {
  if (isRateLimitError(rawError)) {
    return new ServiceError(
      `${prefix}: limite temporário da cota gratuita da API do Gemini atingido (429). Aguarde cerca de 60 segundos e tente novamente — os vetores já sincronizados foram preservados.`,
      429
    );
  }
  return new ServiceError(`${prefix}: ${rawError}`, 502);
}

function sanitizeJsonMarkdown(rawResponseText: string): string {
  return rawResponseText
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/```$/i, "")
    .trim();
}

function parseExtractionResponse(rawText: string): NfeExtracao {
  try {
    const cleanJson = sanitizeJsonMarkdown(rawText);
    return JSON.parse(cleanJson) as NfeExtracao;
  } catch {
    throw new Error("Falha ao processar o formato JSON retornado pela inteligência artificial.");
  }
}

export class GeminiService {
  private createClient(apiKey: string): GoogleGenerativeAI {
    if (!apiKey) {
      throw new Error(
        "Chave da API do Gemini não configurada. Informe a chave no cabeçalho ou nas variáveis de ambiente."
      );
    }
    return new GoogleGenerativeAI(apiKey);
  }

  async testConnection(
    apiKey: string,
    modelName: string = DEFAULT_MODEL
  ): Promise<{ success: boolean; model: string }> {
    const client = this.createClient(apiKey);
    const targetModel = modelName || DEFAULT_MODEL;
    const model = client.getGenerativeModel({ model: targetModel });

    await model.generateContent("ping");
    return { success: true, model: targetModel };
  }

  async extrairDadosNfe(
    fileBuffer: ArrayBuffer | Uint8Array,
    apiKey: string,
    modelName: string = DEFAULT_MODEL
  ): Promise<NfeExtracao> {
    const client = this.createClient(apiKey);
    const targetModel = modelName || DEFAULT_MODEL;

    const model = client.getGenerativeModel({
      model: targetModel,
      systemInstruction: NFE_EXTRACTION_SYSTEM_INSTRUCTION,
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: nfeResponseSchema,
        temperature: 0.1,
      },
    });

    const pdfPart = {
      inlineData: {
        data: arrayBufferToBase64(fileBuffer),
        mimeType: "application/pdf",
      },
    };

    const result = await model.generateContent([
      pdfPart,
      NFE_EXTRACTION_USER_PROMPT,
    ]);

    const responseText = result.response.text();
    if (!responseText) {
      throw new Error("A API do Gemini retornou uma resposta vazia.");
    }

    return parseExtractionResponse(responseText);
  }

  private resolveRagModels(customModel?: string): string[] {
    let baseModel = (customModel || DEFAULT_MODEL).trim();
    if (OBSOLETE_MODELS.includes(baseModel)) {
      baseModel = DEFAULT_MODEL;
    }
    if (!DEFAULT_MODEL_ROTATION.includes(baseModel)) {
      return [baseModel, ...DEFAULT_MODEL_ROTATION];
    }
    const idx = DEFAULT_MODEL_ROTATION.indexOf(baseModel);
    return [...DEFAULT_MODEL_ROTATION.slice(idx), ...DEFAULT_MODEL_ROTATION.slice(0, idx)];
  }

  private resolveEmbeddingModels(preferredModel?: string): string[] {
    const cleaned = preferredModel?.trim();
    if (!cleaned || OBSOLETE_EMBEDDING_MODELS.includes(cleaned)) {
      return DEFAULT_EMBEDDING_MODELS;
    }
    const rest = DEFAULT_EMBEDDING_MODELS.filter((m) => m !== cleaned);
    return [cleaned, ...rest];
  }

  async gerarEmbeddingTexto(
    texto: string,
    taskType: TaskType = TaskType.RETRIEVAL_QUERY,
    apiKey: string,
    preferredModel?: string
  ): Promise<{ vetor: number[]; modelUsed: string }> {
    const client = this.createClient(apiKey);
    const modelos = this.resolveEmbeddingModels(preferredModel);
    let ultimoErro = "Falha desconhecida ao gerar embedding.";

    for (const targetModel of modelos) {
      try {
        const model = client.getGenerativeModel({ model: targetModel });
        const requestPayload: EmbedContentRequestWithDimensionality = {
          content: { role: "user", parts: [{ text: texto }] },
          taskType,
          outputDimensionality: EMBEDDING_OUTPUT_DIMENSIONALITY,
        };
        const result = await model.embedContent(requestPayload);
        const values = result.embedding?.values;
        if (!values || values.length === 0) {
          throw new Error("Vetor de embedding retornado vazio.");
        }
        return { vetor: values, modelUsed: targetModel };
      } catch (error: unknown) {
        ultimoErro = error instanceof Error ? error.message : String(error);
        if (isRateLimitError(ultimoErro)) {
          break;
        }
        if (isTransientError(ultimoErro)) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
    }

    throw buildEmbeddingError("Erro ao gerar embedding da consulta", ultimoErro);
  }

  async gerarEmbeddingsDocumentos(
    docs: Array<{ titulo: string; conteudo: string }>,
    apiKey: string,
    preferredModel?: string
  ): Promise<{ vetores: number[][]; modelUsed: string }> {
    if (docs.length === 0) {
      return { vetores: [], modelUsed: this.resolveEmbeddingModels(preferredModel)[0] };
    }

    const client = this.createClient(apiKey);
    const modelos = this.resolveEmbeddingModels(preferredModel);
    let ultimoErro = "Falha desconhecida ao gerar embeddings em lote.";

    for (const targetModel of modelos) {
      try {
        const model = client.getGenerativeModel({ model: targetModel });
        const vetores: number[][] = [];

        for (let i = 0; i < docs.length; i += EMBEDDING_BATCH_SIZE) {
          const chunk = docs.slice(i, i + EMBEDDING_BATCH_SIZE);
          const requests: EmbedContentRequestWithDimensionality[] = chunk.map((d) => ({
            content: { role: "user", parts: [{ text: d.conteudo }] },
            taskType: TaskType.RETRIEVAL_DOCUMENT,
            title: d.titulo,
            outputDimensionality: EMBEDDING_OUTPUT_DIMENSIONALITY,
          }));

          const res = await model.batchEmbedContents({ requests });
          if (!res.embeddings || res.embeddings.length !== chunk.length) {
            throw new Error("Quantidade de embeddings retornada difere do lote enviado.");
          }
          for (const emb of res.embeddings) {
            if (!emb.values || emb.values.length === 0) {
              throw new Error("Embedding vazio retornado no lote.");
            }
            vetores.push(emb.values);
          }
        }

        return { vetores, modelUsed: targetModel };
      } catch (error: unknown) {
        ultimoErro = error instanceof Error ? error.message : String(error);
        if (isRateLimitError(ultimoErro)) {
          break;
        }
        if (isTransientError(ultimoErro)) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
    }

    throw buildEmbeddingError("Erro ao vetorizar documentos do banco", ultimoErro);
  }

  async gerarRespostaRag(
    userPrompt: string,
    apiKey: string,
    modelName?: string
  ): Promise<{ resposta: string; modelUsed: string }> {
    const client = this.createClient(apiKey);
    const modelos = this.resolveRagModels(modelName);
    let ultimoErro = "Falha desconhecida ao gerar resposta.";

    for (const targetModel of modelos) {
      try {
        const model = client.getGenerativeModel({
          model: targetModel,
          systemInstruction: RAG_SYSTEM_INSTRUCTION,
          generationConfig: {
            temperature: 0.2,
          },
        });

        const result = await model.generateContent(userPrompt);
        const text = result.response.text();
        if (!text || text.trim().length === 0) {
          throw new Error("A API do Gemini retornou uma resposta vazia.");
        }

        return { resposta: text.trim(), modelUsed: targetModel };
      } catch (error: unknown) {
        ultimoErro = error instanceof Error ? error.message : String(error);
        if (isTransientError(ultimoErro)) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
    }

    throw new Error(`Não foi possível gerar a resposta com o LLM: ${ultimoErro}`);
  }
}

export const geminiService = new GeminiService();

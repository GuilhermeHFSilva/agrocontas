import { EmbedContentRequest, GoogleGenerativeAI, TaskType } from "@google/generative-ai";
import { env } from "../config/env";
import { nfeResponseSchema } from "../schemas/nfeSchema";
import {
  NFE_EXTRACTION_SYSTEM_INSTRUCTION,
  NFE_EXTRACTION_USER_PROMPT,
  RAG_SYSTEM_INSTRUCTION,
} from "./promptTemplate";
import { NfeExtracao } from "../types/nfe";
import { uint8ArrayToBase64 } from "../utils/binaryConverter";
import { AppError, getErrorMessage } from "../utils/errorHandler";

export const DEFAULT_MODEL_ROTATION: string[] = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-2.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-2.5-flash",
  "gemini-3-flash-preview",
  "gemini-4-hydrogen",
];

const DEFAULT_FALLBACK_MODEL = "gemini-3.5-flash-lite";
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

function buildEmbeddingAppError(prefix: string, rawError: string): AppError {
  if (isRateLimitError(rawError)) {
    return new AppError(
      `${prefix}: limite temporário da cota gratuita da API do Gemini atingido (429). Aguarde cerca de 60 segundos e tente novamente — os vetores já sincronizados foram preservados.`,
      429
    );
  }
  return new AppError(`${prefix}: ${rawError}`, 502);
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
    const parsed = JSON.parse(cleanJson) as NfeExtracao;
    if (!parsed || typeof parsed !== "object") {
      throw new Error("O conteúdo retornado não é um objeto JSON válido.");
    }
    return parsed;
  } catch (error: unknown) {
    const detail = getErrorMessage(error);
    throw new AppError(
      `Falha ao processar o formato JSON retornado pela inteligência artificial: ${detail}`,
      502
    );
  }
}

export class GeminiService {
  private createClient(customApiKey?: string): GoogleGenerativeAI {
    const effectiveKey = customApiKey || env.GEMINI_API_KEY;
    if (!effectiveKey) {
      throw new AppError(
        "Chave da API do Gemini não configurada. Configure na aba de Configurações ou no arquivo .env.",
        400
      );
    }
    return new GoogleGenerativeAI(effectiveKey);
  }

  private resolveModelRotationSequence(customModel?: string): string[] {
    let baseModel = (customModel || env.GEMINI_MODEL || DEFAULT_FALLBACK_MODEL).trim();

    if (OBSOLETE_MODELS.includes(baseModel)) {
      baseModel = DEFAULT_FALLBACK_MODEL;
    }

    if (!DEFAULT_MODEL_ROTATION.includes(baseModel)) {
      return [baseModel, ...DEFAULT_MODEL_ROTATION];
    }

    const startIndex = DEFAULT_MODEL_ROTATION.indexOf(baseModel);
    return [
      ...DEFAULT_MODEL_ROTATION.slice(startIndex),
      ...DEFAULT_MODEL_ROTATION.slice(0, startIndex),
    ];
  }

  async testConnection(
    customApiKey?: string,
    customModel?: string
  ): Promise<{ success: boolean; model: string }> {
    const client = this.createClient(customApiKey);
    const modelsToTry = this.resolveModelRotationSequence(customModel);

    let modelIndex = 0;
    let attempt = 1;

    while (true) {
      const targetModel = modelsToTry[modelIndex];
      try {
        console.log(
          `[GeminiService.testConnection] Tentativa ${attempt}: testando conexão com modelo '${targetModel}'...`
        );
        const model = client.getGenerativeModel({ model: targetModel });
        await model.generateContent("ping");
        console.log(
          `[GeminiService.testConnection] Conexão realizada com sucesso usando o modelo '${targetModel}'.`
        );
        return { success: true, model: targetModel };
      } catch (error: unknown) {
        const errorMsg = getErrorMessage(error);
        console.warn(
          `[GeminiService.testConnection] Erro na tentativa ${attempt} com '${targetModel}': ${errorMsg}`
        );

        modelIndex = (modelIndex + 1) % modelsToTry.length;
        const nextModel = modelsToTry[modelIndex];

        console.log(
          `[GeminiService.testConnection] Alternando para '${nextModel}' e retestando em 10 segundos...`
        );
        attempt++;
        await new Promise((resolve) => setTimeout(resolve, 10000));
      }
    }
  }

  async extrairDadosNfe(
    pdfData: Uint8Array | ArrayBuffer,
    customApiKey?: string,
    customModel?: string
  ): Promise<{ dados: NfeExtracao; modelUsed: string }> {
    const client = this.createClient(customApiKey);
    const modelsToTry = this.resolveModelRotationSequence(customModel);

    let modelIndex = 0;
    let attempt = 1;

    while (true) {
      const targetModel = modelsToTry[modelIndex];

      try {
        console.log(
          `[GeminiService.extrairDadosNfe] Tentativa ${attempt}: enviando PDF usando o modelo '${targetModel}'...`
        );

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
            data: uint8ArrayToBase64(pdfData),
            mimeType: "application/pdf",
          },
        };

        const result = await model.generateContent([
          pdfPart,
          NFE_EXTRACTION_USER_PROMPT,
        ]);

        const responseText = result.response.text();
        if (!responseText) {
          throw new AppError("A API do Gemini retornou uma resposta vazia.", 502);
        }

        const parsedData = parseExtractionResponse(responseText);

        console.log(
          `[GeminiService.extrairDadosNfe] Sucesso no processamento da Nota Fiscal com o modelo '${targetModel}' (tentativa ${attempt}).`
        );

        return { dados: parsedData, modelUsed: targetModel };
      } catch (error: unknown) {
        const errorMsg = getErrorMessage(error);
        console.warn(
          `[GeminiService.extrairDadosNfe] Erro na tentativa ${attempt} com o modelo '${targetModel}': ${errorMsg}`
        );

        modelIndex = (modelIndex + 1) % modelsToTry.length;
        const nextModel = modelsToTry[modelIndex];

        console.log(
          `[GeminiService.extrairDadosNfe] Alternando para o próximo modelo '${nextModel}'. Aguardando 10 segundos para nova tentativa...`
        );

        attempt++;
        await new Promise((resolve) => setTimeout(resolve, 10000));
      }
    }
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
    customApiKey?: string,
    preferredModel?: string
  ): Promise<{ vetor: number[]; modelUsed: string }> {
    const client = this.createClient(customApiKey);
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
        ultimoErro = getErrorMessage(error);
        if (isRateLimitError(ultimoErro)) {
          break;
        }
        if (isTransientError(ultimoErro)) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
    }

    throw buildEmbeddingAppError("Erro ao gerar embedding da consulta", ultimoErro);
  }

  async gerarEmbeddingsDocumentos(
    docs: Array<{ titulo: string; conteudo: string }>,
    customApiKey?: string,
    preferredModel?: string
  ): Promise<{ vetores: number[][]; modelUsed: string }> {
    if (docs.length === 0) {
      return { vetores: [], modelUsed: this.resolveEmbeddingModels(preferredModel)[0] };
    }

    const client = this.createClient(customApiKey);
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
        ultimoErro = getErrorMessage(error);
        if (isRateLimitError(ultimoErro)) {
          break;
        }
        if (isTransientError(ultimoErro)) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
    }

    throw buildEmbeddingAppError("Erro ao vetorizar documentos do banco", ultimoErro);
  }

  async gerarRespostaRag(
    userPrompt: string,
    customApiKey?: string,
    customModel?: string
  ): Promise<{ resposta: string; modelUsed: string }> {
    const client = this.createClient(customApiKey);
    const modelsToTry = this.resolveModelRotationSequence(customModel);
    let ultimoErro = "Falha desconhecida ao gerar resposta.";

    for (const targetModel of modelsToTry) {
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
          throw new AppError("A API do Gemini retornou uma resposta vazia.", 502);
        }

        return { resposta: text.trim(), modelUsed: targetModel };
      } catch (error: unknown) {
        ultimoErro = getErrorMessage(error);
        if (isTransientError(ultimoErro)) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
    }

    throw new AppError(`Não foi possível gerar a resposta com o LLM: ${ultimoErro}`, 502);
  }
}

export const geminiService = new GeminiService();


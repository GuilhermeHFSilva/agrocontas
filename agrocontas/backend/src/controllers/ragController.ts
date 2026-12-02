import { Request, Response } from "express";
import { getDb } from "../db/connection";
import { consultarRag, reindexarRag } from "../services/ragService";
import { carregarSeedRag } from "../services/ragSeedService";
import { ApiResponse } from "../types/nfe";
import { RagQueryResponse, RagReindexResponse, RagSeedResponse } from "../types/rag";
import { AppError, getErrorMessage } from "../utils/errorHandler";
import { ServiceError } from "../utils/serviceError";

function extractHeaderValue(req: Request, headerName: string): string | undefined {
  const value = req.headers[headerName];
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return undefined;
}

function handleRagError<T>(res: Response<ApiResponse<T>>, error: unknown): void {
  if (error instanceof ServiceError || error instanceof AppError) {
    res.status(error.statusCode).json({ success: false, error: error.message });
    return;
  }
  console.error("[RagController] Erro inesperado:", error);
  res.status(500).json({ success: false, error: getErrorMessage(error) });
}

export class RagController {
  async query(req: Request, res: Response<ApiResponse<RagQueryResponse>>): Promise<void> {
    try {
      const body = (req.body || {}) as { pergunta?: unknown; modo?: unknown; topK?: unknown };
      const apiKey = extractHeaderValue(req, "x-gemini-api-key");
      const model = extractHeaderValue(req, "x-gemini-model");

      const data = await consultarRag(getDb(), {
        pergunta: body.pergunta,
        modo: body.modo,
        topK: body.topK,
        apiKey,
        model,
      });

      res.status(200).json({
        success: true,
        message: "Consulta RAG concluída com sucesso.",
        data,
        model: data.modeloGeracao,
      });
    } catch (error: unknown) {
      handleRagError(res, error);
    }
  }

  async reindex(req: Request, res: Response<ApiResponse<RagReindexResponse>>): Promise<void> {
    try {
      const apiKey = extractHeaderValue(req, "x-gemini-api-key");
      const data = await reindexarRag(getDb(), apiKey);

      res.status(200).json({
        success: true,
        message: "Índice vetorial sincronizado com sucesso.",
        data,
      });
    } catch (error: unknown) {
      handleRagError(res, error);
    }
  }

  async seed(_req: Request, res: Response<ApiResponse<RagSeedResponse>>): Promise<void> {
    try {
      const data = await carregarSeedRag(getDb());

      res.status(200).json({
        success: true,
        message: "Base de dados populada com seed_rag.sql com sucesso.",
        data,
      });
    } catch (error: unknown) {
      handleRagError(res, error);
    }
  }
}

export const ragController = new RagController();

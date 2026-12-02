import { createD1Db } from "../../db/d1Adapter";
import { reindexarRag } from "../../services/ragService";
import { Env } from "../../types/env";
import { jsonError, jsonSuccess } from "../../utils/httpResponse";
import { ServiceError } from "../../utils/serviceError";

function resolveHeader(request: Request, name: string): string | undefined {
  const value = request.headers.get(name);
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const apiKey = resolveHeader(request, "x-gemini-api-key") || env.GEMINI_API_KEY || "";
    const data = await reindexarRag(createD1Db(env.DB), apiKey);
    return jsonSuccess(data, "Índice vetorial sincronizado com sucesso.");
  } catch (error: unknown) {
    if (error instanceof ServiceError) {
      return jsonError(error.message, error.statusCode);
    }
    const message = error instanceof Error ? error.message : "Erro ao sincronizar embeddings.";
    return jsonError(message, 500);
  }
};

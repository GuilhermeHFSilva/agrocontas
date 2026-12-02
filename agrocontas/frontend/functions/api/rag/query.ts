import { createD1Db } from "../../db/d1Adapter";
import { consultarRag } from "../../services/ragService";
import { Env } from "../../types/env";
import { jsonError, jsonSuccess } from "../../utils/httpResponse";
import { ServiceError } from "../../utils/serviceError";

function resolveHeader(request: Request, name: string): string | undefined {
  const value = request.headers.get(name);
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      pergunta?: unknown;
      modo?: unknown;
      topK?: unknown;
    };

    const apiKey = resolveHeader(request, "x-gemini-api-key") || env.GEMINI_API_KEY || "";
    const model = resolveHeader(request, "x-gemini-model") || env.GEMINI_MODEL;

    const data = await consultarRag(createD1Db(env.DB), {
      pergunta: body.pergunta,
      modo: body.modo,
      topK: body.topK,
      apiKey,
      model,
    });

    return jsonSuccess(data, "Consulta RAG concluída com sucesso.");
  } catch (error: unknown) {
    if (error instanceof ServiceError) {
      return jsonError(error.message, error.statusCode);
    }
    const message = error instanceof Error ? error.message : "Erro ao processar consulta RAG.";
    return jsonError(message, 500);
  }
};

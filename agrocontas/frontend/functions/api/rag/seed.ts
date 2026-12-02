import { createD1Db } from "../../db/d1Adapter";
import { carregarSeedRag } from "../../services/ragSeedService";
import { Env } from "../../types/env";
import { jsonError, jsonSuccess } from "../../utils/httpResponse";
import { ServiceError } from "../../utils/serviceError";

export const onRequestPost: PagesFunction<Env> = async ({ env }) => {
  try {
    const data = await carregarSeedRag(createD1Db(env.DB));
    return jsonSuccess(data, "Base de dados populada com seed_rag.sql com sucesso.");
  } catch (error: unknown) {
    if (error instanceof ServiceError) {
      return jsonError(error.message, error.statusCode);
    }
    const message = error instanceof Error ? error.message : "Erro ao carregar seed_rag.sql no banco de dados.";
    return jsonError(message, 500);
  }
};

import { ApiResponse } from "../types/nfe";
import { RagQueryRequest, RagQueryResponse, RagReindexResponse, RagSeedResponse } from "../types/rag";
import { getSettings } from "./api";

function buildEndpoint(endpointPath: string): string {
  const base = getSettings().apiUrl.trim().replace(/\/+$/, "");
  return `${base}${endpointPath}`;
}

function buildHeaders(): Record<string, string> {
  const settings = getSettings();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (settings.geminiApiKey && settings.geminiApiKey.trim().length > 0) {
    headers["x-gemini-api-key"] = settings.geminiApiKey.trim();
  }
  if (settings.geminiModel && settings.geminiModel.trim().length > 0) {
    headers["x-gemini-model"] = settings.geminiModel.trim();
  }
  return headers;
}

export async function consultarRag(payload: RagQueryRequest): Promise<RagQueryResponse> {
  const response = await fetch(buildEndpoint("/api/rag/query"), {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify(payload),
  });

  let data: ApiResponse<RagQueryResponse>;
  try {
    data = await response.json();
  } catch {
    throw new Error("Resposta inválida do servidor ao consultar o agente RAG.");
  }

  if (!response.ok || !data.success || !data.data) {
    throw new Error(data.error || "Falha ao executar consulta com RAG.");
  }

  return data.data;
}

export async function carregarSeedRag(): Promise<RagSeedResponse> {
  const response = await fetch(buildEndpoint("/api/rag/seed"), {
    method: "POST",
    headers: buildHeaders(),
  });

  let data: ApiResponse<RagSeedResponse>;
  try {
    data = await response.json();
  } catch {
    throw new Error("Resposta inválida do servidor ao carregar o seed no banco de dados.");
  }

  if (!response.ok || !data.success || !data.data) {
    throw new Error(data.error || "Falha ao carregar o seed_rag.sql no banco de dados.");
  }

  return data.data;
}

export async function reindexarRag(): Promise<RagReindexResponse> {
  const response = await fetch(buildEndpoint("/api/rag/reindex"), {
    method: "POST",
    headers: buildHeaders(),
  });

  let data: ApiResponse<RagReindexResponse>;
  try {
    data = await response.json();
  } catch {
    throw new Error("Resposta inválida do servidor ao sincronizar o índice vetorial.");
  }

  if (!response.ok || !data.success || !data.data) {
    throw new Error(data.error || "Falha ao sincronizar embeddings do banco de dados.");
  }

  return data.data;
}

export async function carregarSeedRag(): Promise<RagSeedResponse> {
  const response = await fetch(buildEndpoint("/api/rag/seed"), {
    method: "POST",
    headers: buildHeaders(),
  });

  let data: ApiResponse<RagSeedResponse>;
  try {
    data = await response.json();
  } catch {
    throw new Error("Resposta inválida do servidor ao carregar o seed no banco de dados.");
  }

  if (!response.ok || !data.success || !data.data) {
    throw new Error(data.error || "Falha ao carregar o seed_rag.sql no banco de dados.");
  }

  return data.data;
}

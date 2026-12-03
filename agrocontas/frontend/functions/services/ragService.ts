import { Db } from "../db/types";
import {
  RagDocumento,
  RagFonteRecuperada,
  RagModo,
  RagQueryResponse,
  RagReindexResponse,
} from "../../src/types/rag";
import { ServiceError } from "../utils/serviceError";
import { geminiService } from "./geminiService";
import { buildRagUserPrompt } from "./promptTemplate";
import { construirBaseRag } from "./ragDocumentBuilder";
import { buscarRagSemantico, sincronizarEmbeddings } from "./ragSemanticSearch";
import { buscarRagSimples } from "./ragSimpleSearch";

function validarPergunta(pergunta: unknown): string {
  if (typeof pergunta !== "string" || pergunta.trim().length < 3) {
    throw new ServiceError("Informe uma pergunta com pelo menos 3 caracteres.", 400);
  }
  const limpa = pergunta.trim();
  if (limpa.length > 1000) {
    throw new ServiceError("A pergunta excede o limite máximo de 1000 caracteres.", 400);
  }
  return limpa;
}

function validarModo(modo: unknown): RagModo {
  if (modo === "simples" || modo === "embeddings") {
    return modo;
  }
  throw new ServiceError("Modo de busca inválido. Utilize 'simples' ou 'embeddings'.", 400);
}

function sanitizarTopK(topK: unknown): number {
  if (typeof topK !== "number" || !Number.isFinite(topK)) return 8;
  return Math.max(1, Math.min(15, Math.trunc(topK)));
}

export async function consultarRag(
  db: Db,
  input: {
    pergunta: unknown;
    modo: unknown;
    topK?: unknown;
    apiKey: string;
    model?: string;
  }
): Promise<RagQueryResponse> {
  const pergunta = validarPergunta(input.pergunta);
  const modo = validarModo(input.modo);
  const topK = sanitizarTopK(input.topK);

  const inicio = Date.now();
  const { documentos, resumo } = await construirBaseRag(db);

  const documentosMap = new Map<string, RagDocumento>();
  for (const doc of documentos) {
    documentosMap.set(doc.docKey, doc);
  }

  let fontes: RagFonteRecuperada[];
  let documentosReindexados: number | undefined;
  let documentosPendentes: number | undefined;
  let modeloEmbedding: string | undefined;

  if (modo === "simples") {
    fontes = buscarRagSimples(pergunta, documentos, topK);
  } else {
    const semantica = await buscarRagSemantico(db, pergunta, documentos, topK, input.apiKey);
    fontes = semantica.fontes;
    documentosReindexados = semantica.documentosReindexados;
    documentosPendentes = semantica.documentosPendentes;
    modeloEmbedding = semantica.modeloEmbedding;
  }

  const promptUsuario = buildRagUserPrompt(pergunta, modo, resumo, fontes, documentosMap);
  const geracao = await geminiService.gerarRespostaRag(promptUsuario, input.apiKey, input.model);

  return {
    pergunta,
    modo,
    resposta: geracao.resposta,
    fontes,
    resumoBanco: resumo,
    totalDocumentosBase: documentos.length,
    documentosReindexados,
    documentosPendentes,
    modeloGeracao: geracao.modelUsed,
    modeloEmbedding,
    tempoMs: Date.now() - inicio,
  };
}

export async function reindexarRag(db: Db, apiKey: string): Promise<RagReindexResponse> {
  const inicio = Date.now();
  const { documentos } = await construirBaseRag(db);
  const resultado = await sincronizarEmbeddings(db, documentos, apiKey);

  return {
    totalDocumentos: documentos.length,
    novosOuAtualizados: resultado.novosOuAtualizados,
    removidos: resultado.removidos,
    pendentes: resultado.pendentes,
    modeloEmbedding: resultado.modeloEmbedding,
    tempoMs: Date.now() - inicio,
  };
}

import { TaskType } from "@google/generative-ai";
import { Db, SqlStatement } from "../db/types";
import { RagDocumento, RagFonteRecuperada } from "../types/rag";
import { geminiService } from "./geminiService";
import { criarTrecho } from "./ragSimpleSearch";

interface EmbeddingRow {
  doc_key: string;
  conteudo_hash: string;
  vetor_json: string;
  modelo: string;
}

const tabelasGarantidas = new WeakSet<Db>();

async function ensureRagEmbeddingsTable(db: Db): Promise<void> {
  if (tabelasGarantidas.has(db)) return;
  await db.batch([
    {
      sql: `CREATE TABLE IF NOT EXISTS rag_embeddings (
        doc_key       TEXT PRIMARY KEY,
        entidade      TEXT NOT NULL CHECK (entidade IN ('CONTA', 'PESSOA', 'CATEGORIA')),
        ref_id        INTEGER NOT NULL,
        titulo        TEXT NOT NULL,
        conteudo      TEXT NOT NULL,
        conteudo_hash TEXT NOT NULL,
        vetor_json    TEXT NOT NULL,
        modelo        TEXT NOT NULL,
        atualizado_em TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
      )`,
    },
    {
      sql: `CREATE INDEX IF NOT EXISTS idx_rag_embeddings_entidade ON rag_embeddings (entidade, ref_id)`,
    },
  ]);
  tabelasGarantidas.add(db);
}

async function sha256Hex(texto: string): Promise<string> {
  const bytes = new TextEncoder().encode(texto);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function parseVetorSeguro(vetorJson: string): number[] | null {
  try {
    const parsed: unknown = JSON.parse(vetorJson);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    for (const item of parsed) {
      if (typeof item !== "number" || !Number.isFinite(item)) return null;
    }
    return parsed as number[];
  } catch {
    return null;
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function executarEmLotes(db: Db, statements: SqlStatement[], tamanhoLote = 25): Promise<void> {
  for (let i = 0; i < statements.length; i += tamanhoLote) {
    await db.batch(statements.slice(i, i + tamanhoLote));
  }
}

const MAX_DOCS_PER_SYNC = 40;

export async function sincronizarEmbeddings(
  db: Db,
  documentos: RagDocumento[],
  apiKey?: string,
  preferredModel?: string,
  forcarReindex = false
): Promise<{
  vetoresPorChave: Map<string, number[]>;
  novosOuAtualizados: number;
  removidos: number;
  pendentes: number;
  modeloEmbedding: string;
}> {
  await ensureRagEmbeddingsTable(db);

  const hashes = await Promise.all(
    documentos.map(async (doc) => ({
      doc,
      hash: await sha256Hex(`${doc.titulo}\n${doc.conteudo}`),
    }))
  );

  const existentes = await db.all<EmbeddingRow>(
    "SELECT doc_key, conteudo_hash, vetor_json, modelo FROM rag_embeddings"
  );
  const existentePorChave = new Map<string, EmbeddingRow>();
  for (const row of existentes) {
    existentePorChave.set(row.doc_key, row);
  }

  const chavesAtuais = new Set(documentos.map((d) => d.docKey));
  const chavesParaRemover = existentes
    .map((r) => r.doc_key)
    .filter((chave) => !chavesAtuais.has(chave));

  if (chavesParaRemover.length > 0) {
    await executarEmLotes(
      db,
      chavesParaRemover.map((chave) => ({
        sql: "DELETE FROM rag_embeddings WHERE doc_key = ?",
        params: [chave],
      }))
    );
  }

  const modelosEmCache = new Set<string>();
  const vetoresEmCache = new Map<string, number[]>();
  const paraVetorizar: Array<{ doc: RagDocumento; hash: string }> = [];

  for (const item of hashes) {
    const row = existentePorChave.get(item.doc.docKey);
    const vetorValido = row ? parseVetorSeguro(row.vetor_json) : null;
    const modeloCompativel = !preferredModel || row?.modelo === preferredModel;

    if (!forcarReindex && row && row.conteudo_hash === item.hash && vetorValido && modeloCompativel) {
      vetoresEmCache.set(item.doc.docKey, vetorValido);
      modelosEmCache.add(row.modelo);
    } else {
      paraVetorizar.push(item);
    }
  }

  let modeloEmbedding = preferredModel || Array.from(modelosEmCache)[0] || "gemini-embedding-001";
  let novosOuAtualizados = 0;
  const loteParaVetorizar = paraVetorizar.slice(0, MAX_DOCS_PER_SYNC);
  const pendentes = Math.max(0, paraVetorizar.length - loteParaVetorizar.length);

  if (loteParaVetorizar.length > 0) {
    const resultadoLote = await geminiService.gerarEmbeddingsDocumentos(
      loteParaVetorizar.map((item) => ({
        titulo: item.doc.titulo,
        conteudo: item.doc.conteudo,
      })),
      apiKey,
      preferredModel || (modelosEmCache.size === 1 ? Array.from(modelosEmCache)[0] : undefined)
    );

    modeloEmbedding = resultadoLote.modelUsed;

    // Se o modelo usado nos novos documentos divergir de vetores antigos em cache, re-vetoriza todos no mesmo modelo
    if (modelosEmCache.size > 0 && (!modelosEmCache.has(modeloEmbedding) || modelosEmCache.size > 1)) {
      return sincronizarEmbeddings(db, documentos, apiKey, modeloEmbedding, true);
    }

    const statements: SqlStatement[] = [];
    for (let i = 0; i < loteParaVetorizar.length; i++) {
      const { doc, hash } = loteParaVetorizar[i];
      const vetor = resultadoLote.vetores[i];
      vetoresEmCache.set(doc.docKey, vetor);
      statements.push({
        sql: `INSERT OR REPLACE INTO rag_embeddings
                (doc_key, entidade, ref_id, titulo, conteudo, conteudo_hash, vetor_json, modelo, atualizado_em)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
        params: [
          doc.docKey,
          doc.entidade,
          doc.refId,
          doc.titulo,
          doc.conteudo,
          hash,
          JSON.stringify(vetor),
          modeloEmbedding,
        ],
      });
    }

    await executarEmLotes(db, statements);
    novosOuAtualizados = loteParaVetorizar.length;
  }

  return {
    vetoresPorChave: vetoresEmCache,
    novosOuAtualizados,
    removidos: chavesParaRemover.length,
    pendentes,
    modeloEmbedding,
  };
}

export async function buscarRagSemantico(
  db: Db,
  pergunta: string,
  documentos: RagDocumento[],
  topK = 8,
  apiKey?: string
): Promise<{
  fontes: RagFonteRecuperada[];
  documentosReindexados: number;
  modeloEmbedding: string;
}> {
  if (documentos.length === 0) {
    const queryEmb = await geminiService.gerarEmbeddingTexto(pergunta, TaskType.RETRIEVAL_QUERY, apiKey);
    return {
      fontes: [],
      documentosReindexados: 0,
      modeloEmbedding: queryEmb.modelUsed,
    };
  }

  let sync = await sincronizarEmbeddings(db, documentos, apiKey);
  const queryEmb = await geminiService.gerarEmbeddingTexto(
    pergunta,
    TaskType.RETRIEVAL_QUERY,
    apiKey,
    sync.modeloEmbedding
  );

  const primeiroVetor = sync.vetoresPorChave.values().next().value as number[] | undefined;
  if (
    queryEmb.modelUsed !== sync.modeloEmbedding ||
    (primeiroVetor && primeiroVetor.length !== queryEmb.vetor.length)
  ) {
    sync = await sincronizarEmbeddings(db, documentos, apiKey, queryEmb.modelUsed, true);
  }

  const ranqueados = documentos
    .map((doc) => {
      const vetorDoc = sync.vetoresPorChave.get(doc.docKey) ?? [];
      const sim = cosineSimilarity(queryEmb.vetor, vetorDoc);
      return {
        doc,
        similaridade: Math.round(sim * 10000) / 10000,
      };
    })
    .sort((a, b) => b.similaridade - a.similaridade)
    .slice(0, topK);

  const fontes: RagFonteRecuperada[] = ranqueados.map((item) => ({
    docKey: item.doc.docKey,
    entidade: item.doc.entidade,
    refId: item.doc.refId,
    titulo: item.doc.titulo,
    subtitulo: item.doc.subtitulo,
    trecho: criarTrecho(item.doc.conteudo),
    estrategia: "embeddings",
    similaridade: item.similaridade,
  }));

  return {
    fontes,
    documentosReindexados: sync.novosOuAtualizados,
    modeloEmbedding: queryEmb.modelUsed,
  };
}

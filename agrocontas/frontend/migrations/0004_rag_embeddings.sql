CREATE TABLE IF NOT EXISTS rag_embeddings (
  doc_key       TEXT PRIMARY KEY,
  entidade      TEXT NOT NULL CHECK (entidade IN ('CONTA', 'PESSOA', 'CATEGORIA')),
  ref_id        INTEGER NOT NULL,
  titulo        TEXT NOT NULL,
  conteudo      TEXT NOT NULL,
  conteudo_hash TEXT NOT NULL,
  vetor_json    TEXT NOT NULL,
  modelo        TEXT NOT NULL,
  atualizado_em TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
);

CREATE INDEX IF NOT EXISTS idx_rag_embeddings_entidade ON rag_embeddings (entidade, ref_id);

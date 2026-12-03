export type RagModo = "simples" | "embeddings";

export type RagEntidade = "CONTA" | "PESSOA" | "CATEGORIA";

export interface RagDocumento {
  docKey: string;
  entidade: RagEntidade;
  refId: number;
  titulo: string;
  subtitulo: string;
  conteudo: string;
  metadados: {
    tipoOperacao?: string;
    status?: string;
    valorTotal?: number;
    dataVencimento?: string;
    categoria?: string;
    fornecedor?: string;
  };
}

export interface RagFonteRecuperada {
  docKey: string;
  entidade: RagEntidade;
  refId: number;
  titulo: string;
  subtitulo: string;
  trecho: string;
  estrategia: RagModo;
  similaridade?: number;
  pontuacaoLexica?: number;
  termosEncontrados?: string[];
}

export interface RagResumoBanco {
  totalContas: number;
  totalContasAbertas: number;
  totalContasQuitadas: number;
  totalContasCanceladas: number;
  valorTotalPagarAberto: number;
  valorTotalReceberAberto: number;
  valorTotalPagarGeral: number;
  valorTotalReceberGeral: number;
  totalParcelasPendentes: number;
  saldoParcelasPendentes: number;
  totalPessoasAtivas: number;
  totalCategoriasAtivas: number;
}

export interface RagQueryRequest {
  pergunta: string;
  modo: RagModo;
  topK?: number;
}

export interface RagQueryResponse {
  pergunta: string;
  modo: RagModo;
  resposta: string;
  fontes: RagFonteRecuperada[];
  resumoBanco: RagResumoBanco;
  totalDocumentosBase: number;
  documentosReindexados?: number;
  documentosPendentes?: number;
  modeloGeracao: string;
  modeloEmbedding?: string;
  tempoMs: number;
}

export interface RagReindexResponse {
  totalDocumentos: number;
  novosOuAtualizados: number;
  removidos: number;
  pendentes: number;
  modeloEmbedding: string;
  tempoMs: number;
}

export interface RagSeedResponse {
  pessoas: number;
  categorias: number;
  contas: number;
  parcelas: number;
  movimentos: number;
  totalRegistros: number;
  tempoMs: number;
}

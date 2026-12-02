import { RagDocumento, RagFonteRecuperada } from "../../src/types/rag";

const STOPWORDS = new Set([
  "de", "da", "do", "das", "dos", "a", "o", "as", "os", "em", "na", "no", "nas", "nos",
  "para", "por", "com", "sem", "que", "qual", "quais", "quanto", "quantos", "quantas",
  "como", "onde", "quem", "um", "uma", "uns", "umas", "e", "ou", "se", "me", "mostre",
  "liste", "diga", "quero", "saber", "sobre", "tem", "tenho", "ha", "foram", "foi",
  "sao", "esta", "estao", "banco", "dados", "sistema", "valor", "valores", "total", "totais",
  "existem", "existe", "quais", "algum", "alguma", "alguns", "algumas", "resumo", "geral",
]);

function normalizarTexto(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extrairTermos(pergunta: string): string[] {
  const normalizada = normalizarTexto(pergunta);
  if (!normalizada) return [];

  const tokens = normalizada.split(" ");
  const unicos = new Set<string>();

  for (const token of tokens) {
    if (!token) continue;
    const ehNumero = /^\d+$/.test(token);
    if (!ehNumero && token.length < 2) continue;
    if (STOPWORDS.has(token)) continue;
    unicos.add(token);
  }

  return Array.from(unicos);
}

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function contarOcorrenciasExatas(textoNormalizado: string, termo: string): number {
  const regex = new RegExp(`\\b${escaparRegex(termo)}\\b`, "g");
  const matches = textoNormalizado.match(regex);
  return matches ? matches.length : 0;
}

function calcularBonusEstrutural(perguntaNorm: string, doc: RagDocumento): number {
  let bonus = 0;

  if (/\bpagar\b/.test(perguntaNorm) && doc.metadados.tipoOperacao === "PAGAR") bonus += 2;
  if (/\breceber\b/.test(perguntaNorm) && doc.metadados.tipoOperacao === "RECEBER") bonus += 2;
  if (/\b(aberta|aberto|abertas|abertos|pendente|pendentes)\b/.test(perguntaNorm) && doc.metadados.status === "ABERTA") {
    bonus += 2;
  }
  if (/\b(quitada|quitado|quitadas|paga|pagas|liquidada)\b/.test(perguntaNorm) && doc.metadados.status === "QUITADA") {
    bonus += 2;
  }
  if (/\b(fornecedor|fornecedores|cliente|clientes|pessoa|pessoas)\b/.test(perguntaNorm) && doc.entidade === "PESSOA") {
    bonus += 1.5;
  }
  if (/\b(categoria|categorias|classificacao|classificacoes|despesa|despesas|receita|receitas)\b/.test(perguntaNorm) && doc.entidade === "CATEGORIA") {
    bonus += 1.5;
  }

  return bonus;
}

export function criarTrecho(conteudo: string, maxChars = 320): string {
  const limpo = conteudo.replace(/\s+/g, " ").trim();
  if (limpo.length <= maxChars) return limpo;
  return `${limpo.slice(0, maxChars - 3)}...`;
}

export function buscarRagSimples(
  pergunta: string,
  documentos: RagDocumento[],
  topK = 8
): RagFonteRecuperada[] {
  const perguntaNorm = normalizarTexto(pergunta);
  const termos = extrairTermos(pergunta);

  interface Pontuado {
    doc: RagDocumento;
    score: number;
    termosEncontrados: string[];
  }

  const pontuados: Pontuado[] = [];

  for (const doc of documentos) {
    const tituloNorm = normalizarTexto(`${doc.titulo} ${doc.subtitulo}`);
    const conteudoNorm = normalizarTexto(doc.conteudo);

    let score = 0;
    const termosEncontrados: string[] = [];

    for (const termo of termos) {
      const exatoTitulo = contarOcorrenciasExatas(tituloNorm, termo);
      const exatoConteudo = contarOcorrenciasExatas(conteudoNorm, termo);

      if (exatoTitulo > 0 || exatoConteudo > 0) {
        if (exatoTitulo > 0) score += 5;
        if (exatoConteudo > 0) {
          score += 3 + Math.min(exatoConteudo - 1, 3) * 0.5;
        }
        termosEncontrados.push(termo);
      } else if (tituloNorm.includes(termo) || conteudoNorm.includes(termo)) {
        score += 1.5;
        termosEncontrados.push(termo);
      }
    }

    if (termosEncontrados.length > 0 || termos.length === 0) {
      score += calcularBonusEstrutural(perguntaNorm, doc);
    }

    if (score > 0 && (termosEncontrados.length > 0 || termos.length === 0)) {
      pontuados.push({ doc, score, termosEncontrados });
    }
  }

  pontuados.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.doc.entidade !== b.doc.entidade) {
      if (a.doc.entidade === "CONTA") return -1;
      if (b.doc.entidade === "CONTA") return 1;
    }
    return b.doc.refId - a.doc.refId;
  });

  if (pontuados.length > 0) {
    return pontuados.slice(0, topK).map((item) => ({
      docKey: item.doc.docKey,
      entidade: item.doc.entidade,
      refId: item.doc.refId,
      titulo: item.doc.titulo,
      subtitulo: item.doc.subtitulo,
      trecho: criarTrecho(item.doc.conteudo),
      estrategia: "simples",
      pontuacaoLexica: Math.round(item.score * 100) / 100,
      termosEncontrados: item.termosEncontrados,
    }));
  }

  const fallbackContas = documentos
    .filter((d) => d.entidade === "CONTA")
    .slice(0, Math.min(topK, 5));

  return fallbackContas.map((doc) => ({
    docKey: doc.docKey,
    entidade: doc.entidade,
    refId: doc.refId,
    titulo: doc.titulo,
    subtitulo: doc.subtitulo,
    trecho: criarTrecho(doc.conteudo),
    estrategia: "simples",
    pontuacaoLexica: 0,
    termosEncontrados: [],
  }));
}

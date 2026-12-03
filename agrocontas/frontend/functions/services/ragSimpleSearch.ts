import { RagDocumento, RagFonteRecuperada } from "../../src/types/rag";

const STOPWORDS = new Set([
  "de", "da", "do", "das", "dos", "a", "o", "as", "os", "em", "na", "no", "nas", "nos",
  "para", "por", "pelo", "pela", "pelos", "pelas", "com", "sem", "que", "qual", "quais",
  "quanto", "quantos", "quantas", "como", "onde", "quem", "um", "uma", "uns", "umas",
  "e", "ou", "se", "me", "mostre", "liste", "diga", "quero", "saber", "sobre", "tem",
  "tenho", "ha", "foram", "foi", "sao", "esta", "estao", "banco", "dados", "sistema",
  "valor", "valores", "total", "totais", "existem", "existe", "algum", "alguma",
  "alguns", "algumas", "resumo", "geral", "nesse", "neste", "nessa", "nesta",
  "desse", "deste", "dessa", "desta", "periodo", "mes", "meses", "ano", "anos",
]);

const MESES_COMPLETOS: Record<string, { num: string; nome: string }> = {
  janeiro: { num: "01", nome: "janeiro" },
  fevereiro: { num: "02", nome: "fevereiro" },
  marco: { num: "03", nome: "marco" },
  abril: { num: "04", nome: "abril" },
  maio: { num: "05", nome: "maio" },
  junho: { num: "06", nome: "junho" },
  julho: { num: "07", nome: "julho" },
  agosto: { num: "08", nome: "agosto" },
  setembro: { num: "09", nome: "setembro" },
  outubro: { num: "10", nome: "outubro" },
  novembro: { num: "11", nome: "novembro" },
  dezembro: { num: "12", nome: "dezembro" },
};

const MESES_ABREV: Record<string, { num: string; nome: string }> = {
  jan: MESES_COMPLETOS.janeiro,
  fev: MESES_COMPLETOS.fevereiro,
  mar: MESES_COMPLETOS.marco,
  abr: MESES_COMPLETOS.abril,
  mai: MESES_COMPLETOS.maio,
  jun: MESES_COMPLETOS.junho,
  jul: MESES_COMPLETOS.julho,
  ago: MESES_COMPLETOS.agosto,
  set: MESES_COMPLETOS.setembro,
  out: MESES_COMPLETOS.outubro,
  nov: MESES_COMPLETOS.novembro,
  dez: MESES_COMPLETOS.dezembro,
};

const MESES_TODOS: Record<string, { num: string; nome: string }> = {
  ...MESES_COMPLETOS,
  ...MESES_ABREV,
};

const REGEX_MES_TODOS = Object.keys(MESES_TODOS).join("|");
const REGEX_MES_COMPLETOS = Object.keys(MESES_COMPLETOS).join("|");

export interface ReferenciaTemporal {
  ano?: string;
  mes?: string;
  dia?: string;
  label: string;
}

interface ExtracaoTemporal {
  referencias: ReferenciaTemporal[];
  tokensConsumidos: Set<string>;
}

interface DatasDocumento {
  emissao?: string;
  vencimentos: string[];
  quitacoes: string[];
  todas: string[];
}

function normalizarSemAcento(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function normalizarTexto(texto: string): string {
  return normalizarSemAcento(texto)
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function pad2(valor: string): string {
  return valor.padStart(2, "0");
}

function validarDia(dia: number): boolean {
  return Number.isInteger(dia) && dia >= 1 && dia <= 31;
}

function validarMes(mes: number): boolean {
  return Number.isInteger(mes) && mes >= 1 && mes <= 12;
}

export function extrairReferenciasTemporais(pergunta: string): ExtracaoTemporal {
  const base = normalizarSemAcento(pergunta);
  const refsPorChave = new Map<string, ReferenciaTemporal>();
  const tokensConsumidos = new Set<string>();
  const mesesJaComAno = new Set<string>();
  const anoMesComDiaExato = new Set<string>();

  const adicionarRef = (ref: ReferenciaTemporal, tokens: string[]) => {
    const chave = `${ref.ano ?? "*"}-${ref.mes ?? "*"}-${ref.dia ?? "*"}`;
    if (!refsPorChave.has(chave)) {
      refsPorChave.set(chave, ref);
    }
    for (const t of tokens) {
      if (t) tokensConsumidos.add(t);
    }
  };

  // 1. Data por extenso com dia: "15 de setembro de 2025", "5 marco 2026", "15 de set"
  const rxDiaMesExtenso = new RegExp(
    `\\b(\\d{1,2})\\s+(?:de\\s+)?(${REGEX_MES_TODOS})(?:\\s+(?:de\\s+|\\/|-)\\s*(20\\d{2}))?\\b`,
    "g"
  );
  for (const match of base.matchAll(rxDiaMesExtenso)) {
    const diaNum = Number(match[1]);
    const mesToken = match[2];
    const ano = match[3];
    const mesInfo = MESES_TODOS[mesToken];
    if (!mesInfo || !validarDia(diaNum)) continue;
    const dia = pad2(String(diaNum));
    if (ano) {
      mesesJaComAno.add(mesInfo.num);
      anoMesComDiaExato.add(`${ano}-${mesInfo.num}`);
      adicionarRef(
        { ano, mes: mesInfo.num, dia, label: `${ano}-${mesInfo.num}-${dia}` },
        [match[1], dia, mesToken, ano]
      );
    } else {
      adicionarRef(
        { mes: mesInfo.num, dia, label: `${dia}/${mesInfo.num} (${mesInfo.nome})` },
        [match[1], dia, mesToken]
      );
    }
  }

  // 2. Mês por extenso + ano: "setembro de 2025", "setembro/2025", "set 2025", "set/2025"
  const rxMesAnoExtenso = new RegExp(
    `\\b(${REGEX_MES_TODOS})\\s*(?:de\\s+|\\/|-)\\s*(20\\d{2})\\b|\\b(${REGEX_MES_TODOS})\\s+(20\\d{2})\\b`,
    "g"
  );
  for (const match of base.matchAll(rxMesAnoExtenso)) {
    const mesToken = match[1] || match[3];
    const ano = match[2] || match[4];
    const mesInfo = MESES_TODOS[mesToken];
    if (!mesInfo || !ano) continue;
    if (anoMesComDiaExato.has(`${ano}-${mesInfo.num}`)) continue;
    mesesJaComAno.add(mesInfo.num);
    adicionarRef(
      { ano, mes: mesInfo.num, label: `${ano}-${mesInfo.num} (${mesInfo.nome}/${ano})` },
      [mesToken, ano]
    );
  }

  // 3. Ano + mês por extenso: "2025/setembro", "2025-set"
  const rxAnoMesExtenso = new RegExp(
    `\\b(20\\d{2})\\s*(?:\\/|-)\\s*(${REGEX_MES_TODOS})\\b`,
    "g"
  );
  for (const match of base.matchAll(rxAnoMesExtenso)) {
    const ano = match[1];
    const mesToken = match[2];
    const mesInfo = MESES_TODOS[mesToken];
    if (!mesInfo) continue;
    mesesJaComAno.add(mesInfo.num);
    adicionarRef(
      { ano, mes: mesInfo.num, label: `${ano}-${mesInfo.num} (${mesInfo.nome}/${ano})` },
      [mesToken, ano]
    );
  }

  // 4. Data numérica ISO completa: "2025-09-15" ou "2025/09/15"
  for (const match of base.matchAll(/\b(20\d{2})[\/\-](\d{1,2})[\/\-](\d{1,2})\b/g)) {
    const ano = match[1];
    const mesNum = Number(match[2]);
    const diaNum = Number(match[3]);
    if (!validarMes(mesNum) || !validarDia(diaNum)) continue;
    const mes = pad2(String(mesNum));
    const dia = pad2(String(diaNum));
    mesesJaComAno.add(mes);
    adicionarRef(
      { ano, mes, dia, label: `${ano}-${mes}-${dia}` },
      [ano, match[2], mes, match[3], dia]
    );
  }

  // 5. Data numérica BR completa: "15/09/2025" ou "15-09-2025"
  for (const match of base.matchAll(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})\b/g)) {
    const diaNum = Number(match[1]);
    const mesNum = Number(match[2]);
    const ano = match[3];
    if (!validarMes(mesNum) || !validarDia(diaNum)) continue;
    const mes = pad2(String(mesNum));
    const dia = pad2(String(diaNum));
    mesesJaComAno.add(mes);
    adicionarRef(
      { ano, mes, dia, label: `${ano}-${mes}-${dia}` },
      [ano, match[2], mes, match[1], dia]
    );
  }

  // 6. Ano-mês numérico: "2025-09" ou "2025/09"
  for (const match of base.matchAll(/\b(20\d{2})[\/\-](\d{1,2})(?![\/\-]\d)\b/g)) {
    const ano = match[1];
    const mesNum = Number(match[2]);
    if (!validarMes(mesNum)) continue;
    const mes = pad2(String(mesNum));
    mesesJaComAno.add(mes);
    adicionarRef(
      { ano, mes, label: `${ano}-${mes}` },
      [ano, match[2], mes]
    );
  }

  // 7. Mês/ano numérico BR: "09/2025" ou "09-2025"
  for (const match of base.matchAll(/(?<!\d[\/\-])\b(\d{1,2})[\/\-](20\d{2})\b/g)) {
    const mesNum = Number(match[1]);
    const ano = match[2];
    if (!validarMes(mesNum)) continue;
    const mes = pad2(String(mesNum));
    mesesJaComAno.add(mes);
    adicionarRef(
      { ano, mes, label: `${ano}-${mes}` },
      [ano, match[1], mes]
    );
  }

  // 8. Mês completo por extenso sem ano explícito: "em setembro", "mês de outubro"
  const rxMesSozinho = new RegExp(`\\b(${REGEX_MES_COMPLETOS})\\b`, "g");
  for (const match of base.matchAll(rxMesSozinho)) {
    const mesToken = match[1];
    const mesInfo = MESES_COMPLETOS[mesToken];
    if (!mesInfo || mesesJaComAno.has(mesInfo.num)) continue;
    adicionarRef(
      { mes: mesInfo.num, label: `mes ${mesInfo.num} (${mesInfo.nome})` },
      [mesToken]
    );
  }

  return {
    referencias: Array.from(refsPorChave.values()),
    tokensConsumidos,
  };
}

function extrairDatasDocumento(doc: RagDocumento): DatasDocumento {
  const texto = doc.conteudo;
  const emissaoMatch = texto.match(/Emiss[aã]o:\s*(\d{4}-\d{2}-\d{2})/i);
  const emissao = emissaoMatch ? emissaoMatch[1] : undefined;

  const vencimentos = new Set<string>();
  if (doc.metadados.dataVencimento) {
    vencimentos.add(doc.metadados.dataVencimento);
  }
  for (const m of texto.matchAll(/Vencimento(?:\s+Principal)?[:\s]+(\d{4}-\d{2}-\d{2})/gi)) {
    vencimentos.add(m[1]);
  }

  const quitacoes = new Set<string>();
  for (const linha of texto.split(/\r?\n/)) {
    const idxQuit = linha.search(/Quita[cç][oõ]es:/i);
    if (idxQuit >= 0) {
      const trechoQuit = linha.slice(idxQuit);
      for (const m of trechoQuit.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)) {
        quitacoes.add(m[1]);
      }
    }
  }

  const todas = new Set<string>();
  for (const m of texto.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)) {
    todas.add(m[1]);
  }
  if (emissao) todas.add(emissao);
  for (const v of vencimentos) todas.add(v);
  for (const q of quitacoes) todas.add(q);

  return {
    emissao,
    vencimentos: Array.from(vencimentos),
    quitacoes: Array.from(quitacoes),
    todas: Array.from(todas),
  };
}

function dataCorresponde(isoDate: string, ref: ReferenciaTemporal): boolean {
  const partes = isoDate.split("-");
  if (partes.length !== 3) return false;
  const [ano, mes, dia] = partes;
  if (ref.ano && ano !== ref.ano) return false;
  if (ref.mes && mes !== ref.mes) return false;
  if (ref.dia && dia !== ref.dia) return false;
  return true;
}

function extrairTermos(pergunta: string, tokensIgnorar: Set<string>): string[] {
  const normalizada = normalizarTexto(pergunta);
  if (!normalizada) return [];

  const tokens = normalizada.split(" ");
  const unicos = new Set<string>();

  for (const token of tokens) {
    if (!token) continue;
    const ehNumero = /^\d+$/.test(token);
    if (!ehNumero && token.length < 2) continue;
    if (STOPWORDS.has(token)) continue;
    if (tokensIgnorar.has(token)) continue;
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

  if (/\b(pagar|pago|pagos|paga|pagas|pagamento|pagamentos)\b/.test(perguntaNorm) && doc.metadados.tipoOperacao === "PAGAR") {
    bonus += 2;
  }
  if (/\b(receber|recebido|recebidos|recebida|recebidas|recebimento)\b/.test(perguntaNorm) && doc.metadados.tipoOperacao === "RECEBER") {
    bonus += 2;
  }
  if (/\b(aberta|aberto|abertas|abertos|pendente|pendentes)\b/.test(perguntaNorm) && doc.metadados.status === "ABERTA") {
    bonus += 2;
  }
  if (/\b(quitada|quitado|quitadas|paga|pagas|pago|pagos|liquidada|liquidadas)\b/.test(perguntaNorm)) {
    if (doc.metadados.status === "QUITADA") {
      bonus += 2.5;
    } else if (/Quita[cç][oõ]es:/i.test(doc.conteudo)) {
      bonus += 1.5;
    }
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
  const { referencias: refsTemporais, tokensConsumidos } = extrairReferenciasTemporais(pergunta);
  const termos = extrairTermos(pergunta, tokensConsumidos);

  const focaEmissao = /\b(emitida|emitidas|emitido|emitidos|emissao)\b/.test(perguntaNorm);
  const focaVencimento = /\b(vencimento|vencimentos|vence|vencem|vencer|vencida|vencidas|venceram)\b/.test(perguntaNorm);
  const focaQuitacao =
    !focaEmissao &&
    /\b(quitacao|quitacoes|quitada|quitadas|quitado|liquidada|liquidadas|pagamento|pagamentos)\b/.test(perguntaNorm);
  const ordenaMaiorValor = /\b(maior|maiores|mais caro|mais caros|mais alto|mais altos|maximo)\b/.test(perguntaNorm);
  const ordenaMenorValor = /\b(menor|menores|mais barato|mais baratos|mais baixo|mais baixos|minimo)\b/.test(perguntaNorm);

  interface Pontuado {
    doc: RagDocumento;
    score: number;
    matchTemporal: boolean;
    termosEncontrados: string[];
  }

  const pontuados: Pontuado[] = [];

  for (const doc of documentos) {
    const tituloNorm = normalizarTexto(`${doc.titulo} ${doc.subtitulo}`);
    const conteudoNorm = normalizarTexto(doc.conteudo);

    let score = 0;
    let matchTemporal = false;
    const termosEncontrados: string[] = [];

    if (refsTemporais.length > 0) {
      const datasDoc = extrairDatasDocumento(doc);

      for (const ref of refsTemporais) {
        const bateEmissao = Boolean(datasDoc.emissao && dataCorresponde(datasDoc.emissao, ref));
        const bateVencimento = datasDoc.vencimentos.some((d) => dataCorresponde(d, ref));
        const bateQuitacao = datasDoc.quitacoes.some((d) => dataCorresponde(d, ref));
        const bateQualquer = datasDoc.todas.some((d) => dataCorresponde(d, ref));

        if (focaEmissao && bateEmissao) {
          score += 18;
          matchTemporal = true;
          termosEncontrados.push(`emissao:${ref.label}`);
        } else if (focaVencimento && bateVencimento) {
          score += 18;
          matchTemporal = true;
          termosEncontrados.push(`vencimento:${ref.label}`);
        } else if (focaQuitacao && bateQuitacao) {
          score += 18;
          matchTemporal = true;
          termosEncontrados.push(`quitacao:${ref.label}`);
        } else if (bateQualquer) {
          // Se a pergunta pediu explicitamente emissao/vencimento, outra data ainda pontua menos
          const pontos = focaEmissao || focaVencimento ? 4 : 14;
          score += pontos;
          if (!focaEmissao && !focaVencimento) {
            matchTemporal = true;
          }
          termosEncontrados.push(ref.label);
        }
      }
    }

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

    if (termosEncontrados.length > 0 || (termos.length === 0 && refsTemporais.length === 0)) {
      score += calcularBonusEstrutural(perguntaNorm, doc);
    }

    if (score > 0 && (termosEncontrados.length > 0 || (termos.length === 0 && refsTemporais.length === 0))) {
      pontuados.push({ doc, score, matchTemporal, termosEncontrados });
    }
  }

  // Quando a pergunta especifica data/mes e ha registros correspondentes, prioriza esses registros
  const comMatchTemporal = refsTemporais.length > 0 ? pontuados.filter((p) => p.matchTemporal) : [];
  const listaOrdenacao = comMatchTemporal.length > 0 ? comMatchTemporal : pontuados;

  listaOrdenacao.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (ordenaMaiorValor) {
      const va = a.doc.metadados.valorTotal ?? -1;
      const vb = b.doc.metadados.valorTotal ?? -1;
      if (vb !== va) return vb - va;
    } else if (ordenaMenorValor) {
      const va = a.doc.metadados.valorTotal ?? Number.MAX_SAFE_INTEGER;
      const vb = b.doc.metadados.valorTotal ?? Number.MAX_SAFE_INTEGER;
      if (va !== vb) return va - vb;
    }
    if (a.doc.entidade !== b.doc.entidade) {
      if (a.doc.entidade === "CONTA") return -1;
      if (b.doc.entidade === "CONTA") return 1;
    }
    return b.doc.refId - a.doc.refId;
  });

  if (listaOrdenacao.length > 0) {
    return listaOrdenacao.slice(0, topK).map((item) => ({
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

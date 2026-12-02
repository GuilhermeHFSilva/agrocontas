import { Db } from "../db/types";
import { RagDocumento, RagResumoBanco } from "../../src/types/rag";

interface ContaJoinRow {
  id_conta: number;
  numero_documento: string;
  data_emissao: string;
  data_vencimento: string;
  valor_total: number;
  descricao: string | null;
  tipo_operacao: "PAGAR" | "RECEBER";
  origem_documento: "MANUAL" | "EXTRACAO_PDF";
  status: "ABERTA" | "QUITADA" | "CANCELADA";
  id_fornecedor: number;
  fornecedor_razao: string;
  fornecedor_fantasia: string | null;
  fornecedor_doc: string;
  id_faturado: number;
  faturado_razao: string;
  faturado_doc: string;
  id_categoria: number;
  categoria_descricao: string;
  categoria_tipo: "DESPESA" | "RECEITA";
  grupo_operacional: string | null;
  centro_custo: string | null;
}

interface ParcelaRow {
  id_parcela: number;
  id_movimento_conta: number;
  numero_parcela: number;
  data_vencimento: string;
  valor_parcela: number;
  valor_saldo: number;
  status: "PENDENTE" | "PARCIAL" | "LIQUIDADA";
}

interface MovimentoFinanceiroRow {
  id_movimento: number;
  id_movimento_parcela: number;
  data_movimento: string;
  valor_pago: number;
  juros_multa: number;
  desconto: number;
  forma_pagamento: string;
  comprovante: string | null;
  status: "CONFIRMADO" | "ESTORNADO";
}

interface PessoaRow {
  id_pessoa: number;
  razao_social: string;
  nome_fantasia: string | null;
  cpf_cnpj: string;
  tipo_pessoa: "FISICA" | "JURIDICA";
  classificacao: "FORNECEDOR" | "CLIENTE" | "AMBOS";
  telefone: string | null;
  email: string | null;
  status: "ATIVO" | "INATIVO";
}

interface CategoriaRow {
  id_categoria: number;
  descricao: string;
  tipo: "DESPESA" | "RECEITA";
  grupo_operacional: string | null;
  centro_custo: string | null;
  status: "ATIVO" | "INATIVO";
}

function arredondar(valor: number): number {
  return Math.round(valor * 100) / 100;
}

function formatarMoeda(valor: number): string {
  return valor.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
  });
}

function agruparPorChave<T>(itens: T[], getChave: (item: T) => number): Map<number, T[]> {
  const mapa = new Map<number, T[]>();
  for (const item of itens) {
    const chave = getChave(item);
    const lista = mapa.get(chave);
    if (lista) {
      lista.push(item);
    } else {
      mapa.set(chave, [item]);
    }
  }
  return mapa;
}

function montarDocumentoConta(
  conta: ContaJoinRow,
  parcelas: ParcelaRow[],
  movimentosPorParcela: Map<number, MovimentoFinanceiroRow[]>
): RagDocumento {
  const fornecedorNome = conta.fornecedor_fantasia
    ? `${conta.fornecedor_razao} (${conta.fornecedor_fantasia})`
    : conta.fornecedor_razao;

  const linhasParcelas =
    parcelas.length > 0
      ? parcelas.map((p) => {
          const baixas = movimentosPorParcela.get(p.id_parcela) ?? [];
          const textoBaixas =
            baixas.length > 0
              ? ` | Quitações: ${baixas
                  .map(
                    (b) =>
                      `${b.data_movimento} ${formatarMoeda(Number(b.valor_pago))} via ${b.forma_pagamento} (${b.status}${Number(b.juros_multa) > 0 ? `, juros/multa ${formatarMoeda(Number(b.juros_multa))}` : ""}${Number(b.desconto) > 0 ? `, desconto ${formatarMoeda(Number(b.desconto))}` : ""})`
                  )
                  .join("; ")}`
              : "";
          return `  - Parcela ${p.numero_parcela}: vencimento ${p.data_vencimento}, valor ${formatarMoeda(Number(p.valor_parcela))}, saldo ${formatarMoeda(Number(p.valor_saldo))}, status ${p.status}${textoBaixas}`;
        })
      : ["  - Sem parcelas registradas."];

  const conteudo = [
    `Registro Financeiro (Movimento de Conta #${conta.id_conta})`,
    `Operação: ${conta.tipo_operacao === "PAGAR" ? "CONTA A PAGAR" : "CONTA A RECEBER"} (${conta.tipo_operacao}) | Status: ${conta.status}`,
    `Documento / NF: ${conta.numero_documento} | Origem: ${conta.origem_documento}`,
    `Emissão: ${conta.data_emissao} | Vencimento Principal: ${conta.data_vencimento} | Valor Total: ${formatarMoeda(Number(conta.valor_total))}`,
    `Fornecedor / Emitente: ${fornecedorNome} | CPF/CNPJ: ${conta.fornecedor_doc}`,
    `Faturado / Titular: ${conta.faturado_razao} | CPF/CNPJ: ${conta.faturado_doc}`,
    `Categoria Contábil: ${conta.categoria_descricao} (${conta.categoria_tipo}) | Grupo Operacional: ${conta.grupo_operacional || "Não informado"} | Centro de Custo: ${conta.centro_custo || "Não informado"}`,
    `Descrição / Produtos e Serviços: ${conta.descricao || "Sem descrição adicional."}`,
    `Parcelas (${parcelas.length}):`,
    ...linhasParcelas,
  ].join("\n");

  return {
    docKey: `CONTA:${conta.id_conta}`,
    entidade: "CONTA",
    refId: conta.id_conta,
    titulo: `Conta #${conta.id_conta} • NF ${conta.numero_documento} (${conta.tipo_operacao})`,
    subtitulo: `${conta.fornecedor_razao} • ${formatarMoeda(Number(conta.valor_total))} • ${conta.status}`,
    conteudo,
    metadados: {
      tipoOperacao: conta.tipo_operacao,
      status: conta.status,
      valorTotal: Number(conta.valor_total),
      dataVencimento: conta.data_vencimento,
      categoria: conta.categoria_descricao,
      fornecedor: conta.fornecedor_razao,
    },
  };
}

export async function construirBaseRag(
  db: Db
): Promise<{ documentos: RagDocumento[]; resumo: RagResumoBanco }> {
  const [contas, parcelas, movimentos, pessoas, categorias] = await Promise.all([
    db.all<ContaJoinRow>(
      `SELECT
         mc.id_conta,
         mc.numero_documento,
         mc.data_emissao,
         mc.data_vencimento,
         mc.valor_total,
         mc.descricao,
         mc.tipo_operacao,
         mc.origem_documento,
         mc.status,
         mc.id_fornecedor,
         forn.razao_social AS fornecedor_razao,
         forn.nome_fantasia AS fornecedor_fantasia,
         forn.cpf_cnpj AS fornecedor_doc,
         mc.id_faturado,
         fat.razao_social AS faturado_razao,
         fat.cpf_cnpj AS faturado_doc,
         mc.id_despesa_receita AS id_categoria,
         cat.descricao AS categoria_descricao,
         cat.tipo AS categoria_tipo,
         cat.grupo_operacional,
         cat.centro_custo
       FROM movimento_contas mc
       INNER JOIN fornecedor_cliente forn ON forn.id_pessoa = mc.id_fornecedor
       INNER JOIN fornecedor_cliente fat ON fat.id_pessoa = mc.id_faturado
       INNER JOIN despesas_receitas cat ON cat.id_categoria = mc.id_despesa_receita
       ORDER BY mc.id_conta DESC`
    ),
    db.all<ParcelaRow>(
      `SELECT id_parcela, id_movimento_conta, numero_parcela, data_vencimento, valor_parcela, valor_saldo, status
       FROM movimento_parcelas
       ORDER BY id_movimento_conta ASC, numero_parcela ASC`
    ),
    db.all<MovimentoFinanceiroRow>(
      `SELECT id_movimento, id_movimento_parcela, data_movimento, valor_pago, juros_multa, desconto, forma_pagamento, comprovante, status
       FROM movimento_financeiro
       ORDER BY id_movimento_parcela ASC, data_movimento ASC`
    ),
    db.all<PessoaRow>(
      `SELECT id_pessoa, razao_social, nome_fantasia, cpf_cnpj, tipo_pessoa, classificacao, telefone, email, status
       FROM fornecedor_cliente
       ORDER BY razao_social ASC`
    ),
    db.all<CategoriaRow>(
      `SELECT id_categoria, descricao, tipo, grupo_operacional, centro_custo, status
       FROM despesas_receitas
       ORDER BY tipo ASC, descricao ASC`
    ),
  ]);

  const parcelasPorConta = agruparPorChave(parcelas, (p) => p.id_movimento_conta);
  const movimentosPorParcela = agruparPorChave(movimentos, (m) => m.id_movimento_parcela);

  const statsFornecedor = new Map<number, { qtd: number; valor: number }>();
  const statsFaturado = new Map<number, { qtd: number; valor: number }>();
  const statsCategoria = new Map<number, { qtd: number; valor: number }>();

  const contasAtivasIds = new Set<number>();
  let totalContasAbertas = 0;
  let totalContasQuitadas = 0;
  let totalContasCanceladas = 0;
  let valorTotalPagarAberto = 0;
  let valorTotalReceberAberto = 0;
  let valorTotalPagarGeral = 0;
  let valorTotalReceberGeral = 0;

  for (const conta of contas) {
    const valor = Number(conta.valor_total) || 0;
    if (conta.status === "ABERTA") totalContasAbertas++;
    else if (conta.status === "QUITADA") totalContasQuitadas++;
    else totalContasCanceladas++;

    if (conta.status !== "CANCELADA") {
      contasAtivasIds.add(conta.id_conta);
      if (conta.tipo_operacao === "PAGAR") {
        valorTotalPagarGeral += valor;
        if (conta.status === "ABERTA") valorTotalPagarAberto += valor;
      } else {
        valorTotalReceberGeral += valor;
        if (conta.status === "ABERTA") valorTotalReceberAberto += valor;
      }

      const fornAtual = statsFornecedor.get(conta.id_fornecedor) ?? { qtd: 0, valor: 0 };
      fornAtual.qtd += 1;
      fornAtual.valor += valor;
      statsFornecedor.set(conta.id_fornecedor, fornAtual);

      const fatAtual = statsFaturado.get(conta.id_faturado) ?? { qtd: 0, valor: 0 };
      fatAtual.qtd += 1;
      fatAtual.valor += valor;
      statsFaturado.set(conta.id_faturado, fatAtual);

      const catAtual = statsCategoria.get(conta.id_categoria) ?? { qtd: 0, valor: 0 };
      catAtual.qtd += 1;
      catAtual.valor += valor;
      statsCategoria.set(conta.id_categoria, catAtual);
    }
  }

  let totalParcelasPendentes = 0;
  let saldoParcelasPendentes = 0;
  for (const parcela of parcelas) {
    if (contasAtivasIds.has(parcela.id_movimento_conta) && parcela.status !== "LIQUIDADA") {
      totalParcelasPendentes++;
      saldoParcelasPendentes += Number(parcela.valor_saldo) || 0;
    }
  }

  const documentos: RagDocumento[] = [];

  for (const conta of contas) {
    const listaParcelas = parcelasPorConta.get(conta.id_conta) ?? [];
    documentos.push(montarDocumentoConta(conta, listaParcelas, movimentosPorParcela));
  }

  for (const pessoa of pessoas) {
    const comoForn = statsFornecedor.get(pessoa.id_pessoa) ?? { qtd: 0, valor: 0 };
    const comoFat = statsFaturado.get(pessoa.id_pessoa) ?? { qtd: 0, valor: 0 };
    const conteudo = [
      `Cadastro de Fornecedor / Cliente (#${pessoa.id_pessoa})`,
      `Razão Social / Nome: ${pessoa.razao_social}`,
      `Nome Fantasia: ${pessoa.nome_fantasia || "Não informado"}`,
      `CPF/CNPJ: ${pessoa.cpf_cnpj} | Tipo: ${pessoa.tipo_pessoa} | Classificação: ${pessoa.classificacao} | Status: ${pessoa.status}`,
      `Contato: Telefone ${pessoa.telefone || "Não informado"} | Email ${pessoa.email || "Não informado"}`,
      `Movimentação não cancelada: ${comoForn.qtd} conta(s) como Fornecedor/Emitente somando ${formatarMoeda(comoForn.valor)}; ${comoFat.qtd} conta(s) como Faturado/Titular somando ${formatarMoeda(comoFat.valor)}.`,
    ].join("\n");

    documentos.push({
      docKey: `PESSOA:${pessoa.id_pessoa}`,
      entidade: "PESSOA",
      refId: pessoa.id_pessoa,
      titulo: `${pessoa.razao_social} (${pessoa.classificacao})`,
      subtitulo: `${pessoa.cpf_cnpj} • ${pessoa.tipo_pessoa} • ${pessoa.status}`,
      conteudo,
      metadados: {
        status: pessoa.status,
        fornecedor: pessoa.razao_social,
      },
    });
  }

  for (const cat of categorias) {
    const stat = statsCategoria.get(cat.id_categoria) ?? { qtd: 0, valor: 0 };
    const conteudo = [
      `Categoria do Plano de Contas (#${cat.id_categoria})`,
      `Descrição: ${cat.descricao} | Tipo: ${cat.tipo} | Status: ${cat.status}`,
      `Grupo Operacional: ${cat.grupo_operacional || "Não informado"} | Centro de Custo: ${cat.centro_custo || "Não informado"}`,
      `Totais acumulados em contas não canceladas: ${stat.qtd} lançamento(s) totalizando ${formatarMoeda(stat.valor)}.`,
    ].join("\n");

    documentos.push({
      docKey: `CATEGORIA:${cat.id_categoria}`,
      entidade: "CATEGORIA",
      refId: cat.id_categoria,
      titulo: `${cat.descricao} (${cat.tipo})`,
      subtitulo: `${cat.grupo_operacional || "Sem grupo"} • ${cat.centro_custo || "Sem centro de custo"}`,
      conteudo,
      metadados: {
        status: cat.status,
        categoria: cat.descricao,
        valorTotal: arredondar(stat.valor),
      },
    });
  }

  const resumo: RagResumoBanco = {
    totalContas: contas.length,
    totalContasAbertas,
    totalContasQuitadas,
    totalContasCanceladas,
    valorTotalPagarAberto: arredondar(valorTotalPagarAberto),
    valorTotalReceberAberto: arredondar(valorTotalReceberAberto),
    valorTotalPagarGeral: arredondar(valorTotalPagarGeral),
    valorTotalReceberGeral: arredondar(valorTotalReceberGeral),
    totalParcelasPendentes,
    saldoParcelasPendentes: arredondar(saldoParcelasPendentes),
    totalPessoasAtivas: pessoas.filter((p) => p.status === "ATIVO").length,
    totalCategoriasAtivas: categorias.filter((c) => c.status === "ATIVO").length,
  };

  return { documentos, resumo };
}

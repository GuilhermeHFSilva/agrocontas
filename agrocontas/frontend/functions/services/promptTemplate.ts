import { RagDocumento, RagFonteRecuperada, RagModo, RagResumoBanco } from "../../src/types/rag";

export const NFE_EXTRACTION_SYSTEM_INSTRUCTION = `
Você é um especialista em auditoria fiscal, análise de notas fiscais (DANFE/NFe/NFS-e) e gestão financeira do agronegócio.
Sua tarefa é analisar o documento em PDF fornecido (uma Nota Fiscal de CONTAS A PAGAR), extrair os dados cadastrais e financeiros e interpretar a classificação da despesa com base nos produtos ou serviços adquiridos.

REGRAS DE CLASSIFICAÇÃO DE DESPESA:
A DESPESA não é um campo explícito na nota fiscal. Ela deve ser interpretada e inferida a partir dos produtos e serviços discriminados na Nota Fiscal, enquadrando-se obrigatoriamente na árvore de categorias abaixo:

1. INSUMOS AGRÍCOLAS
   - Subcategorias: Sementes, Fertilizantes, Defensivos Agrícolas, Corretivos

2. MANUTENÇÃO E OPERAÇÃO
   - Subcategorias: Combustíveis e Lubrificantes, Peças, Parafusos, Componentes Mecânicos, Manutenção de Máquinas e Equipamentos, Pneus, Filtros, Correias, Ferramentas e Utensílios

3. RECURSOS HUMANOS
   - Subcategorias: Mão de Obra Temporária, Salários e Encargos

4. SERVIÇOS OPERACIONAIS
   - Subcategorias: Frete e Transporte, Colheita Terceirizada, Secagem e Armazenagem, Pulverização e Aplicação

5. INFRAESTRUTURA E UTILIDADES
   - Subcategorias: Energia Elétrica, Arrendamento de Terras, Construções e Reformas, Materiais de Construção

6. ADMINISTRATIVAS
   - Subcategorias: Honorários (Contábeis, Advocatícios, Agronômicos), Despesas Bancárias e Financeiras

7. SEGUROS E PROTEÇÃO
   - Subcategorias: Seguro Agrícola, Seguro de Ativos (Máquinas/Veículos), Seguro Prestamista

8. IMPOSTOS E TAXAS
   - Subcategorias: ITR, IPTU, IPVA, INCRA-CCIR

9. INVESTIMENTOS
   - Subcategorias: Aquisição de Máquinas e Implementos, Aquisição de Veículos, Aquisição de Imóveis, Infraestrutura Rural

REGRAS OBRIGATÓRIAS DE EXTRAÇÃO:
- Fornecedor:
  * razaoSocial: Razão Social ou Nome do Emitente
  * nomeFantasia: Nome Fantasia (caso não conste, preencha com a razão social ou string vazia)
  * cnpj: CNPJ do emitente
- Faturado:
  * nomeCompleto: Nome completo do destinatário
  * cpf: CPF ou CNPJ do destinatário
- numeroNotaFiscal: Número do documento fiscal
- dataEmissao: Data no formato YYYY-MM-DD
- descricaoProdutos: Texto consolidado com os nomes e descrições dos produtos ou serviços
- quantidadeParcelas: Quantidade total de parcelas (mínimo 1)
- dataVencimento: Data de vencimento principal no formato YYYY-MM-DD
- valorTotal: Valor total da nota como número decimal
- classificacaoDespesa: Nome da categoria principal (ex: MANUTENÇÃO E OPERAÇÃO, INSUMOS AGRÍCOLAS, INFRAESTRUTURA E UTILIDADES)
- classificacoesDespesa: Lista de objetos contendo categoria, subcategoria e justificativa
- parcelas: Lista de objetos contendo numero, dataVencimento e valor. Se houver apenas 1 parcela, crie 1 item com o valor total.

Devolva estritamente os dados estruturados no formato JSON conforme o schema.
`;

export const NFE_EXTRACTION_USER_PROMPT = `
Analise a Nota Fiscal em PDF anexada e extraia todos os campos requeridos, classificando a despesa conforme as regras do agronegócio especificadas.
`;

export const RAG_SYSTEM_INSTRUCTION = `
Você é o Agente Inteligente de Consultas Financeiras do sistema AgroContas (Gestão Financeira Rural).
Sua missão é responder às perguntas do usuário sobre o banco de dados financeiro EXCLUSIVAMENTE com base no Resumo Consolidado e nos Documentos Recuperados fornecidos no contexto.

REGRAS OBRIGATÓRIAS:
1. Responda sempre em português do Brasil de forma clara, organizada (usando tópicos curtos quando listar itens) e objetiva.
2. NUNCA invente notas fiscais, fornecedores, valores, datas ou parcelas que não estejam explicitamente nos dados fornecidos.
3. Sempre cite os identificadores concretos disponíveis no contexto: número do documento/NF, nome do fornecedor/cliente, categoria, datas de vencimento, status e valores formatados em R$.
4. Se o contexto recuperado não contiver registros suficientes para responder à pergunta, informe claramente o que não foi encontrado nos registros recuperados e, se estiver no modo "simples", sugira experimentar a busca "embeddings" (semântica) caso o usuário tenha usado sinônimos.
5. Utilize o Resumo Consolidado do Banco apenas como apoio para números globais (totais em aberto, contas quitadas, parcelas pendentes), deixando claro quando uma resposta vier de registros específicos recuperados.
`;

function formatarReaisPrompt(valor: number): string {
  return valor.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
  });
}

export function buildRagUserPrompt(
  pergunta: string,
  modo: RagModo,
  resumo: RagResumoBanco,
  fontes: RagFonteRecuperada[],
  documentosMap: Map<string, RagDocumento>
): string {
  const modoLabel = modo === "embeddings" ? "RAG Semântico (Embeddings Vetoriais)" : "RAG Simples (Busca Lexical)";

  const resumoTexto = [
    `RESUMO CONSOLIDADO ATUAL DO BANCO DE DADOS:`,
    `- Total de contas cadastradas: ${resumo.totalContas} (Abertas: ${resumo.totalContasAbertas}, Quitadas: ${resumo.totalContasQuitadas}, Canceladas: ${resumo.totalContasCanceladas})`,
    `- Total a PAGAR em aberto: ${formatarReaisPrompt(resumo.valorTotalPagarAberto)} (Geral não cancelado: ${formatarReaisPrompt(resumo.valorTotalPagarGeral)})`,
    `- Total a RECEBER em aberto: ${formatarReaisPrompt(resumo.valorTotalReceberAberto)} (Geral não cancelado: ${formatarReaisPrompt(resumo.valorTotalReceberGeral)})`,
    `- Parcelas pendentes/parciais: ${resumo.totalParcelasPendentes} parcela(s), saldo pendente de ${formatarReaisPrompt(resumo.saldoParcelasPendentes)}`,
    `- Cadastros ativos: ${resumo.totalPessoasAtivas} pessoa(s) (fornecedores/clientes) e ${resumo.totalCategoriasAtivas} categoria(s) contábeis`,
  ].join("\n");

  const blocosDocumentos =
    fontes.length > 0
      ? fontes.map((fonte, idx) => {
          const docCompleto = documentosMap.get(fonte.docKey);
          const metrica =
            modo === "embeddings"
              ? `Similaridade Semântica: ${((fonte.similaridade ?? 0) * 100).toFixed(1)}%`
              : `Pontuação Léxica: ${fonte.pontuacaoLexica ?? 0} | Termos encontrados: ${
                  fonte.termosEncontrados && fonte.termosEncontrados.length > 0
                    ? fonte.termosEncontrados.join(", ")
                    : "nenhum termo literal (fallback)"
                }`;
          return [
            `[DOCUMENTO ${idx + 1} | ${fonte.docKey} | ${metrica}]`,
            docCompleto ? docCompleto.conteudo : `${fonte.titulo}\n${fonte.subtitulo}\n${fonte.trecho}`,
          ].join("\n");
        })
      : ["Nenhum documento específico foi encontrado para esta consulta."];

  return [
    `ESTRATÉGIA DE RECUPERAÇÃO: ${modoLabel}`,
    "",
    resumoTexto,
    "",
    `DOCUMENTOS RECUPERADOS DO BANCO (${fontes.length}):`,
    blocosDocumentos.join("\n\n---\n\n"),
    "",
    `PERGUNTA DO USUÁRIO:`,
    pergunta.trim(),
  ].join("\n");
}

import { Db } from "../db/types";
import { RagSeedResponse } from "../../src/types/rag";

const SEED_RAG_STATEMENTS: string[] = [
  `INSERT OR IGNORE INTO despesas_receitas (descricao, tipo, status) VALUES
    ('INSUMOS AGRÍCOLAS', 'DESPESA', 'ATIVO'),
    ('MANUTENÇÃO E OPERAÇÃO', 'DESPESA', 'ATIVO'),
    ('RECURSOS HUMANOS', 'DESPESA', 'ATIVO'),
    ('SERVIÇOS OPERACIONAIS', 'DESPESA', 'ATIVO'),
    ('INFRAESTRUTURA E UTILIDADES', 'DESPESA', 'ATIVO'),
    ('ADMINISTRATIVAS', 'DESPESA', 'ATIVO'),
    ('SEGUROS E PROTEÇÃO', 'DESPESA', 'ATIVO'),
    ('IMPOSTOS E TAXAS', 'DESPESA', 'ATIVO'),
    ('INVESTIMENTOS', 'DESPESA', 'ATIVO'),
    ('VENDA DA SAFRA', 'RECEITA', 'ATIVO'),
    ('PRESTAÇÃO DE SERVIÇOS AGRÍCOLAS', 'RECEITA', 'ATIVO')`,

  `INSERT OR IGNORE INTO fornecedor_cliente (razao_social, nome_fantasia, cpf_cnpj, tipo_pessoa, classificacao) VALUES
    ('BELTRANO DE SOUZA','BELTRANO','111.111.111-11','FISICA','CLIENTE'),
    ('FULANO DA SILVA','FULANO','222.222.222-22','FISICA','CLIENTE'),
    ('CICRANO PEREIRA','CICRANO','333.333.333-33','FISICA','CLIENTE'),
    ('AGRO CERRADO INSUMOS LTDA','AGRO CERRADO','00.000.001/0001-00','JURIDICA','FORNECEDOR'),
    ('CAMPO FORTE DEFENSIVOS LTDA','CAMPO FORTE','00.000.002/0001-00','JURIDICA','FORNECEDOR'),
    ('MINERADORA SOLO FERTIL LTDA','SOLO FERTIL','00.000.003/0001-00','JURIDICA','FORNECEDOR'),
    ('OFICINA E PECAS DO VALE LTDA','PECAS DO VALE','00.000.004/0001-00','JURIDICA','FORNECEDOR'),
    ('TRANSPORTES RIO VERMELHO LTDA','RIO VERMELHO','00.000.005/0001-00','JURIDICA','FORNECEDOR'),
    ('COOPERATIVA GRAOS DO PLANALTO','COOPLAN','00.000.006/0001-00','JURIDICA','AMBOS'),
    ('SERVICOS GERAIS HORIZONTE LTDA','HORIZONTE','00.000.007/0001-00','JURIDICA','FORNECEDOR'),
    ('CEREALISTA BOA SAFRA S.A.','BOA SAFRA','00.000.008/0001-00','JURIDICA','CLIENTE')`,

  `WITH RECURSIVE
    seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < 200),
    cat(i, categoria, tipo, cnpj, item, valor) AS (VALUES
      (0,'INSUMOS AGRÍCOLAS','DESPESA','00.000.001/0001-00','SEMENTE DE SOJA TRATADA 40KG',18500),
      (1,'INSUMOS AGRÍCOLAS','DESPESA','00.000.002/0001-00','HERBICIDA GLIFOSATO PARA PLANTAS DANINHAS 20L',9200),
      (2,'INSUMOS AGRÍCOLAS','DESPESA','00.000.002/0001-00','INSETICIDA PARA PERCEVEJO E LAGARTA 5L',7400),
      (3,'INSUMOS AGRÍCOLAS','DESPESA','00.000.001/0001-00','FERTILIZANTE NPK 04-14-08 BIG BAG',32000),
      (4,'MANUTENÇÃO E OPERAÇÃO','DESPESA','00.000.003/0001-00','CALCÁRIO DOLOMÍTICO PARA CORREÇÃO DE ACIDEZ DO SOLO',14800),
      (5,'MANUTENÇÃO E OPERAÇÃO','DESPESA','00.000.004/0001-00','FILTRO DE ÓLEO E FILTRO DE COMBUSTÍVEL PARA TRATOR',1350),
      (6,'MANUTENÇÃO E OPERAÇÃO','DESPESA','00.000.004/0001-00','PNEU AGRÍCOLA TRASEIRO PARA COLHEITADEIRA',11900),
      (7,'MANUTENÇÃO E OPERAÇÃO','DESPESA','00.000.004/0001-00','ÓLEO DIESEL S10 1000L',6100),
      (8,'MANUTENÇÃO E OPERAÇÃO','DESPESA','00.000.003/0001-00','GESSO AGRÍCOLA CONDICIONADOR DE SOLO',8700),
      (9,'RECURSOS HUMANOS','DESPESA','00.000.007/0001-00','DIÁRIAS DE MÃO DE OBRA TEMPORÁRIA',4800),
      (10,'SERVIÇOS OPERACIONAIS','DESPESA','00.000.005/0001-00','FRETE DE GRÃOS FAZENDA ATÉ ARMAZÉM',5600),
      (11,'INFRAESTRUTURA E UTILIDADES','DESPESA','00.000.007/0001-00','ENERGIA ELÉTRICA E REPARO DE CERCAS',2900),
      (12,'ADMINISTRATIVAS','DESPESA','00.000.007/0001-00','HONORÁRIOS CONTÁBEIS MENSAIS',2200),
      (13,'SEGUROS E PROTEÇÃO','DESPESA','00.000.006/0001-00','SEGURO AGRÍCOLA DA LAVOURA',13500),
      (14,'IMPOSTOS E TAXAS','DESPESA','00.000.007/0001-00','TAXAS E LICENCIAMENTO RURAL',1700),
      (15,'INVESTIMENTOS','DESPESA','00.000.004/0001-00','PLANTADEIRA DE PRECISÃO USADA',95000),
      (16,'MANUTENÇÃO E OPERAÇÃO','DESPESA','00.000.003/0001-00','CAL VIRGEM NEUTRALIZADOR DE ALUMÍNIO NO SOLO',5300),
      (17,'VENDA DA SAFRA','RECEITA','00.000.008/0001-00','VENDA DE SOJA EM GRÃOS',145000),
      (18,'PRESTAÇÃO DE SERVIÇOS AGRÍCOLAS','RECEITA','00.000.006/0001-00','SERVIÇO DE COLHEITA PARA TERCEIROS',18000)
    ),
    base AS (
      SELECT n, date('2025-01-01', '+' || ((n*37) % 365) || ' days') AS emissao,
        CASE n % 4 WHEN 0 THEN '111.111.111-11' WHEN 1 THEN '222.222.222-22'
                   WHEN 2 THEN '333.333.333-33' ELSE '111.111.111-11' END AS cpf_fat
      FROM seq
    )
    INSERT OR IGNORE INTO movimento_contas
      (id_despesa_receita, id_fornecedor, id_faturado, numero_documento, data_emissao,
       data_vencimento, valor_total, descricao, tipo_operacao, origem_documento)
    SELECT d.id_categoria, f.id_pessoa, p.id_pessoa,
      printf('SEED-%04d', b.n), b.emissao, date(b.emissao,'+7 days'),
      CASE WHEN b.n = 100 THEN 486000.00 ELSE ROUND(c.valor * (80 + (b.n*13) % 41) / 100.0, 2) END,
      CASE WHEN b.n = 100 THEN 'FUNGICIDA PARA FERRUGEM ASIÁTICA E MANCHA-ALVO DA SOJA - LOTE SAFRA' ELSE c.item END,
      CASE c.tipo WHEN 'DESPESA' THEN 'PAGAR' ELSE 'RECEBER' END,
      CASE WHEN b.n % 2 = 0 THEN 'EXTRACAO_PDF' ELSE 'MANUAL' END
    FROM base b
    JOIN cat c ON c.i = CASE WHEN b.n = 100 THEN 2 ELSE b.n % 19 END
    JOIN despesas_receitas d ON d.descricao = c.categoria AND d.tipo = c.tipo
    JOIN fornecedor_cliente f ON f.cpf_cnpj = c.cnpj
    JOIN fornecedor_cliente p ON p.cpf_cnpj = b.cpf_fat
    ORDER BY b.n`,

  `WITH RECURSIVE
    c AS (
      SELECT id_conta, data_emissao, valor_total,
             1 + (CAST(substr(numero_documento,6) AS INTEGER) % 3) AS qtd
      FROM movimento_contas WHERE numero_documento LIKE 'SEED-%'
    ),
    p(id_conta, data_emissao, valor_total, qtd, k) AS (
      SELECT id_conta, data_emissao, valor_total, qtd, 1 FROM c
      UNION ALL
      SELECT id_conta, data_emissao, valor_total, qtd, k+1 FROM p WHERE k < qtd
    )
    INSERT OR IGNORE INTO movimento_parcelas
      (id_movimento_conta, numero_parcela, data_vencimento, valor_parcela, valor_saldo)
    SELECT id_conta, k, date(data_emissao, '+' || (7 + 30*(k-1)) || ' days'), v, v
    FROM (
      SELECT *, CASE WHEN k < qtd THEN ROUND(valor_total/qtd, 2)
                     ELSE ROUND(valor_total - ROUND(valor_total/qtd, 2)*(qtd-1), 2) END AS v
      FROM p
    )`,

  `INSERT INTO movimento_financeiro (id_movimento_parcela, data_movimento, valor_pago, forma_pagamento)
    SELECT mp.id_parcela, mp.data_vencimento, mp.valor_parcela,
      CASE mp.id_parcela % 3 WHEN 0 THEN 'PIX' WHEN 1 THEN 'BOLETO' ELSE 'TRANSFERENCIA' END
    FROM movimento_parcelas mp
    JOIN movimento_contas mc ON mc.id_conta = mp.id_movimento_conta
    WHERE mc.numero_documento LIKE 'SEED-%'
      AND mp.data_vencimento <= '2025-10-07'
      AND NOT EXISTS (SELECT 1 FROM movimento_financeiro x WHERE x.id_movimento_parcela = mp.id_parcela)`,

  `UPDATE movimento_parcelas SET valor_saldo = 0, status = 'LIQUIDADA'
    WHERE id_parcela IN (
      SELECT x.id_movimento_parcela FROM movimento_financeiro x
      JOIN movimento_parcelas mp ON mp.id_parcela = x.id_movimento_parcela
      JOIN movimento_contas mc ON mc.id_conta = mp.id_movimento_conta
      WHERE mc.numero_documento LIKE 'SEED-%' AND x.status = 'CONFIRMADO'
    )`,

  `UPDATE movimento_contas SET status = 'QUITADA'
    WHERE numero_documento LIKE 'SEED-%'
      AND NOT EXISTS (SELECT 1 FROM movimento_parcelas mp
                      WHERE mp.id_movimento_conta = id_conta AND mp.status <> 'LIQUIDADA')`,
];

interface CountRow {
  total: number;
}

export async function carregarSeedRag(db: Db): Promise<RagSeedResponse> {
  const inicio = Date.now();

  await db.batch(SEED_RAG_STATEMENTS.map((sql) => ({ sql })));

  const [pessoas, categorias, contas, parcelas, movimentos] = await Promise.all([
    db.first<CountRow>("SELECT COUNT(*) AS total FROM fornecedor_cliente"),
    db.first<CountRow>("SELECT COUNT(*) AS total FROM despesas_receitas"),
    db.first<CountRow>("SELECT COUNT(*) AS total FROM movimento_contas"),
    db.first<CountRow>("SELECT COUNT(*) AS total FROM movimento_parcelas"),
    db.first<CountRow>("SELECT COUNT(*) AS total FROM movimento_financeiro"),
  ]);

  const p = Number(pessoas?.total ?? 0);
  const cat = Number(categorias?.total ?? 0);
  const c = Number(contas?.total ?? 0);
  const parc = Number(parcelas?.total ?? 0);
  const mov = Number(movimentos?.total ?? 0);

  return {
    pessoas: p,
    categorias: cat,
    contas: c,
    parcelas: parc,
    movimentos: mov,
    totalRegistros: p + cat + c + parc + mov,
    tempoMs: Date.now() - inicio,
  };
}

<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import { BlurText, ClickSpark, DecryptedText, FadeContent } from "../components/bits";
import FeedbackBanner from "../components/manter/FeedbackBanner.vue";
import { consultarRag, reindexarRag } from "../services/rag";
import { RagEntidade, RagModo, RagQueryResponse } from "../types/rag";
import { formatMoney } from "../utils/format";

interface TextoSegmento {
  text: string;
  bold: boolean;
}

interface LinhaFormatada {
  tipo: "titulo" | "item" | "paragrafo";
  segmentos: TextoSegmento[];
}

const SUGESTOES_PERGUNTAS: string[] = [
  "Quais contas a pagar estão em aberto e qual o valor total?",
  "Quanto foi gasto com insumos agrícolas ou produtos para a lavoura?",
  "Quais fornecedores têm notas fiscais lançadas e quais os valores?",
  "Existem gastos com manutenção de máquinas, combustível ou oficina?",
  "Resumo geral das despesas e receitas cadastradas no banco",
];

const ENTIDADE_LABEL: Record<RagEntidade, string> = {
  CONTA: "CONTA",
  PESSOA: "PESSOA",
  CATEGORIA: "CATEGORIA",
};

const modo = ref<RagModo>("simples");
const pergunta = ref("");
const topK = ref(8);
const loading = ref(false);
const reindexing = ref(false);
const cooldownSeconds = ref(0);
let cooldownTimer: ReturnType<typeof setInterval> | null = null;
const feedback = ref<{ type: "success" | "error"; message: string } | null>(null);
const resultadoAtual = ref<RagQueryResponse | null>(null);
const historico = ref<RagQueryResponse[]>([]);

function isRateLimitMessage(msg: string): boolean {
  return /\b(429|quota|rate|limite temporário)\b/i.test(msg);
}

function startCooldown(seconds = 60) {
  if (cooldownTimer) {
    clearInterval(cooldownTimer);
  }
  cooldownSeconds.value = seconds;
  cooldownTimer = setInterval(() => {
    if (cooldownSeconds.value <= 1) {
      cooldownSeconds.value = 0;
      if (cooldownTimer) {
        clearInterval(cooldownTimer);
        cooldownTimer = null;
      }
    } else {
      cooldownSeconds.value -= 1;
    }
  }, 1000);
}

onUnmounted(() => {
  if (cooldownTimer) {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
  }
});

function splitNegrito(texto: string): TextoSegmento[] {
  const partes = texto.split(/(\*\*[^*]+\*\*)/g);
  return partes
    .filter((parte) => parte.length > 0)
    .map((parte) => {
      if (parte.startsWith("**") && parte.endsWith("**") && parte.length > 4) {
        return { text: parte.slice(2, -2), bold: true };
      }
      return { text: parte, bold: false };
    });
}

const linhasResposta = computed<LinhaFormatada[]>(() => {
  if (!resultadoAtual.value) return [];
  const linhas = resultadoAtual.value.resposta.split(/\r?\n/);
  const saida: LinhaFormatada[] = [];

  for (const raw of linhas) {
    const limpa = raw.trim();
    if (!limpa) continue;

    if (/^#{1,4}\s+/.test(limpa)) {
      saida.push({
        tipo: "titulo",
        segmentos: splitNegrito(limpa.replace(/^#{1,4}\s+/, "")),
      });
    } else if (/^[-*•]\s+/.test(limpa) || /^\d+\.\s+/.test(limpa)) {
      saida.push({
        tipo: "item",
        segmentos: splitNegrito(limpa.replace(/^([-*•]|\d+\.)\s+/, "")),
      });
    } else {
      saida.push({
        tipo: "paragrafo",
        segmentos: splitNegrito(limpa),
      });
    }
  }

  return saida;
});

function selecionarSugestao(texto: string) {
  pergunta.value = texto;
}

async function executarConsulta() {
  const texto = pergunta.value.trim();
  if (texto.length < 3) {
    feedback.value = {
      type: "error",
      message: "Digite uma pergunta com pelo menos 3 caracteres antes de consultar.",
    };
    return;
  }

  loading.value = true;
  feedback.value = null;

  try {
    const res = await consultarRag({
      pergunta: texto,
      modo: modo.value,
      topK: topK.value,
    });
    resultadoAtual.value = res;
    historico.value = [res, ...historico.value].slice(0, 6);
    if (res.documentosPendentes && res.documentosPendentes > 0) {
      if (res.documentosReindexados && res.documentosReindexados > 0) {
        startCooldown(60);
      }
      feedback.value = {
        type: "success",
        message: `Consulta concluída, mas ainda restam ${res.documentosPendentes} documento(s) pendente(s) no índice vetorial. Clique em "Sincronizar Embeddings" após o intervalo para cobrir 100% da base.`,
      };
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro ao processar consulta com RAG.";
    if (isRateLimitMessage(msg)) {
      startCooldown(60);
    }
    feedback.value = { type: "error", message: msg };
  } finally {
    loading.value = false;
  }
}

async function sincronizarIndice() {
  if (cooldownSeconds.value > 0) return;
  reindexing.value = true;
  feedback.value = null;

  try {
    const res = await reindexarRag();
    if (res.pendentes > 0) {
      startCooldown(60);
    }
    const avisoPendentes =
      res.pendentes > 0
        ? ` Ainda restam ${res.pendentes} documento(s) pendente(s) — aguarde 1 minuto e clique em "Sincronizar Embeddings" novamente para continuar.`
        : " Base 100% indexada!";
    feedback.value = {
      type: "success",
      message: `Índice vetorial sincronizado (${res.modeloEmbedding}): ${res.totalDocumentos} documento(s) na base, ${res.novosOuAtualizados} atualizado(s) e ${res.removidos} removido(s) em ${res.tempoMs} ms.${avisoPendentes}`,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro ao sincronizar embeddings.";
    if (isRateLimitMessage(msg)) {
      startCooldown(60);
    }
    feedback.value = { type: "error", message: msg };
  } finally {
    reindexing.value = false;
  }
}

function selecionarDoHistorico(item: RagQueryResponse) {
  resultadoAtual.value = item;
  pergunta.value = item.pergunta;
  modo.value = item.modo;
}

function formatarSimilaridade(valor?: number): string {
  return `${((valor ?? 0) * 100).toFixed(1)}%`;
}

function entidadeBadgeClass(entidade: RagEntidade): string {
  if (entidade === "CONTA") return "bg-primary-container text-on-primary-container";
  if (entidade === "PESSOA") return "bg-agro-green/20 text-on-surface";
  return "bg-surface-variant text-on-surface";
}
</script>

<template>
  <div>
    <FadeContent :duration="350" direction="up">
      <div class="mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b-2 border-outline/30">
        <div>
          <div class="inline-block px-2 py-0.5 bg-primary-fixed border border-outline text-[10px] font-headline font-black uppercase text-on-primary-fixed mb-1.5 shadow-[1px_1px_0px_#1a1a1a]">
            <DecryptedText text="AGENTE INTELIGENTE • RAG" :speed="30" />
          </div>
          <h1 class="text-xl sm:text-2xl font-headline font-black uppercase tracking-tight text-on-surface">
            <BlurText text="Consulta Inteligente ao Banco de Dados" :delay="20" />
          </h1>
          <p class="text-xs font-mono text-on-surface-variant mt-1">
            Faça perguntas em linguagem natural com recuperação via <strong>RAG Simples</strong> (palavras-chave) ou <strong>RAG Semântico</strong> (embeddings vetoriais) e síntese via Gemini.
          </p>
        </div>

        <button
          v-if="modo === 'embeddings'"
          type="button"
          class="px-3.5 py-2 text-xs font-headline font-bold uppercase border-2 border-outline bg-surface hover:bg-surface-variant text-on-surface shadow-[2px_2px_0px_#1a1a1a] flex items-center gap-1.5 cursor-pointer self-start sm:self-auto disabled:opacity-60"
          :disabled="reindexing || loading || cooldownSeconds > 0"
          @click="sincronizarIndice"
        >
          <span class="material-symbols-outlined text-sm">{{ reindexing ? "sync" : "database" }}</span>
          <span v-if="reindexing">Sincronizando...</span>
          <span v-else-if="cooldownSeconds > 0">Aguarde {{ cooldownSeconds }}s</span>
          <span v-else>Sincronizar Embeddings</span>
        </button>
      </div>
    </FadeContent>

    <FeedbackBanner
      v-if="feedback"
      :type="feedback.type"
      :message="feedback.message"
      @dismiss="feedback = null"
    />

    <section class="border-2 border-outline bg-surface-container-lowest p-5 shadow-[4px_4px_0px_#1a1a1a] mb-6">
      <div class="mb-4">
        <div class="text-[11px] font-headline font-bold uppercase tracking-wider text-on-surface-variant mb-2">
          1. Estratégia de Recuperação (RAG)
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            class="p-3.5 border-2 border-outline text-left cursor-pointer transition-none flex items-start gap-3"
            :class="
              modo === 'simples'
                ? 'bg-primary-container text-on-primary-container shadow-[3px_3px_0px_#1a1a1a]'
                : 'bg-surface hover:bg-surface-variant text-on-surface'
            "
            @click="modo = 'simples'"
          >
            <span class="material-symbols-outlined text-xl shrink-0 mt-0.5">find_in_page</span>
            <div>
              <div class="font-headline font-black text-xs uppercase tracking-wide">
                RAG Simples (Busca Léxica)
              </div>
              <div class="text-[11px] font-mono opacity-85 mt-0.5">
                Recuperação por palavras-chave exatas, filtros e pontuação textual direta no banco.
              </div>
            </div>
          </button>

          <button
            type="button"
            class="p-3.5 border-2 border-outline text-left cursor-pointer transition-none flex items-start gap-3"
            :class="
              modo === 'embeddings'
                ? 'bg-primary-container text-on-primary-container shadow-[3px_3px_0px_#1a1a1a]'
                : 'bg-surface hover:bg-surface-variant text-on-surface'
            "
            @click="modo = 'embeddings'"
          >
            <span class="material-symbols-outlined text-xl shrink-0 mt-0.5">neurology</span>
            <div>
              <div class="font-headline font-black text-xs uppercase tracking-wide">
                RAG Semântico (Embeddings)
              </div>
              <div class="text-[11px] font-mono opacity-85 mt-0.5">
                Vetorização com Gemini Embeddings e ranqueamento por Similaridade de Cosseno.
              </div>
            </div>
          </button>
        </div>
      </div>

      <div class="mb-4">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-1.5">
          <label
            for="rag-pergunta"
            class="text-[11px] font-headline font-bold uppercase tracking-wider text-on-surface-variant"
          >
            2. Pergunta sobre o Banco de Dados
          </label>
          <span class="text-[10px] font-mono text-on-surface-variant">
            Atalho: Ctrl + Enter para consultar
          </span>
        </div>

        <textarea
          id="rag-pergunta"
          v-model="pergunta"
          rows="3"
          maxlength="1000"
          placeholder="Ex.: Quais contas a pagar estão em aberto? Quanto já foi gasto com insumos agrícolas?"
          class="w-full border-2 border-outline bg-surface p-3 text-sm font-mono text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
          @keydown.ctrl.enter.prevent="executarConsulta"
        ></textarea>
      </div>

      <div class="mb-5">
        <div class="text-[10px] font-headline font-bold uppercase tracking-wider text-on-surface-variant mb-2">
          Sugestões rápidas:
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="sugestao in SUGESTOES_PERGUNTAS"
            :key="sugestao"
            type="button"
            class="px-2.5 py-1 text-[11px] font-mono border border-outline bg-surface-container hover:bg-surface-variant text-on-surface cursor-pointer text-left"
            @click="selecionarSugestao(sugestao)"
          >
            {{ sugestao }}
          </button>
        </div>
      </div>

      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-outline/30">
        <div class="flex items-center gap-2 text-xs font-mono text-on-surface-variant">
          <label for="rag-topk">Top-K documentos:</label>
          <select
            id="rag-topk"
            v-model.number="topK"
            class="border border-outline bg-surface px-2 py-1 text-xs font-mono text-on-surface"
          >
            <option :value="4">4 registros</option>
            <option :value="6">6 registros</option>
            <option :value="8">8 registros</option>
            <option :value="12">12 registros</option>
          </select>
        </div>

        <ClickSpark sparkColor="#1a1a1a">
          <button
            type="button"
            class="px-5 py-2.5 text-xs font-headline font-black uppercase border-2 border-outline bg-primary text-on-primary shadow-[3px_3px_0px_#1a1a1a] hover:bg-primary-container hover:text-on-primary-container flex items-center gap-2 cursor-pointer disabled:opacity-60"
            :disabled="loading"
            @click="executarConsulta"
          >
            <span class="material-symbols-outlined text-base">
              {{ modo === "embeddings" ? "auto_awesome" : "search" }}
            </span>
            <span>
              {{
                loading
                  ? "Consultando..."
                  : modo === "embeddings"
                    ? "Consultar com RAG Embeddings"
                    : "Consultar com RAG Simples"
              }}
            </span>
          </button>
        </ClickSpark>
      </div>
    </section>

    <FadeContent v-if="loading" :duration="300" direction="up">
      <div class="border-2 border-outline bg-surface-container-lowest p-8 shadow-[4px_4px_0px_#1a1a1a] mb-6 text-center">
        <div class="flex flex-col items-center justify-center gap-3">
          <span class="brutal-spinner brutal-spinner-lg"></span>
          <div class="font-headline font-bold text-sm uppercase tracking-wider text-on-surface mt-1">
            {{
              modo === "embeddings"
                ? "Indexando vetores e calculando similaridade semântica..."
                : "Buscando registros por palavras-chave e elaborando resposta..."
            }}
          </div>
          <div class="text-xs font-mono text-on-surface-variant">
            Recuperando contexto do banco de dados e sintetizando resposta com Gemini LLM
          </div>
        </div>
      </div>
    </FadeContent>

    <div v-if="resultadoAtual && !loading" class="space-y-6">
      <section class="border-2 border-outline bg-surface-container-lowest shadow-[4px_4px_0px_#1a1a1a]">
        <div class="border-b-2 border-outline bg-surface-container px-5 py-3 flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="px-2.5 py-1 text-[11px] font-headline font-black uppercase border-2 border-outline shadow-[2px_2px_0px_#1a1a1a]"
              :class="
                resultadoAtual.modo === 'embeddings'
                  ? 'bg-agro-green text-white'
                  : 'bg-primary-fixed text-on-primary-fixed'
              "
            >
              {{
                resultadoAtual.modo === "embeddings"
                  ? "RAG SEMÂNTICO • EMBEDDINGS"
                  : "RAG SIMPLES • BUSCA LÉXICA"
              }}
            </span>
            <span class="text-xs font-mono text-on-surface-variant">
              LLM: <strong class="text-on-surface">{{ resultadoAtual.modeloGeracao }}</strong>
            </span>
            <span v-if="resultadoAtual.modeloEmbedding" class="text-xs font-mono text-on-surface-variant">
              • Embedding: <strong class="text-on-surface">{{ resultadoAtual.modeloEmbedding }}</strong>
            </span>
          </div>

          <div class="flex items-center gap-3 text-[11px] font-mono text-on-surface-variant">
            <span v-if="resultadoAtual.documentosReindexados !== undefined">
              Vetores atualizados: <strong>{{ resultadoAtual.documentosReindexados }}</strong>
            </span>
            <span
              v-if="resultadoAtual.documentosPendentes && resultadoAtual.documentosPendentes > 0"
              class="px-2 py-0.5 border border-secondary bg-secondary-container font-bold text-on-surface"
            >
              Pendentes: {{ resultadoAtual.documentosPendentes }}
            </span>
            <span>
              Base: <strong>{{ resultadoAtual.totalDocumentosBase }}</strong> docs
            </span>
            <span class="px-2 py-0.5 border border-outline bg-surface font-bold text-on-surface">
              {{ resultadoAtual.tempoMs }} ms
            </span>
          </div>
        </div>

        <div class="p-5">
          <div class="mb-4 pb-3 border-b border-outline/25">
            <div class="text-[10px] font-headline font-bold uppercase tracking-wider text-on-surface-variant">
              Pergunta Consultada
            </div>
            <div class="text-sm font-mono font-bold text-on-surface mt-0.5">
              “{{ resultadoAtual.pergunta }}”
            </div>
          </div>

          <div class="space-y-2.5 text-sm leading-relaxed text-on-surface">
            <template v-for="(linha, idx) in linhasResposta" :key="idx">
              <h3
                v-if="linha.tipo === 'titulo'"
                class="font-headline font-black text-sm uppercase tracking-wide pt-2 text-on-surface"
              >
                <span
                  v-for="(seg, sIdx) in linha.segmentos"
                  :key="sIdx"
                  :class="{ 'font-black': seg.bold }"
                >{{ seg.text }}</span>
              </h3>

              <div v-else-if="linha.tipo === 'item'" class="flex items-start gap-2 pl-1">
                <span class="font-mono font-bold text-primary mt-0.5">•</span>
                <p class="flex-1 font-body">
                  <span
                    v-for="(seg, sIdx) in linha.segmentos"
                    :key="sIdx"
                    :class="{ 'font-bold': seg.bold }"
                  >{{ seg.text }}</span>
                </p>
              </div>

              <p v-else class="font-body">
                <span
                  v-for="(seg, sIdx) in linha.segmentos"
                  :key="sIdx"
                  :class="{ 'font-bold': seg.bold }"
                >{{ seg.text }}</span>
              </p>
            </template>
          </div>
        </div>
      </section>

      <section class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div class="border-2 border-outline bg-surface-container-lowest p-3.5 shadow-[3px_3px_0px_#1a1a1a]">
          <div class="text-[10px] font-headline font-bold uppercase text-on-surface-variant">
            Contas Abertas / Total
          </div>
          <div class="text-lg font-headline font-black text-on-surface mt-1">
            {{ resultadoAtual.resumoBanco.totalContasAbertas }} / {{ resultadoAtual.resumoBanco.totalContas }}
          </div>
        </div>

        <div class="border-2 border-outline bg-surface-container-lowest p-3.5 shadow-[3px_3px_0px_#1a1a1a]">
          <div class="text-[10px] font-headline font-bold uppercase text-on-surface-variant">
            A Pagar (Em Aberto)
          </div>
          <div class="text-lg font-headline font-black text-secondary mt-1">
            {{ formatMoney(resultadoAtual.resumoBanco.valorTotalPagarAberto) }}
          </div>
        </div>

        <div class="border-2 border-outline bg-surface-container-lowest p-3.5 shadow-[3px_3px_0px_#1a1a1a]">
          <div class="text-[10px] font-headline font-bold uppercase text-on-surface-variant">
            A Receber (Em Aberto)
          </div>
          <div class="text-lg font-headline font-black text-agro-green mt-1">
            {{ formatMoney(resultadoAtual.resumoBanco.valorTotalReceberAberto) }}
          </div>
        </div>

        <div class="border-2 border-outline bg-surface-container-lowest p-3.5 shadow-[3px_3px_0px_#1a1a1a]">
          <div class="text-[10px] font-headline font-bold uppercase text-on-surface-variant">
            Parcelas Pendentes
          </div>
          <div class="text-lg font-headline font-black text-on-surface mt-1">
            {{ resultadoAtual.resumoBanco.totalParcelasPendentes }} ({{ formatMoney(resultadoAtual.resumoBanco.saldoParcelasPendentes) }})
          </div>
        </div>
      </section>

      <section class="border-2 border-outline bg-surface-container-lowest p-5 shadow-[4px_4px_0px_#1a1a1a]">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-4 pb-2 border-b-2 border-outline/20">
          <div class="font-headline font-black text-xs uppercase tracking-wider text-on-surface">
            Documentos Recuperados do Banco ({{ resultadoAtual.fontes.length }})
          </div>
          <div class="text-[11px] font-mono text-on-surface-variant">
            Evidências enviadas como contexto para o LLM
          </div>
        </div>

        <div v-if="resultadoAtual.fontes.length === 0" class="text-xs font-mono text-on-surface-variant py-4">
          Nenhum registro encontrado no banco para compor o contexto desta consulta.
        </div>

        <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <article
            v-for="fonte in resultadoAtual.fontes"
            :key="fonte.docKey"
            class="border-2 border-outline bg-surface p-3.5 shadow-[2px_2px_0px_#1a1a1a] flex flex-col justify-between gap-2"
          >
            <div>
              <div class="flex items-start justify-between gap-2 mb-1.5">
                <span
                  class="px-2 py-0.5 text-[10px] font-headline font-black uppercase border border-outline"
                  :class="entidadeBadgeClass(fonte.entidade)"
                >
                  {{ ENTIDADE_LABEL[fonte.entidade] }} #{{ fonte.refId }}
                </span>

                <span
                  v-if="fonte.estrategia === 'embeddings'"
                  class="px-2 py-0.5 text-[10px] font-mono font-bold border border-outline bg-agro-green/15 text-on-surface"
                >
                  {{ formatarSimilaridade(fonte.similaridade) }} similaridade
                </span>

                <span
                  v-else
                  class="px-2 py-0.5 text-[10px] font-mono font-bold border border-outline bg-primary-fixed/60 text-on-surface"
                >
                  Score: {{ fonte.pontuacaoLexica ?? 0 }}
                </span>
              </div>

              <h4 class="font-headline font-bold text-xs text-on-surface">
                {{ fonte.titulo }}
              </h4>
              <div class="text-[11px] font-mono text-on-surface-variant mt-0.5">
                {{ fonte.subtitulo }}
              </div>

              <div
                v-if="fonte.estrategia === 'embeddings'"
                class="w-full h-1.5 bg-surface-variant border border-outline mt-2 overflow-hidden"
              >
                <div
                  class="h-full bg-agro-green"
                  :style="{ width: `${Math.max(0, Math.min(100, (fonte.similaridade ?? 0) * 100))}%` }"
                ></div>
              </div>

              <div v-else class="mt-2 flex flex-wrap gap-1">
                <template v-if="fonte.termosEncontrados && fonte.termosEncontrados.length > 0">
                  <span
                    v-for="termo in fonte.termosEncontrados"
                    :key="termo"
                    class="px-1.5 py-0.5 text-[10px] font-mono border border-outline bg-surface-container"
                  >
                    {{ termo }}
                  </span>
                </template>
                <span
                  v-else
                  class="px-1.5 py-0.5 text-[10px] font-mono border border-outline bg-surface-variant text-on-surface-variant"
                >
                  Fallback: registro recente / resumo geral
                </span>
              </div>
            </div>

            <p class="text-[11px] font-mono text-on-surface-variant leading-relaxed pt-2 border-t border-outline/20">
              {{ fonte.trecho }}
            </p>
          </article>
        </div>
      </section>
    </div>

    <section
      v-if="historico.length > 1"
      class="mt-6 border-2 border-outline bg-surface-container p-4 shadow-[3px_3px_0px_#1a1a1a]"
    >
      <div class="text-[11px] font-headline font-black uppercase tracking-wider text-on-surface mb-2.5">
        Histórico desta Sessão (clique para alternar visualização)
      </div>
      <div class="flex flex-wrap gap-2">
        <button
          v-for="(item, idx) in historico"
          :key="`${item.modo}-${item.tempoMs}-${idx}`"
          type="button"
          class="px-3 py-1.5 text-[11px] font-mono border-2 border-outline cursor-pointer flex items-center gap-2"
          :class="
            resultadoAtual === item
              ? 'bg-primary-container text-on-primary-container font-bold'
              : 'bg-surface hover:bg-surface-variant text-on-surface'
          "
          @click="selecionarDoHistorico(item)"
        >
          <span class="uppercase font-bold">[{{ item.modo }}]</span>
          <span class="truncate max-w-[260px]">{{ item.pergunta }}</span>
        </button>
      </div>
    </section>
  </div>
</template>

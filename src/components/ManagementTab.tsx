import React, { useMemo, useState } from 'react';
import {
  Wallet,
  Calendar,
  TrendingUp,
  TrendingDown,
  ShieldCheck,
  Flame,
  CheckCircle2,
  XCircle,
  Trash2,
  RotateCcw,
  Plus,
  Minus,
} from 'lucide-react';

type CurrencyCode = 'BRL' | 'USD' | 'EUR';
type WorkSchedule = 'SEG_SEX' | 'SEG_SAB' | 'SEG_DOM';
type ManagementMode = 'CONSERVADORA' | 'ALAVANCAGEM';

interface MonthlyEntry {
  id: string;
  dateStr: string;
  monthKey: string; // YYYY-MM
  mode: ManagementMode;
  outcome: 'META' | 'STOP' | 'ALAVANCAGEM';
  amount: number; // positivo = lucro, negativo = prejuízo
  wins?: number;
  losses?: number;
  detail: string;
}

interface ManagementConfig {
  initialCapital: number;
  currency: CurrencyCode;
  workSchedule: WorkSchedule;
  workDays: number;
  payoutPercent: number;
  mode: ManagementMode;
}

const MGMT_CONFIG_KEY = 'clandex_ia_management_cfg_v1';
const MGMT_HISTORY_KEY = 'clandex_ia_management_history_v1';

const CURRENCY_META: Record<CurrencyCode, { symbol: string; label: string }> = {
  BRL: { symbol: 'R$', label: 'Reais (R$)' },
  USD: { symbol: '$', label: 'Dólar ($)' },
  EUR: { symbol: '€', label: 'Euro (€)' },
};

const SCHEDULE_DEFAULTS: Record<WorkSchedule, { label: string; defaultDays: number }> = {
  SEG_SEX: { label: 'Seg a Sex', defaultDays: 22 },
  SEG_SAB: { label: 'Seg a Sáb', defaultDays: 26 },
  SEG_DOM: { label: 'Seg a Dom', defaultDays: 30 },
};

function getCurrentMonthKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export const ManagementTab: React.FC = () => {
  const [config, setConfig] = useState<ManagementConfig>(() => {
    try {
      const raw = localStorage.getItem(MGMT_CONFIG_KEY);
      if (raw) return JSON.parse(raw);
    } catch { }
    return {
      initialCapital: 300,
      currency: 'BRL',
      workSchedule: 'SEG_SEX',
      workDays: 22,
      payoutPercent: 85,
      mode: 'CONSERVADORA',
    };
  });

  const [history, setHistory] = useState<MonthlyEntry[]>(() => {
    try {
      const raw = localStorage.getItem(MGMT_HISTORY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch { }
    return [];
  });

  // Contadores do Modo Alavancagem (Win / Loss do dia)
  const [levWins, setLevWins] = useState<number>(0);
  const [levLosses, setLevLosses] = useState<number>(0);

  const updateConfig = (patch: Partial<ManagementConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(MGMT_CONFIG_KEY, JSON.stringify(next));
      } catch { }
      return next;
    });
  };

  const saveHistory = (next: MonthlyEntry[]) => {
    setHistory(next);
    try {
      localStorage.setItem(MGMT_HISTORY_KEY, JSON.stringify(next));
    } catch { }
  };

  const curSym = CURRENCY_META[config.currency].symbol;
  const fmtMoney = (val: number) => `${curSym} ${val.toFixed(2)}`;

  // Cálculos Principais da Gestão
  const safeCapital = Math.max(0, Number(config.initialCapital) || 0);
  const safeDays = Math.max(1, Number(config.workDays) || 1);
  const safePayout = Math.max(1, Math.min(100, Number(config.payoutPercent) || 85));
  const payoutFactor = safePayout / 100;

  // Stop Diário = Capital Inicial / Dias Trabalhados
  const dailyStop = safeCapital / safeDays;

  // MODO CONSERVADORA (GESTÃO 2x1 - SOROS)
  // 1ª Mão: valor do Stop Diário
  // 2ª Mão: valor do Stop Diário + Lucro da 1ª Mão (payout >= 84%)
  const entry1 = dailyStop;
  const profit1 = entry1 * payoutFactor;
  const entry2 = entry1 + profit1;
  const profit2 = entry2 * payoutFactor;
  const conservativeMetaProfit = profit1 + profit2;

  // MODO ALAVANCAGEM (MÃO FIXA = STOP / 2 -> pode perder 2x no dia, sem limite de ganhos)
  const leverageFixedHand = dailyStop / 2;
  const leverageWinTotal = levWins * leverageFixedHand * payoutFactor;
  const leverageLossTotal = levLosses * leverageFixedHand;
  const leverageNetResult = leverageWinTotal - leverageLossTotal;

  // Registrar Dia no Sistema Mensal
  const addMonthlyEntry = (entry: Omit<MonthlyEntry, 'id' | 'dateStr' | 'monthKey'>) => {
    const now = new Date();
    const record: MonthlyEntry = {
      ...entry,
      id: `mgmt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      dateStr: now.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      monthKey: getCurrentMonthKey(),
    };
    saveHistory([record, ...history]);
  };

  const handleRegisterConservative = (outcome: 'META' | 'STOP') => {
    const amount = outcome === 'META' ? conservativeMetaProfit : -dailyStop;
    addMonthlyEntry({
      mode: 'CONSERVADORA',
      outcome,
      amount,
      detail: outcome === 'META'
        ? `2x1 Meta Batida (${safePayout}% payout)`
        : `Stop Diário (${safeDays}d)`,
    });
  };

  const handleRegisterLeverageDay = () => {
    if (levWins === 0 && levLosses === 0) return;
    addMonthlyEntry({
      mode: 'ALAVANCAGEM',
      outcome: 'ALAVANCAGEM',
      amount: leverageNetResult,
      wins: levWins,
      losses: levLosses,
      detail: `${levWins}W / ${levLosses}L (Mão ${fmtMoney(leverageFixedHand)})`,
    });
    setLevWins(0);
    setLevLosses(0);
  };

  const handleDeleteEntry = (id: string) => {
    saveHistory(history.filter((h) => h.id !== id));
  };

  const handleClearMonth = () => {
    const curMonth = getCurrentMonthKey();
    saveHistory(history.filter((h) => h.monthKey !== curMonth));
  };

  // Resumo Mensal (Mês Atual)
  const monthlyStats = useMemo(() => {
    const curMonth = getCurrentMonthKey();
    const monthItems = history.filter((h) => h.monthKey === curMonth);
    let totalGain = 0;
    let totalLoss = 0;
    let metaCount = 0;
    let stopCount = 0;

    for (const item of monthItems) {
      if (item.amount >= 0) {
        totalGain += item.amount;
        if (item.outcome === 'META') metaCount += 1;
      } else {
        totalLoss += Math.abs(item.amount);
        if (item.outcome === 'STOP' || (item.losses && item.losses >= 2)) stopCount += 1;
      }
    }

    const netMonth = totalGain - totalLoss;
    const currentBank = safeCapital + netMonth;
    const roiPercent = safeCapital > 0 ? (netMonth / safeCapital) * 100 : 0;

    return {
      monthItems,
      totalGain,
      totalLoss,
      netMonth,
      currentBank,
      roiPercent,
      metaCount,
      stopCount,
    };
  }, [history, safeCapital]);

  return (
    <div className="space-y-3 font-mono text-xs">
      {/* 1. CONFIGURAÇÃO DO CAPITAL, MOEDA E DIAS TRABALHADOS */}
      <div className="p-3 bg-neutral-900/90 border border-neutral-800 rounded-2xl space-y-2.5 shadow-lg">
        <div className="flex items-center justify-between border-b border-neutral-800/80 pb-2">
          <div className="flex items-center gap-1.5 text-cyan-300 font-black text-[11px] uppercase tracking-wider">
            <Wallet className="w-4 h-4 text-cyan-400" />
            <span>GESTÃO DE BANCA</span>
          </div>
          <span className="text-[9px] px-2 py-0.5 rounded-full bg-cyan-950/70 border border-cyan-500/40 text-cyan-300 font-bold">
            STOP: {fmtMoney(dailyStop)}
          </span>
        </div>

        {/* Moeda: Reais, Dólar ou Euro */}
        <div className="grid grid-cols-3 gap-1 bg-black/50 p-1 rounded-xl border border-neutral-800">
          {(['BRL', 'USD', 'EUR'] as CurrencyCode[]).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => updateConfig({ currency: c })}
              className={`py-1.5 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                config.currency === c
                  ? 'bg-cyan-500 text-neutral-950 shadow-sm font-black'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              {CURRENCY_META[c].label}
            </button>
          ))}
        </div>

        {/* Valor Inicial + Payout */}
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label className="text-[10px] text-neutral-400 font-bold block">
              Capital Inicial ({curSym})
            </label>
            <input
              type="number"
              min="1"
              step="any"
              value={config.initialCapital || ''}
              onChange={(e) => updateConfig({ initialCapital: Math.max(0, Number(e.target.value)) })}
              className="w-full bg-black/60 border border-neutral-700 focus:border-cyan-400 rounded-xl px-2.5 py-1.5 text-xs text-white font-bold focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-[10px] text-neutral-400 font-bold">Payout (%)</label>
              <span className={`text-[8.5px] font-bold ${safePayout >= 84 ? 'text-emerald-400' : 'text-amber-400'}`}>
                {safePayout >= 84 ? '✓ ≥84%' : '⚠ <84%'}
              </span>
            </div>
            <input
              type="number"
              min="50"
              max="100"
              value={config.payoutPercent || ''}
              onChange={(e) => updateConfig({ payoutPercent: Math.max(1, Math.min(100, Number(e.target.value))) })}
              className="w-full bg-black/60 border border-neutral-700 focus:border-cyan-400 rounded-xl px-2.5 py-1.5 text-xs text-white font-bold focus:outline-none"
            />
          </div>
        </div>

        {/* Dias Trabalhados (Seg-Sex / Seg-Sáb / Seg-Dom + Quantidade de dias) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-neutral-400 font-bold flex items-center gap-1">
              <Calendar className="w-3 h-3 text-cyan-400" />
              Dias Trabalhados
            </span>
            <span className="text-neutral-400">
              Total de dias: <strong className="text-white">{safeDays}</strong>
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1 bg-black/50 p-1 rounded-xl border border-neutral-800">
            {(['SEG_SEX', 'SEG_SAB', 'SEG_DOM'] as WorkSchedule[]).map((sch) => (
              <button
                key={sch}
                type="button"
                onClick={() =>
                  updateConfig({
                    workSchedule: sch,
                    workDays: SCHEDULE_DEFAULTS[sch].defaultDays,
                  })
                }
                className={`py-1.5 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                  config.workSchedule === sch
                    ? 'bg-neutral-800 text-white border border-neutral-600'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                {SCHEDULE_DEFAULTS[sch].label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[10px] text-neutral-400 shrink-0">Qtd. de Dias no Mês:</span>
            <input
              type="number"
              min="1"
              max="31"
              value={config.workDays || ''}
              onChange={(e) => updateConfig({ workDays: Math.max(1, Math.min(31, Number(e.target.value))) })}
              className="w-20 bg-black/60 border border-neutral-700 focus:border-cyan-400 rounded-lg px-2 py-1 text-xs text-center text-cyan-300 font-black focus:outline-none"
            />
            <span className="text-[9.5px] text-neutral-500 truncate">
              ({fmtMoney(safeCapital)} ÷ {safeDays}d)
            </span>
          </div>
        </div>

        {/* DESTAQUE: SEU VALOR DO STOP DIÁRIO */}
        <div className="p-2.5 rounded-xl bg-gradient-to-r from-rose-950/60 via-[#1a0b12] to-black border border-rose-500/45 flex items-center justify-between shadow-inner">
          <div>
            <span className="text-[10px] font-black text-rose-300 uppercase tracking-wider block">
              Seu Stop Diário
            </span>
            <span className="text-[9px] text-neutral-400">
              {fmtMoney(safeCapital)} ÷ {safeDays} {safeDays === 1 ? 'dia' : 'dias'}
            </span>
          </div>
          <span className="text-lg font-black font-mono text-rose-300 drop-shadow-[0_0_8px_rgba(244,63,94,0.45)]">
            {fmtMoney(dailyStop)}
          </span>
        </div>
      </div>

      {/* 2. SELETOR DE MODO DE GESTÃO: CONSERVADORA (2x1) VS ALAVANCAGEM */}
      <div className="grid grid-cols-2 gap-1.5 bg-black/60 p-1 rounded-xl border border-neutral-800">
        <button
          type="button"
          onClick={() => updateConfig({ mode: 'CONSERVADORA' })}
          className={`py-2 px-2 rounded-lg text-[10.5px] font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            config.mode === 'CONSERVADORA'
              ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/60 shadow-[0_0_12px_rgba(6,182,212,0.2)]'
              : 'text-neutral-400 hover:text-white'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Conservadora (2x1)</span>
        </button>
        <button
          type="button"
          onClick={() => updateConfig({ mode: 'ALAVANCAGEM' })}
          className={`py-2 px-2 rounded-lg text-[10.5px] font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            config.mode === 'ALAVANCAGEM'
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/60 shadow-[0_0_12px_rgba(245,158,11,0.2)]'
              : 'text-neutral-400 hover:text-white'
          }`}
        >
          <Flame className="w-3.5 h-3.5" />
          <span>Alavancagem (÷2)</span>
        </button>
      </div>

      {/* 3A. PAINEL MODO CONSERVADORA (GESTÃO 2x1) */}
      {config.mode === 'CONSERVADORA' ? (
        <div className="p-3.5 rounded-2xl border border-cyan-500/40 bg-[#07101c]/95 space-y-3 shadow-xl">
          <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
            <div>
              <span className="text-[11px] font-black text-cyan-300 uppercase block">
                Gestão Conservadora • 2x1
              </span>
              <span className="text-[9.5px] text-neutral-400">
                Stop diário: <strong className="text-white">{fmtMoney(dailyStop)}</strong> • Payout {safePayout}%
              </span>
            </div>
            <span className="px-2 py-0.5 rounded-lg bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 text-[10px] font-black">
              META: +{fmtMoney(conservativeMetaProfit)}
            </span>
          </div>

          {/* 1ª Mão e 2ª Mão Automáticas */}
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 rounded-xl bg-black/50 border border-neutral-800 space-y-1">
              <span className="text-[9.5px] text-neutral-400 uppercase font-bold block">
                1ª Entrada (Mão 1)
              </span>
              <span className="text-base font-black text-white block">
                {fmtMoney(entry1)}
              </span>
              <span className="text-[9px] text-emerald-400 block">
                Lucro: +{fmtMoney(profit1)}
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-cyan-950/30 border border-cyan-500/40 space-y-1">
              <span className="text-[9.5px] text-cyan-300 uppercase font-bold block">
                2ª Entrada (Mão 2)
              </span>
              <span className="text-base font-black text-cyan-300 block">
                {fmtMoney(entry2)}
              </span>
              <span className="text-[9px] text-emerald-400 block">
                Lucro: +{fmtMoney(profit2)}
              </span>
            </div>
          </div>

          {safePayout < 84 && (
            <div className="px-2.5 py-1.5 rounded-lg bg-amber-950/50 border border-amber-500/40 text-[9.5px] text-amber-300 text-center">
              ⚠️ Recomendado operar 2x1 com payout acima de <strong>84%</strong>.
            </div>
          )}

          {/* Botões Bateu a Meta / Stop */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => handleRegisterConservative('META')}
              className="py-2.5 px-2 rounded-xl bg-gradient-to-b from-emerald-500 to-emerald-700 hover:from-emerald-400 hover:to-emerald-600 text-neutral-950 font-black text-[11px] flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 shadow-[0_0_15px_rgba(16,185,129,0.35)]"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Bateu a Meta (+{fmtMoney(conservativeMetaProfit)})</span>
            </button>
            <button
              type="button"
              onClick={() => handleRegisterConservative('STOP')}
              className="py-2.5 px-2 rounded-xl bg-gradient-to-b from-rose-600 to-rose-800 hover:from-rose-500 hover:to-rose-700 text-white font-black text-[11px] flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 shadow-[0_0_15px_rgba(244,63,94,0.35)]"
            >
              <XCircle className="w-4 h-4" />
              <span>Tomou Stop (-{fmtMoney(dailyStop)})</span>
            </button>
          </div>
        </div>
      ) : (
        /* 3B. PAINEL MODO ALAVANCAGEM (STOP DIVIDIDO POR 2 -> MÃO FIXA, SEM LIMITE DE GANHOS) */
        <div className="p-3.5 rounded-2xl border border-amber-500/40 bg-[#140e07]/95 space-y-3 shadow-xl">
          <div className="flex items-center justify-between border-b border-amber-500/20 pb-2">
            <div>
              <span className="text-[11px] font-black text-amber-300 uppercase block">
                Gestão Alavancagem • Mão Fixa
              </span>
              <span className="text-[9.5px] text-neutral-400">
                Stop {fmtMoney(dailyStop)} ÷ 2 chances • Sem limite de ganhos
              </span>
            </div>
            <span className="px-2 py-0.5 rounded-lg bg-amber-950/70 border border-amber-500/40 text-amber-300 text-[10px] font-black">
              MÃO: {fmtMoney(leverageFixedHand)}
            </span>
          </div>

          {/* Quantidade de WIN e Quantidade de LOSS */}
          <div className="grid grid-cols-2 gap-2">
            {/* WINs */}
            <div className="p-2.5 rounded-xl bg-emerald-950/30 border border-emerald-500/40 space-y-1.5 text-center">
              <span className="text-[9.5px] text-emerald-300 uppercase font-bold block">
                Qtd. de WIN
              </span>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setLevWins((v) => Math.max(0, v - 1))}
                  className="w-6 h-6 rounded-lg bg-black/60 hover:bg-neutral-800 text-neutral-300 flex items-center justify-center border border-neutral-700 cursor-pointer"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <input
                  type="number"
                  min="0"
                  value={levWins}
                  onChange={(e) => setLevWins(Math.max(0, Number(e.target.value)))}
                  className="w-12 bg-black/60 border border-emerald-500/40 rounded-lg py-1 text-center text-sm font-black text-emerald-300 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setLevWins((v) => v + 1)}
                  className="w-6 h-6 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-neutral-950 flex items-center justify-center font-black cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
              <span className="text-[9px] text-emerald-400 block">
                +{fmtMoney(leverageWinTotal)}
              </span>
            </div>

            {/* LOSSes */}
            <div className="p-2.5 rounded-xl bg-rose-950/30 border border-rose-500/40 space-y-1.5 text-center">
              <span className="text-[9.5px] text-rose-300 uppercase font-bold block">
                Qtd. de LOSS (Máx 2)
              </span>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setLevLosses((v) => Math.max(0, v - 1))}
                  className="w-6 h-6 rounded-lg bg-black/60 hover:bg-neutral-800 text-neutral-300 flex items-center justify-center border border-neutral-700 cursor-pointer"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <input
                  type="number"
                  min="0"
                  value={levLosses}
                  onChange={(e) => setLevLosses(Math.max(0, Number(e.target.value)))}
                  className="w-12 bg-black/60 border border-rose-500/40 rounded-lg py-1 text-center text-sm font-black text-rose-300 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setLevLosses((v) => v + 1)}
                  className="w-6 h-6 rounded-lg bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center font-black cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
              <span className="text-[9px] text-rose-400 block">
                -{fmtMoney(leverageLossTotal)}
              </span>
            </div>
          </div>

          {levLosses >= 2 && (
            <div className="px-2.5 py-1.5 rounded-lg bg-rose-950/60 border border-rose-500/50 text-[10px] text-rose-300 text-center font-bold">
              🛑 Stop Diário Atingido (2 Losses de {fmtMoney(leverageFixedHand)} = {fmtMoney(dailyStop)})
            </div>
          )}

          {/* Resultado Final Calculado da Mão Fixa */}
          <div className="p-2.5 rounded-xl bg-black/50 border border-neutral-800 flex items-center justify-between">
            <span className="text-[10.5px] text-neutral-300 font-bold">Resultado Final (Mão Fixa):</span>
            <span
              className={`text-sm font-black ${
                leverageNetResult > 0
                  ? 'text-emerald-400'
                  : leverageNetResult < 0
                    ? 'text-rose-400'
                    : 'text-neutral-300'
              }`}
            >
              {leverageNetResult >= 0 ? '+' : ''}
              {fmtMoney(leverageNetResult)}
            </span>
          </div>

          <button
            type="button"
            onClick={handleRegisterLeverageDay}
            disabled={levWins === 0 && levLosses === 0}
            className={`w-full py-2.5 px-3 rounded-xl font-black text-[11px] flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95 ${
              levWins === 0 && levLosses === 0
                ? 'bg-neutral-900 text-neutral-500 border border-neutral-800 cursor-not-allowed'
                : 'bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-neutral-950 shadow-[0_0_15px_rgba(245,158,11,0.35)]'
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Registrar Resultado no Mensal</span>
          </button>
        </div>
      )}

      {/* 4. SISTEMA MENSAL (GANHOS, PERDAS E RESULTADO DO MÊS) */}
      <div className="p-3 bg-neutral-950/90 border border-neutral-800 rounded-2xl space-y-2.5 shadow-xl">
        <div className="flex items-center justify-between border-b border-neutral-800/80 pb-2">
          <div className="flex items-center gap-1.5">
            {monthlyStats.netMonth >= 0 ? (
              <TrendingUp className="w-4 h-4 text-emerald-400" />
            ) : (
              <TrendingDown className="w-4 h-4 text-rose-400" />
            )}
            <span className="text-[11px] font-black text-white uppercase tracking-wider">
              Sistema Mensal
            </span>
          </div>
          {monthlyStats.monthItems.length > 0 && (
            <button
              type="button"
              onClick={handleClearMonth}
              className="text-[9px] text-neutral-400 hover:text-rose-400 flex items-center gap-1 cursor-pointer transition-colors"
              title="Zerar registros deste mês"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Limpar Mês</span>
            </button>
          )}
        </div>

        {/* Cards Resumo do Mês */}
        <div className="grid grid-cols-3 gap-1.5 text-center">
          <div className="p-2 rounded-xl bg-emerald-950/40 border border-emerald-500/30">
            <span className="text-[8.5px] text-emerald-400 font-bold uppercase block">Ganhos Mês</span>
            <span className="text-xs font-black text-emerald-300">+{fmtMoney(monthlyStats.totalGain)}</span>
          </div>
          <div className="p-2 rounded-xl bg-rose-950/40 border border-rose-500/30">
            <span className="text-[8.5px] text-rose-400 font-bold uppercase block">Perdas Mês</span>
            <span className="text-xs font-black text-rose-300">-{fmtMoney(monthlyStats.totalLoss)}</span>
          </div>
          <div className="p-2 rounded-xl bg-cyan-950/40 border border-cyan-500/30">
            <span className="text-[8.5px] text-cyan-400 font-bold uppercase block">Líquido Mês</span>
            <span className={`text-xs font-black ${monthlyStats.netMonth >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
              {monthlyStats.netMonth >= 0 ? '+' : ''}
              {fmtMoney(monthlyStats.netMonth)}
            </span>
          </div>
        </div>

        {/* Banca Atual Projetada */}
        <div className="px-3 py-2 rounded-xl bg-black/50 border border-neutral-800/90 flex items-center justify-between text-[10.5px]">
          <span className="text-neutral-400">Banca Atual:</span>
          <div className="flex items-center gap-2">
            <span className="font-black text-white">{fmtMoney(monthlyStats.currentBank)}</span>
            <span
              className={`text-[9.5px] font-bold px-1.5 py-0.2 rounded ${
                monthlyStats.roiPercent >= 0
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-rose-500/20 text-rose-300'
              }`}
            >
              {monthlyStats.roiPercent >= 0 ? '+' : ''}
              {monthlyStats.roiPercent.toFixed(1)}%
            </span>
          </div>
        </div>

        {/* Lista de Registros do Mês */}
        {monthlyStats.monthItems.length === 0 ? (
          <div className="py-3 text-center text-[10px] text-neutral-500">
            Nenhum dia registrado neste mês ainda. Use os botões acima para registrar Meta, Stop ou Alavancagem.
          </div>
        ) : (
          <div className="max-h-40 overflow-y-auto custom-scrollbar space-y-1.5 pr-0.5">
            {monthlyStats.monthItems.map((item) => (
              <div
                key={item.id}
                className="px-2.5 py-1.5 rounded-xl bg-black/45 border border-neutral-800/80 flex items-center justify-between gap-2 text-[10px]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        item.amount >= 0 ? 'bg-emerald-400' : 'bg-rose-400'
                      }`}
                    />
                    <span className="font-bold text-white truncate">{item.detail}</span>
                  </div>
                  <span className="text-[8.5px] text-neutral-500 block pl-3">{item.dateStr}</span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className={`font-black font-mono ${item.amount >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {item.amount >= 0 ? '+' : ''}
                    {fmtMoney(item.amount)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteEntry(item.id)}
                    className="text-neutral-500 hover:text-rose-400 transition-colors cursor-pointer"
                    title="Remover registro"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

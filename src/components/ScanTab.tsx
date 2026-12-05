import React, { useEffect, useMemo, useState } from 'react';
import {
  Crosshair,
  TrendingUp,
  TrendingDown,
  ArrowUp,
  ArrowDown,
  Target,
  Activity,
  Flame,
} from 'lucide-react';
import { Asset, Candle, TimeFrame } from '../types/trading';
import { getBybitPair, marketDataManager } from '../services/marketData';

interface ScanTabProps {
  asset: Asset;
  timeframe: TimeFrame;
  candles: Candle[];
  currentPrice: number;
  resistance: number;
  support: number;
  distTopoPips: number;
  distFundoPips: number;
  decimals: number;
}

export const ScanTab: React.FC<ScanTabProps> = ({
  asset,
  timeframe,
  candles,
  currentPrice,
  resistance,
  support,
  distTopoPips,
  distFundoPips,
  decimals,
}) => {
  const [liveDailyStats, setLiveDailyStats] = useState<{ high: number; low: number } | null>(null);

  // Busca Máxima e Mínima real do dia (24h/D1) para Cripto via Bybit e Forex via D1/sessão
  useEffect(() => {
    let cancelled = false;
    const fetchDaily = async () => {
      if (asset.category === 'CRYPTO') {
        try {
          const pair = getBybitPair(asset.symbol);
          const res = await fetch(`https://api.bybit.com/v5/market/tickers?category=spot&symbol=${pair}`);
          if (res.ok) {
            const json = await res.json();
            const item = json?.result?.list?.[0];
            if (item && !cancelled) {
              const h = parseFloat(item.highPrice24h);
              const l = parseFloat(item.lowPrice24h);
              if (Number.isFinite(h) && Number.isFinite(l) && h > 0 && l > 0) {
                setLiveDailyStats({ high: h, low: l });
                return;
              }
            }
          }
        } catch { }
      }
      if (!cancelled) setLiveDailyStats(null);
    };

    fetchDaily();
    const timer = setInterval(fetchDaily, 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [asset.symbol, asset.category]);

  const scanMetrics = useMemo(() => {
    const pipMultiplier = asset.category === 'CRYPTO' ? 1 : (asset.symbol.includes('JPY') ? 100 : 10000);

    // 1. Máxima e Mínima do Dia
    let dayHigh = liveDailyStats?.high ?? -Infinity;
    let dayLow = liveDailyStats?.low ?? Infinity;

    if (!liveDailyStats) {
      const d1Candles = marketDataManager.getCandlesForAsset(asset.symbol, 'D1');
      if (d1Candles && d1Candles.length > 0) {
        const todayCandle = d1Candles[d1Candles.length - 1];
        dayHigh = Math.max(dayHigh, todayCandle.high);
        dayLow = Math.min(dayLow, todayCandle.low);
      }
      if (candles && candles.length > 0) {
        const startOfDaySec = Math.floor(new Date().setHours(0, 0, 0, 0) / 1000);
        const todaySlice = candles.filter((c) => !c.time || c.time >= startOfDaySec);
        const list = todaySlice.length > 0 ? todaySlice : candles;
        for (const c of list) {
          if (c.high > dayHigh) dayHigh = c.high;
          if (c.low < dayLow) dayLow = c.low;
        }
      }
    }

    if (!Number.isFinite(dayHigh) || dayHigh <= 0) dayHigh = Math.max(resistance, currentPrice);
    if (!Number.isFinite(dayLow) || dayLow <= 0 || dayLow === Infinity) dayLow = Math.min(support, currentPrice);

    dayHigh = Math.max(dayHigh, currentPrice);
    dayLow = Math.min(dayLow, currentPrice);

    const distDayHighPips = Math.abs((dayHigh - currentPrice) * pipMultiplier);
    const distDayLowPips = Math.abs((currentPrice - dayLow) * pipMultiplier);

    // 2. Posição da Cotação entre Suporte e Resistência (0% = Fundo, 100% = Topo)
    const srSpan = Math.max(0.00001, resistance - support);
    const srPercent = Math.max(0, Math.min(100, Math.round(((currentPrice - support) / srSpan) * 100)));

    const isNearResistance = srPercent >= 78;
    const isNearSupport = srPercent <= 22;

    // 3. Zonas de Retração para Entradas de VENDA (PUT) e COMPRA (CALL)
    // Baseado no range S/R + Fibonacci institucional (61.8%, 78.6%, 100%)
    const sellRetraction618 = support + srSpan * 0.618;
    const sellRetraction786 = support + srSpan * 0.786;
    const sellRetraction100 = resistance;

    const buyRetraction618 = resistance - srSpan * 0.618;
    const buyRetraction786 = resistance - srSpan * 0.786;
    const buyRetraction100 = support;

    const inSellZone = currentPrice >= sellRetraction618;
    const inBuyZone = currentPrice <= buyRetraction618;

    return {
      dayHigh,
      dayLow,
      distDayHighPips,
      distDayLowPips,
      srPercent,
      isNearResistance,
      isNearSupport,
      sellRetraction618,
      sellRetraction786,
      sellRetraction100,
      buyRetraction618,
      buyRetraction786,
      buyRetraction100,
      inSellZone,
      inBuyZone,
    };
  }, [asset, candles, currentPrice, resistance, support, liveDailyStats]);

  return (
    <div className="space-y-3 font-mono text-xs">
      {/* HEADER DO SCAN + COTAÇÃO ATUAL EM DESTAQUE */}
      <div className="p-3 rounded-2xl bg-gradient-to-r from-[#0a1426] via-[#070d18] to-black border-2 border-cyan-500/50 shadow-[0_0_20px_rgba(6,182,212,0.2)] flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-cyan-500/20 border border-cyan-400/60 flex items-center justify-center text-cyan-300 shadow-[0_0_12px_rgba(6,182,212,0.35)]">
            <Crosshair className="w-5 h-5 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-black text-white tracking-wider uppercase">SCAN AO VIVO</span>
              <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 text-[9px] font-black border border-cyan-500/40">
                {asset.symbol} • {timeframe}
              </span>
            </div>
            <span className="text-[9.5px] font-bold block mt-0.5">
              {scanMetrics.isNearResistance ? (
                <span className="text-rose-400 animate-pulse">🔥 PRÓXIMO DA RESISTÊNCIA</span>
              ) : scanMetrics.isNearSupport ? (
                <span className="text-emerald-400 animate-pulse">🔥 PRÓXIMO DO SUPORTE</span>
              ) : (
                <span className="text-neutral-400">Monitorando Zonas de Toque</span>
              )}
            </span>
          </div>
        </div>

        <div className="text-right">
          <span className="text-[8.5px] text-neutral-400 uppercase block font-bold">Cotação Atual</span>
          <span className="text-lg font-black text-cyan-300 tracking-wider drop-shadow-[0_0_8px_rgba(6,182,212,0.5)]">
            {currentPrice.toFixed(decimals)}
          </span>
        </div>
      </div>

      {/* 1. COTAÇÃO PRÓXIMA DO SUPORTE E RESISTÊNCIA */}
      <div className="p-3 rounded-2xl bg-neutral-950/90 border border-neutral-800 space-y-2.5 shadow-xl">
        <div className="flex items-center justify-between border-b border-neutral-800 pb-1.5">
          <span className="text-[10.5px] font-black text-white uppercase tracking-wider flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-cyan-400" />
            <span>SUPORTE & RESISTÊNCIA PRÓXIMOS</span>
          </span>
          <span className="text-[9px] font-bold text-cyan-300 bg-cyan-950/60 px-2 py-0.5 rounded border border-cyan-500/30">
            Posição: {scanMetrics.srPercent}%
          </span>
        </div>

        {/* Barra Visual de Proximidade */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[9px] font-bold">
            <span className="text-emerald-400">SUPORTE (0%)</span>
            <span className="text-rose-400">RESISTÊNCIA (100%)</span>
          </div>
          <div className="relative w-full h-2.5 bg-neutral-900 rounded-full border border-neutral-800 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-emerald-500 via-cyan-400 to-rose-500 transition-all duration-300"
              style={{ width: `${scanMetrics.srPercent}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {/* RESISTÊNCIA */}
          <div
            className={`p-2.5 rounded-xl border-2 transition-all ${
              scanMetrics.isNearResistance
                ? 'bg-rose-950/70 border-rose-400 shadow-[0_0_18px_rgba(244,63,94,0.4)]'
                : 'bg-rose-950/30 border-rose-500/50'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[9.5px] font-black text-rose-300 uppercase">🔴 Resistência</span>
              {scanMetrics.isNearResistance && (
                <span className="w-2 h-2 rounded-full bg-rose-400 animate-ping" />
              )}
            </div>
            <div className="text-base font-black text-white mt-1">
              {resistance.toFixed(decimals)}
            </div>
            <div className="text-[9.5px] text-rose-300 font-bold mt-0.5">
              +{distTopoPips.toFixed(1)} pips acima
            </div>
          </div>

          {/* SUPORTE */}
          <div
            className={`p-2.5 rounded-xl border-2 transition-all ${
              scanMetrics.isNearSupport
                ? 'bg-emerald-950/70 border-emerald-400 shadow-[0_0_18px_rgba(16,185,129,0.4)]'
                : 'bg-emerald-950/30 border-emerald-500/50'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[9.5px] font-black text-emerald-300 uppercase">🟢 Suporte</span>
              {scanMetrics.isNearSupport && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
              )}
            </div>
            <div className="text-base font-black text-white mt-1">
              {support.toFixed(decimals)}
            </div>
            <div className="text-[9.5px] text-emerald-300 font-bold mt-0.5">
              -{distFundoPips.toFixed(1)} pips abaixo
            </div>
          </div>
        </div>
      </div>

      {/* 2. MÁXIMA E MÍNIMA DO DIA */}
      <div className="p-3 rounded-2xl bg-neutral-950/90 border border-amber-500/40 space-y-2 shadow-xl">
        <div className="flex items-center justify-between border-b border-neutral-800 pb-1.5">
          <span className="text-[10.5px] font-black text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-amber-400" />
            <span>MÁXIMA E MÍNIMA DO DIA</span>
          </span>
          <span className="text-[9px] font-bold text-neutral-400">24h / Diário</span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="p-2.5 rounded-xl bg-gradient-to-b from-amber-950/40 to-black border border-amber-500/40">
            <div className="flex items-center gap-1 text-[9.5px] font-black text-amber-300 uppercase">
              <ArrowUp className="w-3.5 h-3.5 text-amber-400" />
              <span>Máxima do Dia</span>
            </div>
            <div className="text-base font-black text-white mt-1">
              {scanMetrics.dayHigh.toFixed(decimals)}
            </div>
            <div className="text-[9px] text-neutral-400 mt-0.5">
              Dist: <strong className="text-amber-300">{scanMetrics.distDayHighPips.toFixed(1)} p</strong>
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-gradient-to-b from-cyan-950/40 to-black border border-cyan-500/40">
            <div className="flex items-center gap-1 text-[9.5px] font-black text-cyan-300 uppercase">
              <ArrowDown className="w-3.5 h-3.5 text-cyan-400" />
              <span>Mínima do Dia</span>
            </div>
            <div className="text-base font-black text-white mt-1">
              {scanMetrics.dayLow.toFixed(decimals)}
            </div>
            <div className="text-[9px] text-neutral-400 mt-0.5">
              Dist: <strong className="text-cyan-300">{scanMetrics.distDayLowPips.toFixed(1)} p</strong>
            </div>
          </div>
        </div>
      </div>

      {/* 3. RETRAÇÃO PARA ENTRADAS DE VENDA (PUT) — BEM DESTACADO */}
      <div
        className={`p-3.5 rounded-2xl border-2 space-y-2.5 shadow-xl transition-all ${
          scanMetrics.inSellZone
            ? 'bg-gradient-to-br from-rose-950/90 via-[#240911] to-black border-rose-400 shadow-[0_0_25px_rgba(244,63,94,0.4)]'
            : 'bg-gradient-to-br from-rose-950/40 via-[#15080d] to-black border-rose-500/60'
        }`}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <TrendingDown className="w-4 h-4 text-rose-400" />
            <span className="text-[11px] font-black text-rose-300 uppercase tracking-wider">
              RETRAÇÃO P/ ENTRADA DE VENDA (PUT)
            </span>
          </div>
          {scanMetrics.inSellZone && (
            <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[9px] font-black animate-pulse shadow-[0_0_10px_rgba(244,63,94,0.8)]">
              NA ZONA!
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1.5 text-center">
          <div className="p-2 rounded-xl bg-black/60 border border-rose-500/40">
            <span className="text-[8.5px] text-rose-300/90 font-bold block">ALVO 61.8%</span>
            <span className="text-xs font-black text-white block mt-0.5">
              {scanMetrics.sellRetraction618.toFixed(decimals)}
            </span>
          </div>
          <div className="p-2 rounded-xl bg-rose-950/60 border border-rose-400/70 shadow-[0_0_10px_rgba(244,63,94,0.2)]">
            <span className="text-[8.5px] text-rose-200 font-black block">FORTE 78.6%</span>
            <span className="text-xs font-black text-rose-300 block mt-0.5">
              {scanMetrics.sellRetraction786.toFixed(decimals)}
            </span>
          </div>
          <div className="p-2 rounded-xl bg-black/60 border border-rose-500/40">
            <span className="text-[8.5px] text-rose-300/90 font-bold block">TOPO 100%</span>
            <span className="text-xs font-black text-white block mt-0.5">
              {scanMetrics.sellRetraction100.toFixed(decimals)}
            </span>
          </div>
        </div>
      </div>

      {/* 4. RETRAÇÃO PARA ENTRADAS DE COMPRA (CALL) — BEM DESTACADO */}
      <div
        className={`p-3.5 rounded-2xl border-2 space-y-2.5 shadow-xl transition-all ${
          scanMetrics.inBuyZone
            ? 'bg-gradient-to-br from-emerald-950/90 via-[#072116] to-black border-emerald-400 shadow-[0_0_25px_rgba(16,185,129,0.4)]'
            : 'bg-gradient-to-br from-emerald-950/40 via-[#071510] to-black border-emerald-500/60'
        }`}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            <span className="text-[11px] font-black text-emerald-300 uppercase tracking-wider">
              RETRAÇÃO P/ ENTRADA DE COMPRA (CALL)
            </span>
          </div>
          {scanMetrics.inBuyZone && (
            <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-neutral-950 text-[9px] font-black animate-pulse shadow-[0_0_10px_rgba(16,185,129,0.8)]">
              NA ZONA!
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1.5 text-center">
          <div className="p-2 rounded-xl bg-black/60 border border-emerald-500/40">
            <span className="text-[8.5px] text-emerald-300/90 font-bold block">ALVO 61.8%</span>
            <span className="text-xs font-black text-white block mt-0.5">
              {scanMetrics.buyRetraction618.toFixed(decimals)}
            </span>
          </div>
          <div className="p-2 rounded-xl bg-emerald-950/60 border border-emerald-400/70 shadow-[0_0_10px_rgba(16,185,129,0.2)]">
            <span className="text-[8.5px] text-emerald-200 font-black block">FORTE 78.6%</span>
            <span className="text-xs font-black text-emerald-300 block mt-0.5">
              {scanMetrics.buyRetraction786.toFixed(decimals)}
            </span>
          </div>
          <div className="p-2 rounded-xl bg-black/60 border border-emerald-500/40">
            <span className="text-[8.5px] text-emerald-300/90 font-bold block">FUNDO 100%</span>
            <span className="text-xs font-black text-white block mt-0.5">
              {scanMetrics.buyRetraction100.toFixed(decimals)}
            </span>
          </div>
        </div>
      </div>

      {/* Dica Rápida de Leitura */}
      <div className="px-3 py-2 rounded-xl bg-black/50 border border-neutral-800/80 flex items-center gap-2 text-[9.5px] text-neutral-400">
        <Target className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
        <span>
          Aguarde a vela esticar até as zonas de <strong className="text-white">78.6%</strong> ou <strong className="text-white">100%</strong> para entradas de retração com maior precisão.
        </span>
      </div>
    </div>
  );
};

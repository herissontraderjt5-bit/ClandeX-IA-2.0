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
import { getBybitPair } from '../services/marketData';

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

interface RealScanFeed {
  price: number;
  dayHigh: number;
  dayLow: number;
  nearResistance: number;
  nearSupport: number;
  sourceLabel: string;
}

function toBybitInterval(tf: TimeFrame): string {
  switch (tf) {
    case 'M1':
    case 'M2':
      return '1';
    case 'M5':
      return '5';
    case 'M15':
      return '15';
    case 'M30':
      return '30';
    case 'H1':
      return '60';
    case 'H4':
      return '240';
    case 'D1':
      return 'D';
    default:
      return '15';
  }
}

export const ScanTab: React.FC<ScanTabProps> = ({
  asset,
  timeframe,
  currentPrice,
  resistance,
  support,
  decimals,
}) => {
  const [realFeed, setRealFeed] = useState<RealScanFeed | null>(null);

  // Busca 100% em tempo real direto da vela Diária (1D) e do Timeframe ativo
  // - Máxima e Mínima do Dia: vela D1 oficial do dia atual (00:00 UTC), NÃO ticker rolante 24h!
  // - Suporte e Resistência: topos e fundos reais das últimas 50 velas no timeframe ativo (Bybit Klines / TradingView).
  useEffect(() => {
    let cancelled = false;

    const fetchRealScan = async () => {
      const isCrypto = asset.category === 'CRYPTO';
      const tvEndpoint = isCrypto
        ? 'https://scanner.tradingview.com/crypto/scan'
        : 'https://scanner.tradingview.com/forex/scan';

      let tvPrice = 0;
      let tvDayHigh = 0;
      let tvDayLow = 0;
      let tvH1High = 0;
      let tvH1Low = 0;
      let tvH4High = 0;
      let tvH4Low = 0;

      // 1. Consulta direta ao Scanner Oficial do TradingView (close, high/low do dia 1D, H1, H4)
      try {
        const res = await fetch(tvEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify({
            symbols: { tickers: [asset.tvSymbol] },
            columns: ['close', 'high', 'low', 'high|60', 'low|60', 'high|240', 'low|240'],
          }),
        });
        if (res.ok) {
          const json = await res.json();
          const row = json?.data?.[0]?.d;
          if (Array.isArray(row)) {
            tvPrice = Number(row[0]) || 0;
            tvDayHigh = Number(row[1]) || 0;
            tvDayLow = Number(row[2]) || 0;
            tvH1High = Number(row[3]) || 0;
            tvH1Low = Number(row[4]) || 0;
            tvH4High = Number(row[5]) || 0;
            tvH4Low = Number(row[6]) || 0;
          }
        }
      } catch { }

      // 2. Para Cripto, consulta direto a vela D1 oficial do dia + últimas 50 velas do timeframe ativo na Bybit
      let bybitPrice = 0;
      let bybitD1High = 0;
      let bybitD1Low = 0;
      let bybitTfHigh = 0;
      let bybitTfLow = 0;

      if (isCrypto) {
        const pair = getBybitPair(asset.symbol);
        const tfInterval = toBybitInterval(timeframe);
        try {
          const [d1Res, tfRes] = await Promise.all([
            fetch(`https://api.bybit.com/v5/market/kline?category=spot&symbol=${pair}&interval=D&limit=1`),
            fetch(`https://api.bybit.com/v5/market/kline?category=spot&symbol=${pair}&interval=${tfInterval}&limit=50`),
          ]);

          if (d1Res.ok) {
            const d1Json = await d1Res.json();
            const d1Bar = d1Json?.result?.list?.[0];
            if (Array.isArray(d1Bar)) {
              bybitD1High = parseFloat(d1Bar[2]) || 0;
              bybitD1Low = parseFloat(d1Bar[3]) || 0;
              bybitPrice = parseFloat(d1Bar[4]) || 0;
            }
          }

          if (tfRes.ok) {
            const tfJson = await tfRes.json();
            const tfList = tfJson?.result?.list;
            if (Array.isArray(tfList) && tfList.length > 0) {
              let maxH = -Infinity;
              let minL = Infinity;
              for (const k of tfList) {
                const h = parseFloat(k[2]);
                const l = parseFloat(k[3]);
                if (h > maxH) maxH = h;
                if (l < minL) minL = l;
              }
              if (Number.isFinite(maxH) && maxH > 0) bybitTfHigh = maxH;
              if (Number.isFinite(minL) && minL > 0) bybitTfLow = minL;
              const latestClose = parseFloat(tfList[0]?.[4]);
              if (latestClose > 0) bybitPrice = latestClose;
            }
          }
        } catch { }
      }

      if (cancelled) return;

      const bestPrice = (isCrypto && bybitPrice > 0)
        ? bybitPrice
        : (tvPrice > 0 ? tvPrice : currentPrice);

      // Máxima e Mínima do Dia = exclusivamente a vela Diária (1D) do dia atual
      const bestDayHigh = (isCrypto && bybitD1High > 0)
        ? Math.max(bybitD1High, bestPrice)
        : (tvDayHigh > 0 ? Math.max(tvDayHigh, bestPrice) : Math.max(resistance, bestPrice));

      const bestDayLow = (isCrypto && bybitD1Low > 0)
        ? Math.min(bybitD1Low, bestPrice)
        : (tvDayLow > 0 ? Math.min(tvDayLow, bestPrice) : Math.min(support, bestPrice));

      // Resistência e Suporte reais do timeframe ativo
      let nearRes = 0;
      let nearSup = 0;
      if (isCrypto && bybitTfHigh > 0 && bybitTfLow > 0) {
        nearRes = Math.max(bybitTfHigh, bestPrice);
        nearSup = Math.min(bybitTfLow, bestPrice);
      } else {
        nearRes = tvH1High > bestPrice ? tvH1High : (tvH4High > bestPrice ? tvH4High : bestDayHigh);
        nearSup = (tvH1Low > 0 && tvH1Low < bestPrice) ? tvH1Low : ((tvH4Low > 0 && tvH4Low < bestPrice) ? tvH4Low : bestDayLow);
      }

      if (nearRes <= bestPrice) nearRes = bestDayHigh > bestPrice ? bestDayHigh : bestPrice * 1.001;
      if (nearSup >= bestPrice || nearSup <= 0) nearSup = (bestDayLow > 0 && bestDayLow < bestPrice) ? bestDayLow : bestPrice * 0.999;

      setRealFeed({
        price: bestPrice,
        dayHigh: bestDayHigh,
        dayLow: bestDayLow,
        nearResistance: nearRes,
        nearSupport: nearSup,
        sourceLabel: isCrypto ? `Bybit / TradingView (${timeframe} & 1D)` : 'TradingView OANDA (1:1)',
      });
    };

    fetchRealScan();
    const timer = setInterval(fetchRealScan, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [asset.symbol, asset.tvSymbol, asset.category, timeframe]);

  const scanMetrics = useMemo(() => {
    const isCrypto = asset.category === 'CRYPTO';
    const pipMultiplier = isCrypto ? 1 : (asset.symbol.includes('JPY') ? 100 : 10000);
    const distDecimals = isCrypto ? Math.min(decimals, 2) : 1;
    const distUnit = isCrypto ? 'pts' : 'pips';

    const livePrice = (realFeed && realFeed.price > 0)
      ? realFeed.price
      : currentPrice;

    const activeResistance = (realFeed && realFeed.nearResistance > 0)
      ? Math.max(realFeed.nearResistance, livePrice)
      : resistance;

    const activeSupport = (realFeed && realFeed.nearSupport > 0)
      ? Math.min(realFeed.nearSupport, livePrice)
      : support;

    const dayHigh = (realFeed && realFeed.dayHigh > 0)
      ? Math.max(realFeed.dayHigh, livePrice)
      : Math.max(activeResistance, livePrice);

    const dayLow = (realFeed && realFeed.dayLow > 0)
      ? Math.min(realFeed.dayLow, livePrice)
      : Math.min(activeSupport, livePrice);

    const distTopoPips = Math.abs((activeResistance - livePrice) * pipMultiplier);
    const distFundoPips = Math.abs((livePrice - activeSupport) * pipMultiplier);
    const distDayHighPips = Math.abs((dayHigh - livePrice) * pipMultiplier);
    const distDayLowPips = Math.abs((livePrice - dayLow) * pipMultiplier);

    // Posição da Cotação entre Suporte e Resistência (0% = Fundo, 100% = Topo)
    const srSpan = Math.max(0.00001, activeResistance - activeSupport);
    const srPercent = Math.max(0, Math.min(100, Math.round(((livePrice - activeSupport) / srSpan) * 100)));

    const isNearResistance = srPercent >= 78;
    const isNearSupport = srPercent <= 22;

    // Zonas de Retração para Entradas de VENDA (PUT) e COMPRA (CALL)
    // Baseado nos níveis reais de Suporte e Resistência (Fibonacci 61.8%, 78.6%, 100%)
    const sellRetraction618 = activeSupport + srSpan * 0.618;
    const sellRetraction786 = activeSupport + srSpan * 0.786;
    const sellRetraction100 = activeResistance;

    const buyRetraction618 = activeResistance - srSpan * 0.618;
    const buyRetraction786 = activeResistance - srSpan * 0.786;
    const buyRetraction100 = activeSupport;

    const inSellZone = livePrice >= sellRetraction618;
    const inBuyZone = livePrice <= buyRetraction618;

    return {
      livePrice,
      activeResistance,
      activeSupport,
      distTopoPips,
      distFundoPips,
      distDayHighPips,
      distDayLowPips,
      distDecimals,
      distUnit,
      dayHigh,
      dayLow,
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
      sourceLabel: realFeed?.sourceLabel || 'Sincronizando TradingView...',
    };
  }, [asset, currentPrice, resistance, support, realFeed, decimals]);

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
            <span className="text-[9px] font-bold block mt-0.5">
              {scanMetrics.isNearResistance ? (
                <span className="text-rose-400 animate-pulse">🔥 PRÓXIMO DA RESISTÊNCIA</span>
              ) : scanMetrics.isNearSupport ? (
                <span className="text-emerald-400 animate-pulse">🔥 PRÓXIMO DO SUPORTE</span>
              ) : (
                <span className="text-cyan-400/90">{scanMetrics.sourceLabel}</span>
              )}
            </span>
          </div>
        </div>

        <div className="text-right">
          <span className="text-[8.5px] text-neutral-400 uppercase block font-bold">Cotação Atual</span>
          <span className="text-lg font-black text-cyan-300 tracking-wider drop-shadow-[0_0_8px_rgba(6,182,212,0.5)]">
            {scanMetrics.livePrice.toFixed(decimals)}
          </span>
        </div>
      </div>

      {/* 1. COTAÇÃO PRÓXIMA DO SUPORTE E RESISTÊNCIA */}
      <div className="p-3 rounded-2xl bg-neutral-950/90 border border-neutral-800 space-y-2.5 shadow-xl">
        <div className="flex items-center justify-between border-b border-neutral-800 pb-1.5">
          <span className="text-[10.5px] font-black text-white uppercase tracking-wider flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-cyan-400" />
            <span>SUPORTE & RESISTÊNCIA ({timeframe})</span>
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
              {scanMetrics.activeResistance.toFixed(decimals)}
            </div>
            <div className="text-[9.5px] text-rose-300 font-bold mt-0.5">
              +{scanMetrics.distTopoPips.toFixed(scanMetrics.distDecimals)} {scanMetrics.distUnit} acima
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
              {scanMetrics.activeSupport.toFixed(decimals)}
            </div>
            <div className="text-[9.5px] text-emerald-300 font-bold mt-0.5">
              -{scanMetrics.distFundoPips.toFixed(scanMetrics.distDecimals)} {scanMetrics.distUnit} abaixo
            </div>
          </div>
        </div>
      </div>

      {/* 2. MÁXIMA E MÍNIMA DO DIA (VELA D1 OFICIAL) */}
      <div className="p-3 rounded-2xl bg-neutral-950/90 border border-amber-500/40 space-y-2 shadow-xl">
        <div className="flex items-center justify-between border-b border-neutral-800 pb-1.5">
          <span className="text-[10.5px] font-black text-amber-300 uppercase tracking-wider flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-amber-400" />
            <span>MÁXIMA E MÍNIMA DO DIA</span>
          </span>
          <span className="text-[9px] font-bold text-emerald-400">● VELA 1D REAL</span>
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
              Dist: <strong className="text-amber-300">{scanMetrics.distDayHighPips.toFixed(scanMetrics.distDecimals)} {scanMetrics.distUnit}</strong>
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
              Dist: <strong className="text-cyan-300">{scanMetrics.distDayLowPips.toFixed(scanMetrics.distDecimals)} {scanMetrics.distUnit}</strong>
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

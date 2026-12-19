// ===================== utils.js =====================
window.EF = window.EF || {};

EF.utils = (function () {

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function fmtCurrency(v, currency) {
    currency = currency || 'USD';
    const n = Number(v) || 0;
    const sign = n > 0 ? '+' : '';
    try {
      return sign + new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(n);
    } catch (e) {
      return sign + n.toFixed(2) + ' ' + currency;
    }
  }

  function fmtNum(v, digits) {
    digits = digits === undefined ? 2 : digits;
    const n = Number(v);
    if (Number.isNaN(n)) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(digits);
  }

  function fmtDate(d) {
    return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  function fmtDateTime(d) {
    return new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function fmtTime(d) {
    return new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }

  // Détection de session à partir de l'heure UTC de l'entrée (approximation classique)
  function detectSession(dateStr) {
    if (!dateStr) return 'Hors session';
    const h = new Date(dateStr).getUTCHours();
    if (h >= 0 && h < 7) return 'Asie';
    if (h >= 7 && h < 13) return 'Londres';
    if (h >= 13 && h < 21) return 'New York';
    return 'Hors session';
  }

  function dayOfWeekLabel(dateStr) {
    return new Date(dateStr).toLocaleDateString('fr-FR', { weekday: 'long' });
  }

  // Calcule RR, % et durée à partir des champs bruts d'un trade si possible
  function computeTradeDerived(t) {
    const out = { ...t };
    if (t.entryTime && t.exitTime) {
      const mins = Math.round((new Date(t.exitTime) - new Date(t.entryTime)) / 60000);
      out.durationMinutes = mins >= 0 ? mins : null;
    } else {
      out.durationMinutes = null;
    }
    if ((t.rr === '' || t.rr === null || t.rr === undefined) && t.entryPrice && t.sl && t.exitPrice) {
      const entry = Number(t.entryPrice), sl = Number(t.sl), exit = Number(t.exitPrice);
      const risk = Math.abs(entry - sl);
      // Si le risque est quasi nul (SL resté collé au prix d'entrée, ex : trailing
      // stop remonté juste avant la clôture), le RR calculé exploserait de façon
      // irréaliste (ex: 80R) et fausserait toutes les moyennes. On ignore ces cas
      // plutôt que d'afficher un chiffre trompeur.
      const minMeaningfulRisk = entry * 0.0003; // 0.03% du prix, seuil de bon sens
      if (risk > minMeaningfulRisk) {
        const dirMult = t.direction === 'Sell' ? -1 : 1;
        const profitDist = (exit - entry) * dirMult;
        out.rr = +(profitDist / risk).toFixed(2);
      }
    }
    return out;
  }

  function groupBy(arr, keyFn) {
    const map = {};
    arr.forEach(item => {
      const k = keyFn(item);
      if (!map[k]) map[k] = [];
      map[k].push(item);
    });
    return map;
  }

  function sum(arr, fn) { return arr.reduce((s, x) => s + (Number(fn(x)) || 0), 0); }

  function resultOf(t) {
    const pnl = Number(t.pnl) || 0;
    if (pnl > 0) return 'win';
    if (pnl < 0) return 'loss';
    return 'be';
  }

  // ---------- moteur de statistiques ----------
  function computeStats(trades, account) {
    const n = trades.length;
    const wins = trades.filter(t => resultOf(t) === 'win');
    const losses = trades.filter(t => resultOf(t) === 'loss');
    const bes = trades.filter(t => resultOf(t) === 'be');
    const totalProfit = sum(trades, t => t.pnl);
    const grossWin = sum(wins, t => t.pnl);
    const grossLoss = Math.abs(sum(losses, t => t.pnl));
    const profitFactor = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0);
    const avgWin = wins.length ? grossWin / wins.length : 0;
    const avgLoss = losses.length ? -grossLoss / losses.length : 0;
    const winRate = n ? wins.length / n * 100 : 0;
    const lossRate = n ? losses.length / n * 100 : 0;
    const beRate = n ? bes.length / n * 100 : 0;
    const expectancy = n ? totalProfit / n : 0;

    const rrVals = trades.filter(t => t.rr !== null && t.rr !== undefined && t.rr !== '' && !Number.isNaN(Number(t.rr))).map(t => Number(t.rr));
    const avgRR = rrVals.length ? rrVals.reduce((a, b) => a + b, 0) / rrVals.length : 0;
    const maxRR = rrVals.length ? Math.max(...rrVals) : 0;
    const minRR = rrVals.length ? Math.min(...rrVals) : 0;

    const biggestWin = wins.length ? Math.max(...wins.map(t => Number(t.pnl))) : 0;
    const biggestLoss = losses.length ? Math.min(...losses.map(t => Number(t.pnl))) : 0;

    // séries (courante + records), triées chronologiquement
    const sorted = [...trades].sort((a, b) => new Date(a.entryTime) - new Date(b.entryTime));
    let curStreak = 0, curType = null, bestWinStreak = 0, bestLossStreak = 0, runW = 0, runL = 0;
    sorted.forEach(t => {
      const r = resultOf(t);
      if (r === 'win') { runW++; runL = 0; bestWinStreak = Math.max(bestWinStreak, runW); }
      else if (r === 'loss') { runL++; runW = 0; bestLossStreak = Math.max(bestLossStreak, runL); }
      else { runW = 0; runL = 0; }
    });
    for (let i = sorted.length - 1; i >= 0; i--) {
      const r = resultOf(sorted[i]);
      if (r === 'be') break;
      if (curType === null) { curType = r; curStreak = 1; }
      else if (r === curType) curStreak++;
      else break;
    }

    // drawdown (sur la courbe de capital cumulée)
    let equity = account ? Number(account.capital) || 0 : 0;
    let peak = equity, maxDD = 0, curveEquity = [equity];
    sorted.forEach(t => {
      equity += Number(t.pnl) || 0;
      curveEquity.push(equity);
      peak = Math.max(peak, equity);
      const dd = peak > 0 ? (peak - equity) / peak * 100 : 0;
      maxDD = Math.max(maxDD, dd);
    });
    const currentDD = peak > 0 ? (peak - equity) / peak * 100 : 0;

    const avgDuration = (() => {
      const withDur = trades.filter(t => t.durationMinutes !== null && t.durationMinutes !== undefined);
      if (!withDur.length) return null;
      return sum(withDur, t => t.durationMinutes) / withDur.length;
    })();

    // regroupements
    function groupPerf(keyFn) {
      const g = groupBy(trades, keyFn);
      return Object.keys(g).map(k => ({
        key: k,
        n: g[k].length,
        pnl: sum(g[k], t => t.pnl),
        winRate: g[k].length ? g[k].filter(t => resultOf(t) === 'win').length / g[k].length * 100 : 0
      })).sort((a, b) => b.pnl - a.pnl);
    }

    const byAsset = groupPerf(t => t.asset || '—');
    const byStrategyRaw = groupPerf(t => t.strategyId || 'none');
    const bySession = groupPerf(t => t.session || detectSession(t.entryTime));
    const byDayOfWeek = groupPerf(t => dayOfWeekLabel(t.entryTime));
    const byHour = groupPerf(t => {
      const h = t.entryTime ? new Date(t.entryTime).getHours() : 0;
      return String(h).padStart(2, '0') + 'h';
    });
    const byDirection = groupPerf(t => t.direction === 'Sell' ? 'Sell' : 'Buy');

    function periodPnl(filterFn) { return sum(trades.filter(filterFn), t => t.pnl); }
    const now = new Date();
    const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
    const startOfWeek = new Date(now); const wd = (startOfWeek.getDay() + 6) % 7; startOfWeek.setDate(startOfWeek.getDate() - wd); startOfWeek.setHours(0, 0, 0, 0);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfYear = new Date(now.getFullYear(), 0, 1);

    const dailyPnl = periodPnl(t => new Date(t.entryTime) >= startOfDay);
    const weeklyPnl = periodPnl(t => new Date(t.entryTime) >= startOfWeek);
    const monthlyPnl = periodPnl(t => new Date(t.entryTime) >= startOfMonth);
    const yearlyPnl = periodPnl(t => new Date(t.entryTime) >= startOfYear);

    // performance mensuelle / annuelle (pour graphiques)
    const monthMap = {};
    sorted.forEach(t => {
      const d = new Date(t.entryTime);
      const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      monthMap[key] = (monthMap[key] || 0) + (Number(t.pnl) || 0);
    });
    const yearMap = {};
    sorted.forEach(t => {
      const key = String(new Date(t.entryTime).getFullYear());
      yearMap[key] = (yearMap[key] || 0) + (Number(t.pnl) || 0);
    });

    return {
      n, wins, losses, bes, totalProfit, grossWin, grossLoss, profitFactor,
      avgWin, avgLoss, winRate, lossRate, beRate, expectancy,
      avgRR, maxRR, minRR, biggestWin, biggestLoss,
      curStreak, curType, bestWinStreak, bestLossStreak,
      maxDD, currentDD, curveEquity, avgDuration,
      byAsset, byStrategyRaw, bySession, byDayOfWeek, byHour, byDirection,
      dailyPnl, weeklyPnl, monthlyPnl, yearlyPnl,
      monthMap, yearMap, sortedTrades: sorted
    };
  }

  function resolveStrategyName(strategyId, strategies) {
    if (!strategyId || strategyId === 'none') return 'Sans stratégie';
    const s = strategies.find(s => s.id === strategyId);
    return s ? s.name : 'Sans stratégie';
  }

  // Lit un fichier en détectant son encodage réel (les rapports MT5 sont
  // souvent en UTF-16 avec BOM, alors que FileReader/file.text() supposent
  // à tort de l'UTF-8 par défaut — ce qui corrompt silencieusement les dates).
  function readFileSmart(file) {
    return file.arrayBuffer().then(buf => {
      const bytes = new Uint8Array(buf);
      let encoding = 'utf-8', offset = 0;
      if (bytes[0] === 0xFF && bytes[1] === 0xFE) { encoding = 'utf-16le'; offset = 2; }
      else if (bytes[0] === 0xFE && bytes[1] === 0xFF) { encoding = 'utf-16be'; offset = 2; }
      else if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) { encoding = 'utf-8'; offset = 3; }
      else {
        // heuristique : beaucoup d'octets nuls en position impaire => UTF-16LE sans BOM
        const total = Math.min(400, bytes.length);
        let zeros = 0;
        for (let i = 1; i < total; i += 2) if (bytes[i] === 0) zeros++;
        if (zeros > total / 2 * 0.6) encoding = 'utf-16le';
      }
      try {
        return new TextDecoder(encoding).decode(bytes.slice(offset));
      } catch (e) {
        return new TextDecoder('utf-8').decode(bytes);
      }
    });
  }

  // ---------- CSV (export MT5) ----------
  function parseCSV(text) {
    const lines = text.split(/\r?\n/).filter(l => l.trim().length);
    if (!lines.length) return [];
    const splitLine = (line) => {
      const out = []; let cur = ''; let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"') { inQuotes = !inQuotes; }
        else if ((c === ',' || c === ';' || c === '\t') && !inQuotes) { out.push(cur.trim()); cur = ''; }
        else cur += c;
      }
      out.push(cur.trim());
      return out;
    };
    const headers = splitLine(lines[0]).map(h => h.toLowerCase());
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const cells = splitLine(lines[i]);
      if (cells.length < 2) continue;
      const row = {};
      headers.forEach((h, idx) => row[h] = cells[idx]);
      rows.push(row);
    }
    return rows;
  }

  // ---------- rapport HTML (export MT5 "Enregistrer un rapport") ----------
  function parseHTMLReport(text) {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    const headerKeywords = ['time', 'heure', 'date', 'symbol', 'symbole', 'type', 'profit', 'price', 'prix', 'volume', 'deal', 'order', 'ordre', 'ticket', 's/l', 't/p'];
    const rows = [];
    doc.querySelectorAll('table').forEach(table => {
      const trs = Array.from(table.querySelectorAll('tr'));
      let headers = null;
      trs.forEach(tr => {
        const cells = Array.from(tr.querySelectorAll('td,th')).map(c => c.textContent.trim());
        if (!cells.length) return;
        const lower = cells.map(c => c.toLowerCase());
        const matchCount = lower.filter(c => headerKeywords.some(k => c.includes(k))).length;
        if (matchCount >= 2) { headers = lower; return; }
        if (headers && cells.length === headers.length) {
          const nonEmpty = cells.filter(c => c).length;
          if (nonEmpty < 2) return;
          const row = {};
          headers.forEach((h, i) => row[h] = cells[i]);
          rows.push(row);
        }
      });
    });
    return rows;
  }

  // ---------- section "Positions" des rapports MT5 (source la plus fiable : 1 ligne = 1 trade complet) ----------
  function parseMT5PositionsToTrades(text, accountId) {
    try {
      const doc = new DOMParser().parseFromString(text, 'text/html');
      const trs = Array.from(doc.querySelectorAll('tr'));
      let startIdx = -1;
      for (let i = 0; i < trs.length; i++) {
        const t = trs[i].textContent.trim().toLowerCase();
        if (t === 'positions' || t === 'position') { startIdx = i; break; }
      }
      if (startIdx === -1) return [];
      const trades = [];
      for (let i = startIdx + 2; i < trs.length; i++) {
        const cells = Array.from(trs[i].querySelectorAll('td,th'))
          .filter(c => !c.classList.contains('hidden'))
          .map(c => c.textContent.trim());
        if (!cells.length) continue;
        if (!/^\d{4}\.\d{2}\.\d{2}/.test(cells[0])) break; // fin de la section
        if (cells.length < 13) continue;
        const [openTimeStr, ticket, symbol, type, volume, openPrice, sl, tp, closeTimeStr, closePrice, commission, swap, profit] = cells;
        const parseDate = (s) => {
          if (!s) return null;
          const d = new Date(s.replace(/^(\d{4})\.(\d{2})\.(\d{2})/, '$1-$2-$3'));
          return isNaN(d) ? null : d.toISOString();
        };
        const entryTime = parseDate(openTimeStr) || new Date().toISOString();
        const exitTime = parseDate(closeTimeStr);
        let trade = {
          id: uid(),
          externalId: ticket || null,
          accountId,
          asset: (symbol || 'INCONNU').toUpperCase(),
          assetClass: 'Forex',
          direction: (type || '').toLowerCase().includes('sell') ? 'Sell' : 'Buy',
          size: parseFloat(volume) || null,
          entryPrice: parseFloat(openPrice) || null,
          exitPrice: parseFloat(closePrice) || null,
          sl: parseFloat(sl) || null,
          tp: parseFloat(tp) || null,
          pnl: parseFloat(profit) || 0,
          commission: parseFloat(commission) || 0,
          swap: parseFloat(swap) || 0,
          rr: null,
          entryTime, exitTime,
          durationMinutes: null,
          strategyId: 'none',
          session: 'auto',
          tags: ['import-mt5'],
          notes: 'Importé automatiquement depuis MT5 (Positions).',
          emotion: 'Calme',
          planRespected: true,
          screenshotBefore: null,
          screenshotAfter: null,
          createdAt: new Date().toISOString()
        };
        trades.push(computeTradeDerived(trade));
      }
      return trades;
    } catch (e) {
      console.error('parseMT5PositionsToTrades error', e);
      return [];
    }
  }


  // =====================================================================
  //  IMPORT SIMPLIFIÉ : copier-coller MT5, Excel (.xlsx), détection auto
  // =====================================================================
  const DATE_RE = /^\d{4}[.\-\/]\d{2}[.\-\/]\d{2}/;

  // Nombres MT5 : "1 234.56", "1 234,56", "-12.50" -> nombre JS
  function num(v) {
    if (v === null || v === undefined) return 0;
    let s = String(v).replace(/[\s\u00a0\u202f]/g, '');
    if (s.includes(',') && !s.includes('.')) s = s.replace(',', '.');
    else s = s.replace(/,/g, '');
    const n = parseFloat(s);
    return isNaN(n) ? 0 : n;
  }
  function numOrNull(v) { const n = num(v); return n ? n : null; }
  function mt5DateToISO(s) {
    if (!s) return null;
    const d = new Date(String(s).trim().replace(/^(\d{4})[.\-\/](\d{2})[.\-\/](\d{2})/, '$1-$2-$3').replace(' ', 'T'));
    return isNaN(d) ? null : d.toISOString();
  }

  // Une ligne "Positions" MT5 déjà rangée dans l'ordre standard -> trade
  function positionToTrade(f, accountId, note) {
    let trade = {
      id: uid(),
      externalId: f.ticket ? String(f.ticket).trim() : null,
      accountId,
      asset: (f.symbol || 'INCONNU').toString().trim().toUpperCase(),
      assetClass: 'Forex',
      direction: String(f.type || '').toLowerCase().includes('sell') ? 'Sell' : 'Buy',
      size: numOrNull(f.volume),
      entryPrice: numOrNull(f.openPrice),
      exitPrice: numOrNull(f.closePrice),
      sl: numOrNull(f.sl),
      tp: numOrNull(f.tp),
      pnl: num(f.profit),
      commission: num(f.commission),
      swap: num(f.swap),
      rr: null,
      entryTime: mt5DateToISO(f.openTime) || new Date().toISOString(),
      exitTime: mt5DateToISO(f.closeTime),
      durationMinutes: null,
      strategyId: 'none',
      session: 'auto',
      tags: ['import-mt5'],
      notes: note || 'Importé depuis MT5.',
      emotion: 'Calme',
      planRespected: true,
      screenshotBefore: null,
      screenshotAfter: null,
      createdAt: new Date().toISOString()
    };
    return computeTradeDerived(trade);
  }

  // Cherche l'index de la n-ième colonne dont l'en-tête contient l'un des mots
  function colIndex(headers, words, nth) {
    let seen = 0;
    for (let i = 0; i < headers.length; i++) {
      const h = headers[i];
      if (words.some(w => h === w || h.startsWith(w))) {
        if (seen === (nth || 0)) return i;
        seen++;
      }
    }
    return -1;
  }

  // Tableau de lignes (tableaux de cellules) -> trades. Marche pour le
  // copier-coller MT5 et pour les feuilles Excel. Utilise l'en-tête s'il y
  // en a un (robuste aux colonnes vides), sinon l'ordre standard MT5.
  function rowsToPositionTrades(rows, accountId, note) {
    const clean = rows.map(r => r.map(c => (c === null || c === undefined) ? '' : String(c).trim()));

    // rapport Excel : on saute jusqu'à la section "Positions"
    let start = 0;
    for (let i = 0; i < clean.length; i++) {
      const first = clean[i].find(c => c !== '');
      if (first && /^positions?$/i.test(first) && clean[i].filter(c => c !== '').length === 1) { start = i + 1; break; }
    }
    const body = clean.slice(start);

    // 1) avec en-tête
    for (let i = 0; i < body.length; i++) {
      const h = body[i].map(c => c.toLowerCase().replace(/\s+/g, ''));
      const hits = ['symbol', 'symbole', 'volume', 'profit', 'swap', 'commission', 'type'].filter(k => h.some(c => c === k || c.startsWith(k))).length;
      if (hits < 4) continue;
      if (h.some(c => c.startsWith('deal') || c.startsWith('direction') || c.startsWith('transaction'))) return { trades: [], deals: true };
      const idx = {
        openTime: colIndex(h, ['time', 'heure', 'opentime'], 0),
        ticket: colIndex(h, ['position', 'ticket', 'order'], 0),
        symbol: colIndex(h, ['symbol', 'symbole'], 0),
        type: colIndex(h, ['type'], 0),
        volume: colIndex(h, ['volume'], 0),
        openPrice: colIndex(h, ['price', 'prix'], 0),
        sl: colIndex(h, ['s/l'], 0),
        tp: colIndex(h, ['t/p'], 0),
        closeTime: colIndex(h, ['time', 'heure', 'closetime'], 1),
        closePrice: colIndex(h, ['price', 'prix'], 1),
        commission: colIndex(h, ['commission'], 0),
        swap: colIndex(h, ['swap'], 0),
        profit: colIndex(h, ['profit'], 0)
      };
      if (idx.symbol < 0 || idx.profit < 0 || idx.openTime < 0) break;
      const trades = [];
      for (let j = i + 1; j < body.length; j++) {
        const r = body[j];
        const open = r[idx.openTime];
        if (!open || !DATE_RE.test(open)) { if (trades.length) break; else continue; }
        const get = (k) => idx[k] >= 0 ? r[idx[k]] : '';
        trades.push(positionToTrade({
          openTime: open, ticket: get('ticket'), symbol: get('symbol'), type: get('type'), volume: get('volume'),
          openPrice: get('openPrice'), sl: get('sl'), tp: get('tp'), closeTime: get('closeTime'), closePrice: get('closePrice'),
          commission: get('commission'), swap: get('swap'), profit: get('profit')
        }, accountId, note));
      }
      if (trades.length) return { trades };
      break;
    }

    // 2) sans en-tête : ordre standard (13 colonnes, date en 1re et 9e)
    const trades = [];
    for (const r0 of body) {
      const r = r0.filter((c, k, a) => !(c === '' && k === a.length - 1)); // retire cellules vides en fin
      if (r.length < 13 || !DATE_RE.test(r[0]) || !DATE_RE.test(r[8])) continue;
      trades.push(positionToTrade({
        openTime: r[0], ticket: r[1], symbol: r[2], type: r[3], volume: r[4], openPrice: r[5], sl: r[6], tp: r[7],
        closeTime: r[8], closePrice: r[9], commission: r[10], swap: r[11], profit: r[12]
      }, accountId, note));
    }
    return { trades };
  }

  // Texte copié depuis MT5 (onglet Historique) ou n'importe quel CSV collé
  function importFromText(text, fileName, accountId) {
    text = String(text || '');
    if (!text.trim()) return { trades: [] };
    const lower = (fileName || '').toLowerCase();
    const looksHtml = lower.endsWith('.htm') || lower.endsWith('.html') || /<table/i.test(text.slice(0, 3000));
    if (looksHtml) return { trades: importTradesFromFile(text, fileName, accountId) };

    // CSV de l'export automatique Ember
    const ember = parseEmberExportCSV(text, accountId);
    if (ember.length) return { trades: ember };

    // texte collé depuis MT5 : séparé par tabulations (ou ; ou ,)
    const lines = text.split(/\r?\n/).filter(l => l.trim().length);
    const sep = lines.some(l => l.includes('\t')) ? '\t' : (lines[0] && lines[0].split(';').length > 5 ? ';' : ',');
    const rows = lines.map(l => l.split(sep));
    const res = rowsToPositionTrades(rows, accountId, 'Importé depuis MT5.');
    if (res.trades.length || res.deals) return res;

    // dernier recours : ancien parsing générique par en-têtes
    try {
      const generic = parseCSV(text).map(r => mapCsvRowToTrade(r, accountId)).map(computeTradeDerived);
      return { trades: generic.filter(t => t.asset && t.asset !== 'INCONNU') };
    } catch (e) { return { trades: [] }; }
  }

  // Fichier Excel (.xlsx / .xls) exporté par MT5
  function importFromXlsxBuffer(buf, accountId) {
    if (!window.XLSX) throw new Error('XLSX_NOT_LOADED');
    const wb = XLSX.read(buf, { type: 'array' });
    for (const name of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '' });
      const res = rowsToPositionTrades(rows, accountId, 'Importé depuis MT5 (Excel).');
      if (res.trades.length || res.deals) return res;
    }
    return { trades: [] };
  }

  // Point d'entrée unique : un File (html, csv, xlsx...) -> { trades, deals? }
  async function importFromFile(file, accountId) {
    const lower = (file.name || '').toLowerCase();
    if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
      return importFromXlsxBuffer(await file.arrayBuffer(), accountId);
    }
    const text = await readFileSmart(file);
    return importFromText(text, file.name, accountId);
  }

  // Point d'entrée unique pour tout import (CSV ou HTML) : tente d'abord la
  // lecture ciblée de la section "Positions" (la plus fiable), et retombe
  // sur le parsing générique par en-têtes si elle ne trouve rien.
  function importTradesFromFile(text, fileName, accountId) {
    const lower = (fileName || '').toLowerCase();
    const looksHtml = lower.endsWith('.htm') || lower.endsWith('.html') || /<table/i.test(text.slice(0, 3000));
    if (!looksHtml) {
      const emberTrades = parseEmberExportCSV(text, accountId);
      if (emberTrades.length) return emberTrades;
    }
    if (looksHtml) {
      const mt5Trades = parseMT5PositionsToTrades(text, accountId);
      if (mt5Trades.length) return mt5Trades;
    }
    const rows = looksHtml ? parseHTMLReport(text) : parseCSV(text);
    return rows.map(r => mapCsvRowToTrade(r, accountId)).map(computeTradeDerived);
  }

  function parseImportFile(text, fileName) {
    const lower = (fileName || '').toLowerCase();
    if (lower.endsWith('.htm') || lower.endsWith('.html') || /<table/i.test(text.slice(0, 2000))) {
      return parseHTMLReport(text);
    }
    return parseCSV(text);
  }

  // ---------- CSV généré par le script EmberAutoExport.mq5 (format connu, fiable) ----------
  function parseEmberExportCSV(text, accountId) {
    const rows = parseCSV(text);
    if (!rows.length) return [];
    const first = rows[0];
    const hasKnownShape = 'openprice' in first && 'closetime' in first && 'closeprice' in first;
    if (!hasKnownShape) return [];

    const parseDate = (s) => {
      if (!s) return null;
      const d = new Date(String(s).replace(/^(\d{4})\.(\d{2})\.(\d{2})/, '$1-$2-$3'));
      return isNaN(d) ? null : d.toISOString();
    };

    return rows.map(row => {
      const entryTime = parseDate(row.opentime) || new Date().toISOString();
      const exitTime = parseDate(row.closetime);
      let trade = {
        id: uid(),
        externalId: row.ticket || null,
        accountId,
        asset: (row.symbol || 'INCONNU').toUpperCase(),
        assetClass: 'Forex',
        direction: (row.type || '').toLowerCase().includes('sell') ? 'Sell' : 'Buy',
        size: parseFloat(row.volume) || null,
        entryPrice: parseFloat(row.openprice) || null,
        exitPrice: parseFloat(row.closeprice) || null,
        sl: parseFloat(row.sl) || null,
        tp: parseFloat(row.tp) || null,
        pnl: parseFloat(row.profit) || 0,
        commission: parseFloat(row.commission) || 0,
        swap: parseFloat(row.swap) || 0,
        rr: null,
        entryTime, exitTime,
        durationMinutes: null,
        strategyId: 'none',
        session: 'auto',
        tags: ['import-mt5', 'auto-export'],
        notes: 'Importé automatiquement depuis MT5 (synchronisation automatique).',
        emotion: 'Calme',
        planRespected: true,
        screenshotBefore: null,
        screenshotAfter: null,
        createdAt: new Date().toISOString()
      };
      return computeTradeDerived(trade);
    });
  }

  function mapCsvRowToTrade(row, defaultAccountId) {
    const find = (...keys) => {
      for (const k of keys) {
        for (const rk in row) { if (rk.includes(k)) return row[rk]; }
      }
      return '';
    };
    const ticket = find('ticket', 'order', 'ordre', 'position', 'deal');
    const dateStr = find('time', 'date', 'ouverture', 'open');
    const symbol = find('symbol', 'symbole', 'actif', 'instrument');
    const type = (find('type', 'sens', 'direction') || '').toLowerCase();
    const direction = type.includes('sell') || type.includes('vente') ? 'Sell' : 'Buy';
    const volume = find('volume', 'lots', 'taille');
    const priceOpen = find('price', 'prix', 'ouverture');
    const sl = find('s/l', 'sl', 'stop');
    const tp = find('t/p', 'tp', 'take');
    const profit = find('profit', 'p&l', 'gain');
    const commission = find('commission');
    const swap = find('swap');
    const parsedDate = dateStr ? new Date(dateStr.replace(/\./g, '-')) : new Date();
    return {
      id: uid(),
      externalId: ticket || null,
      accountId: defaultAccountId,
      asset: (symbol || 'INCONNU').toUpperCase(),
      assetClass: 'Forex',
      direction,
      size: parseFloat(volume) || null,
      entryPrice: parseFloat(priceOpen) || null,
      exitPrice: null,
      sl: parseFloat(sl) || null,
      tp: parseFloat(tp) || null,
      pnl: parseFloat(profit) || 0,
      commission: parseFloat(commission) || 0,
      swap: parseFloat(swap) || 0,
      rr: null,
      entryTime: isNaN(parsedDate) ? new Date().toISOString() : parsedDate.toISOString(),
      exitTime: null,
      durationMinutes: null,
      strategyId: 'none',
      session: 'auto',
      tags: ['import-mt5'],
      notes: 'Importé automatiquement depuis MT5.',
      emotion: 'Calme',
      planRespected: true,
      screenshotBefore: null,
      screenshotAfter: null,
      createdAt: new Date().toISOString()
    };
  }

  // ---------- images ----------
  function resizeImageFile(file, maxWidth) {
    maxWidth = maxWidth || 1000;
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Lecture du fichier échouée'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Image invalide'));
        img.onload = () => {
          const scale = Math.min(1, maxWidth / img.width);
          const canvas = document.createElement('canvas');
          canvas.width = img.width * scale;
          canvas.height = img.height * scale;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function downloadJSON(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function debounce(fn, wait) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), wait); };
  }

  return {
    uid, fmtCurrency, fmtNum, fmtDate, fmtDateTime, fmtTime,
    detectSession, dayOfWeekLabel, computeTradeDerived, groupBy, sum, resultOf,
    computeStats, resolveStrategyName, parseCSV, parseHTMLReport, parseImportFile,
    parseMT5PositionsToTrades, parseEmberExportCSV, importTradesFromFile, mapCsvRowToTrade,
    resizeImageFile, downloadJSON, debounce, readFileSmart,
    importFromText, importFromFile, importFromXlsxBuffer, rowsToPositionTrades
  };
})();

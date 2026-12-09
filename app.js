const MOEX_HOST = 'https://iss.moex.com';
const STORAGE_KEY = 'moex_calc_settings_v7';
const LIST_CACHE_PREFIX = 'moex_calc_list_v1_';
const PREFIXES = ['sh', 'fut', 'cur'];

const SECURITIES_CACHE = { sh: [], fut: [], cur: [] };
const CACHE_PROMISES = { sh: null, fut: null, cur: null };
const LAST_CALC_DATA = { sh: null, fut: null, cur: null };
let RAW_CUR_ROWS = [];
let lastFutTicker = '';

const MARKET_CONFIG = {
    sh: {
        listUrl: `${MOEX_HOST}/iss/engines/stock/markets/shares/boards/TQBR/securities.json?iss.meta=off&iss.only=securities&securities.columns=SECID,SHORTNAME`,
        secUrl: (t) => `${MOEX_HOST}/iss/engines/stock/markets/shares/boards/TQBR/securities/${t}.json?iss.meta=off&iss.only=securities,marketdata&securities.columns=SHORTNAME,LOTSIZE,PREVPRICE,MINSTEP,DECIMALS&marketdata.columns=LAST`,
        defaultDrawdown: '1000',
        defaultRisk: '100'
    },
    fut: {
        listUrl: `${MOEX_HOST}/iss/engines/futures/markets/forts/boards/RFUD/securities.json?iss.meta=off&iss.only=securities&securities.columns=SECID,SHORTNAME`,
        secUrl: (t) => `${MOEX_HOST}/iss/engines/futures/markets/forts/boards/RFUD/securities/${t}.json?iss.meta=off&iss.only=securities,marketdata&securities.columns=SHORTNAME,PREVPRICE,MINSTEP,STEPPRICE,BUYSELLFEE,DECIMALS&marketdata.columns=LAST`,
        defaultDrawdown: '5000',
        defaultRisk: '500'
    },
    cur: {
        listUrl: `${MOEX_HOST}/iss/engines/currency/markets/selt/boards/CETS/securities.json?iss.meta=off&iss.only=securities&securities.columns=SECID,SHORTNAME`,
        secUrl: (t) => `${MOEX_HOST}/iss/engines/currency/markets/selt/boards/CETS/securities/${t}.json?iss.meta=off&iss.only=securities,marketdata&securities.columns=SHORTNAME,LOTSIZE,PREVPRICE,MINSTEP,DECIMALS&marketdata.columns=LAST`,
        defaultDrawdown: '5000',
        defaultRisk: '500'
    }
};

const DEFAULT_SETTINGS = {
    'show-sh': true,
    'show-fut': true,
    'show-cur': true,
    'risk-enabled': false,
    'sh-limit': '0.01',
    'sh-market': '0.04',
    'fut-maker': '0.14',
    'fut-taker-add': '0.18',
    'fut-taker-mult': '180',
    'cur-lots': '50',
    'cur-maker': '0.0013',
    'cur-taker': '0.0065',
    'cur-show-swaps': false,
    ...Object.fromEntries(PREFIXES.flatMap((p) => [
        [`${p}-drawdown`, MARKET_CONFIG[p].defaultDrawdown],
        [`${p}-trades`, '10'],
        [`${p}-risk`, MARKET_CONFIG[p].defaultRisk],
        [`${p}-stop`, '20'],
        [`${p}-trade-type`, 'market-market']
    ]))
};

const $ = (id) => document.getElementById(id);
const getNum = (id, fallback = 0) => {
    const val = parseFloat($(id)?.value);
    return Number.isNaN(val) ? fallback : val;
};

const setCertWarning = (show) => {
    const el = $('moex-cert-warning');
    if (el) el.style.display = show ? 'block' : 'none';
};

const toggleSettingsModal = (show) => {
    const modal = $('settings-modal');
    if (modal) modal.style.display = show ? 'flex' : 'none';
};

const applyMarketVisibility = () => {
    let visibleCount = 0;
    PREFIXES.forEach((p) => {
        const isChecked = $(`show-${p}`)?.checked ?? true;
        const card = $(`card-${p}`);
        if (card) card.style.display = isChecked ? 'block' : 'none';
        if (isChecked) visibleCount++;
    });
    const grid = document.querySelector('.grid-container');
    if (grid) grid.classList.toggle('single-card', visibleCount === 1);
};

const onMarketVisibilityChange = (checkbox) => {
    const anyChecked = PREFIXES.some((p) => $(`show-${p}`)?.checked);
    if (!anyChecked) {
        checkbox.checked = true;
        return;
    }
    saveSettings();
    applyMarketVisibility();
};
const saveSettings = () => {
    const data = Object.fromEntries(
        Object.keys(DEFAULT_SETTINGS).map((id) => {
            const el = $(id);
            return [id, el?.type === 'checkbox' ? el.checked : (el?.value ?? '')];
        })
    );
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch {}
};

const applyRiskVisibility = () => {
    const isEnabled = Boolean($('risk-enabled')?.checked);
    PREFIXES.forEach((prefix) => {
        const section = $(`${prefix}-risk-section`);
        if (section) section.style.display = isEnabled ? 'block' : 'none';
        updateRiskDisplay(prefix);
    });
};

const onRiskToggle = () => {
    saveSettings();
    applyRiskVisibility();
};

const loadSettings = () => {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch {}

    Object.entries(DEFAULT_SETTINGS).forEach(([id, defVal]) => {
        const el = $(id);
        if (!el) return;
        const val = (saved[id] !== null && saved[id] !== undefined && saved[id] !== '') ? saved[id] : defVal;
        el.type === 'checkbox' ? (el.checked = Boolean(val)) : (el.value = val);
    });

    applyMarketVisibility();
    applyRiskVisibility();
};

const resetDefaults = () => {
    try {
        localStorage.removeItem(STORAGE_KEY);
        PREFIXES.forEach((p) => localStorage.removeItem(`${LIST_CACHE_PREFIX}${p}`));
    } catch {}
    loadSettings();
    PREFIXES.forEach((p) => {
        CACHE_PROMISES[p] = null;
        SECURITIES_CACHE[p] = [];
        loadMarketList(p);
    });
};


const rebuildCurrencyCache = () => {
    const showSwaps = $('cur-show-swaps')?.checked;
    SECURITIES_CACHE.cur = RAW_CUR_ROWS
        .filter(([, shortName = '']) => showSwaps || /_(TOD|TOM)$/i.test(shortName))
        .map(([secid, shortName]) => ({ display: shortName || secid, sub: '', secid }));
};

const onSwapToggle = () => {
    saveSettings();
    rebuildCurrencyCache();
};

const applyMarketRows = (type, rows) => {
    if (type === 'cur') {
        RAW_CUR_ROWS = rows;
        rebuildCurrencyCache();
    } else {
        SECURITIES_CACHE[type] = rows.map(([secid, shortName = '']) => ({
            display: secid,
            sub: shortName,
            secid
        }));
    }
    return SECURITIES_CACHE[type];
};

const getMoexTradeDay = () => {
    // UTC+3 (Москва) минус 7 часов: новые сутки для кэша начинаются в 07:00 МСК
    const mskShifted = new Date(Date.now() + (3 - 7) * 3600 * 1000);
    return mskShifted.toISOString().slice(0, 10);
};

const loadMarketList = (type) => {
    if (CACHE_PROMISES[type]) return CACHE_PROMISES[type];

    const today = getMoexTradeDay();
    try {
        const cachedRaw = localStorage.getItem(`${LIST_CACHE_PREFIX}${type}`);
        if (cachedRaw) {
            const { day, rows } = JSON.parse(cachedRaw);
            if (day === today && Array.isArray(rows) && rows.length) {
                applyMarketRows(type, rows);
                CACHE_PROMISES[type] = Promise.resolve(SECURITIES_CACHE[type]);
                return CACHE_PROMISES[type];
            }
        }
    } catch {}

    CACHE_PROMISES[type] = fetch(MARKET_CONFIG[type].listUrl)
        .then((res) => {
            if (!res.ok) throw new Error('Ошибка загрузки справочника');
            return res.json();
        })
        .then((data) => {
            setCertWarning(false);
            const rows = data.securities?.data || [];
            if (rows.length) {
                try {
                    localStorage.setItem(`${LIST_CACHE_PREFIX}${type}`, JSON.stringify({ day: today, rows }));
                } catch {}
            }
            return applyMarketRows(type, rows);
        })
        .catch(() => {
            CACHE_PROMISES[type] = null;
            setCertWarning(true);
            return [];
        });

    return CACHE_PROMISES[type];
};

const setupAutocomplete = (type, calcFn) => {
    const input = $(`${type}-ticker`);
    const dropdown = $(`${type}-dropdown`);
    let currentFiltered = [];
    let selectedIndex = -1;

    const updateHighlight = () => {
        const items = dropdown.querySelectorAll('.dropdown-item');
        items.forEach((el, idx) => el.classList.toggle('active', idx === selectedIndex));
        if (selectedIndex >= 0 && items[selectedIndex]) {
            items[selectedIndex].scrollIntoView({ block: 'nearest' });
        }
    };

    const selectItem = (item) => {
        input.value = item.display;
        dropdown.style.display = 'none';
        selectedIndex = -1;
        calcFn();
    };

    const renderDropdown = () => {
        const query = input.value.trim().toLowerCase();
        dropdown.innerHTML = '';
        selectedIndex = -1;

        const list = SECURITIES_CACHE[type];
        if (!list.length) {
            dropdown.innerHTML = '<div class="dropdown-status">Загрузка актуального списка MOEX...</div>';
            dropdown.style.display = 'block';
            loadMarketList(type).then((loaded) => {
                if (loaded.length && document.activeElement === input) renderDropdown();
            });
            return;
        }

        currentFiltered = (query
            ? list.filter(({ display, sub }) => display.toLowerCase().includes(query) || sub.toLowerCase().includes(query))
            : list
        ).slice(0, 40);

        if (!currentFiltered.length) {
            dropdown.innerHTML = '<div class="dropdown-status">Ничего не найдено</div>';
            dropdown.style.display = 'block';
            return;
        }

        currentFiltered.forEach((item, idx) => {
            const div = document.createElement('div');
            div.className = 'dropdown-item';
            div.innerHTML = `<span class="dropdown-ticker">${item.display}</span><span class="dropdown-name">${item.sub}</span>`;
            div.onmouseenter = () => { selectedIndex = idx; updateHighlight(); };
            div.onmousedown = (e) => { e.preventDefault(); selectItem(item); };
            dropdown.appendChild(div);
        });
        dropdown.style.display = 'block';
    };

    input.addEventListener('focus', renderDropdown);
    input.addEventListener('input', renderDropdown);
    input.addEventListener('blur', () => setTimeout(() => (dropdown.style.display = 'none'), 150));
    input.addEventListener('keydown', (e) => {
        const isOpen = dropdown.style.display === 'block' && currentFiltered.length > 0;
        if (e.key === 'ArrowDown' && isOpen) {
            e.preventDefault();
            selectedIndex = (selectedIndex + 1) % currentFiltered.length;
            updateHighlight();
        } else if (e.key === 'ArrowUp' && isOpen) {
            e.preventDefault();
            selectedIndex = (selectedIndex - 1 + currentFiltered.length) % currentFiltered.length;
            updateHighlight();
        } else if (e.key === 'Escape') {
            dropdown.style.display = 'none';
            selectedIndex = -1;
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (isOpen && selectedIndex >= 0 && currentFiltered[selectedIndex]) {
                selectItem(currentFiltered[selectedIndex]);
            } else {
                dropdown.style.display = 'none';
                calcFn();
            }
        }
    });
};
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') toggleSettingsModal(false);
});

window.addEventListener('DOMContentLoaded', () => {
    loadSettings();
    Object.keys(DEFAULT_SETTINGS).forEach((id) => {
        const el = $(id);
        if (el && el.type !== 'checkbox') {
            el.addEventListener('input', saveSettings);
            el.addEventListener('change', saveSettings);
        }
    });

    PREFIXES.forEach((prefix) => {
        const ddEl = $(`${prefix}-drawdown`);
        const trEl = $(`${prefix}-trades`);
        const riskEl = $(`${prefix}-risk`);

        const recalcRisk = () => {
            const dd = parseFloat(ddEl?.value);
            const tr = parseFloat(trEl?.value);
            if (dd > 0 && tr > 0 && riskEl) {
                riskEl.value = Number((dd / tr).toFixed(2));
                saveSettings();
            }
        };

        ddEl?.addEventListener('input', recalcRisk);
        trEl?.addEventListener('input', recalcRisk);

        ['drawdown', 'trades', 'risk', 'stop', 'trade-type'].forEach((field) => {
            const el = $(`${prefix}-${field}`);
            el?.addEventListener('input', () => updateRiskDisplay(prefix));
            el?.addEventListener('change', () => updateRiskDisplay(prefix));
        });
    });

    setupAutocomplete('sh', calcShares);
    setupAutocomplete('fut', calcFutures);
    setupAutocomplete('cur', calcCurrency);
    PREFIXES.forEach(loadMarketList);
});

const fmtNum = (num, maxDec) => Number(num.toFixed(maxDec)).toString();

const pluralize = (num, [one, few, many]) => {
    const absInt = Math.abs(Math.round(num));
    const mod100 = absInt % 100;
    const mod10 = absInt % 10;
    if (mod100 >= 11 && mod100 <= 14) return many;
    if (mod10 === 1) return one;
    if (mod10 >= 2 && mod10 <= 4) return few;
    return many;
};

const formatTicks = (num, isInteger = false) => {
    const val = isInteger ? Math.round(num) : Number(num.toFixed(2));
    const str = isInteger ? val.toString() : val.toFixed(2);
    const word = (!isInteger && val % 1 !== 0) ? 'тика' : pluralize(val, ['тик', 'тика', 'тиков']);
    return `${str} ${word}`;
};

const formatUnits = (num, unitType) => {
    const forms = unitType === 'fut' ? ['контракт', 'контракта', 'контрактов'] : ['лот', 'лота', 'лотов'];
    return `${num} ${pluralize(num, forms)}`;
};

const showError = (prefix, msg) => {
    $(`${prefix}-result`).style.display = 'none';
    const errEl = $(`${prefix}-error`);
    errEl.textContent = msg;
    errEl.style.display = 'block';
};

const renderComboCard = (title, ticks, rub) => `
    <div class="combo-box">
        <div class="fee-box-title">${title}</div>
        <div class="fee-ticks">${formatTicks(ticks)}</div>
        <div class="combo-close">Нужно закрыть: <strong>${formatTicks(Math.ceil(ticks), true)}</strong></div>
        <div class="fee-rub">Комиссия: ${fmtNum(rub, 4)} ₽</div>
    </div>
`;
const buildFeeBlocksHtml = (makerRub, takerRub, tickCost, note = '') => {
    const makerTicks = makerRub / tickCost;
    const takerTicks = takerRub / tickCost;
    return `
        ${note ? `<div class="result-row" style="margin-top:10px;color:#047857;"><span>Расчёт комиссий:</span><strong>${note}</strong></div>` : ''}
        <div class="fee-blocks">
            <div class="fee-box">
                <div class="fee-box-title">Мейкер (Лимит)</div>
                <div class="fee-ticks">${formatTicks(makerTicks)}</div>
                <div class="fee-rub">Комиссия: ${fmtNum(makerRub, 4)} ₽</div>
            </div>
            <div class="fee-box">
                <div class="fee-box-title">Тейкер (Рынок)</div>
                <div class="fee-ticks">${formatTicks(takerTicks)}</div>
                <div class="fee-rub">Комиссия: ${fmtNum(takerRub, 4)} ₽</div>
            </div>
        </div>
        ${renderComboCard('Лимит + лимит (круг)', makerTicks * 2, makerRub * 2)}
        ${renderComboCard('Рынок + рынок (круг)', takerTicks * 2, takerRub * 2)}
        ${renderComboCard('Лимит + Рынок (круг)', (makerRub + takerRub) / tickCost, makerRub + takerRub)}
    `;
};

const buildRowsHtml = (rows) => rows.map(([k, v, bold]) =>
    `<div class="result-row"><span>${k}:</span><${bold ? 'strong' : 'span'}>${v}</${bold ? 'strong' : 'span'}></div>`
).join('');

const updateRiskDisplay = (prefix) => {
    const box = $(`${prefix}-risk-container`);
    const feeContainer = $(`${prefix}-fee-container`);
    const infoContainer = $(`${prefix}-info-container`);
    const data = LAST_CALC_DATA[prefix];
    const isEnabled = $('risk-enabled')?.checked;

    const syncCurLotsInput = (autoLots = null) => {
        if (prefix !== 'cur') return;
        const lotsInput = $('cur-lots');
        if (!lotsInput) return;
        const lotsLabel = lotsInput.previousElementSibling;

        if (autoLots !== null && autoLots > 0) {
            if (!lotsInput.disabled) lotsInput.dataset.manualVal = lotsInput.value;
            lotsInput.value = autoLots;
            lotsInput.disabled = true;
            if (lotsLabel) lotsLabel.textContent = 'Кол-во лотов (авто по риску)';
        } else {
            if (lotsInput.disabled && lotsInput.dataset.manualVal !== undefined) lotsInput.value = lotsInput.dataset.manualVal;
            lotsInput.disabled = false;
            if (lotsLabel) lotsLabel.textContent = 'Кол-во лотов (<50 фикс)';
        }
    };

    const resetDefaults = () => {
        if (feeContainer && data?.defaultFeeHtml) feeContainer.innerHTML = data.defaultFeeHtml;
        if (infoContainer && data?.defaultInfoHtml) infoContainer.innerHTML = data.defaultInfoHtml;
        syncCurLotsInput(null);
    };

    if (!box || !data) {
        if (!isEnabled) syncCurLotsInput(null);
        return;
    }

    const risk = getNum(`${prefix}-risk`);
    const stopTicks = getNum(`${prefix}-stop`);
    if (!isEnabled || risk <= 0 || stopTicks <= 0) {
        box.innerHTML = '';
        resetDefaults();
        return;
    }

    const tradeType = $(`${prefix}-trade-type`)?.value || 'market-market';
    const feeRubUnit = tradeType === 'limit-limit' ? data.makerRub * 2 : (tradeType === 'market-limit' ? data.makerRub + data.takerRub : data.takerRub * 2);
    const lossPerUnit = stopTicks * data.tickCost + feeRubUnit;
    let maxUnits = Math.floor(risk / lossPerUnit);

    if (prefix === 'cur' && maxUnits > 0 && maxUnits < 50 && data.smallLotFee) {
        maxUnits = Math.max(0, Math.floor((risk - data.smallLotFee * 2) / lossPerUnit));
    }

    box.innerHTML = `<div class="risk-box"><div class="fee-box-title">Можно купить</div><div class="risk-lots">${formatUnits(maxUnits, prefix)}</div></div>`;

    if (prefix === 'cur' && feeContainer && maxUnits > 0) {
        const extraFee = maxUnits < 50 ? data.smallLotFee : 0;
        const actualTick = data.tickCost * maxUnits;
        const actualVol = data.oneLotVol * maxUnits;
        const note = `на ${formatUnits(maxUnits, 'cur')}${extraFee > 0 ? ` (+${extraFee}₽ фикс)` : ''}`;
        syncCurLotsInput(maxUnits);
        if (infoContainer && data.buildInfoHtml) infoContainer.innerHTML = data.buildInfoHtml(maxUnits, actualVol, actualTick, extraFee);
        feeContainer.innerHTML = buildFeeBlocksHtml(data.makerRub * maxUnits + extraFee, data.takerRub * maxUnits + extraFee, actualTick, note);
    } else if (prefix === 'cur') {
        resetDefaults();
    }
};
const renderResult = (prefix, rows, makerRub, takerRub, tickCost, riskUnitData = null) => {
    $(`${prefix}-error`).style.display = 'none';
    const defaultInfoHtml = buildRowsHtml(rows);
    const defaultFeeHtml = buildFeeBlocksHtml(makerRub, takerRub, tickCost);
    LAST_CALC_DATA[prefix] = { ...(riskUnitData || { makerRub, takerRub, tickCost }), defaultInfoHtml, defaultFeeHtml };

    const resEl = $(`${prefix}-result`);
    resEl.innerHTML = `<div id="${prefix}-info-container">${defaultInfoHtml}</div><div id="${prefix}-risk-container"></div><div id="${prefix}-fee-container">${defaultFeeHtml}</div>`;
    resEl.style.display = 'block';
    updateRiskDisplay(prefix);
};

async function fetchMoexSecurity(prefix, ticker, notFoundMsg) {
    let res;
    try {
        res = await fetch(MARKET_CONFIG[prefix].secUrl(ticker));
    } catch {
        setCertWarning(true);
        throw new Error('Ошибка сети MOEX (не удалось подключиться к серверу)');
    }
    if (!res.ok) {
        setCertWarning(true);
        throw new Error('Ошибка сети MOEX');
    }
    setCertWarning(false);
    const { securities, marketdata } = await res.json();
    if (!securities.data.length) throw new Error(notFoundMsg);
    return { sec: securities.data[0], price: marketdata.data[0]?.[0] };
}

async function calcShares() {
    const ticker = $('sh-ticker').value.trim().toUpperCase();
    if (!ticker) return showError('sh', 'Введите тикер акции.');

    try {
        const { sec: [shortName, lotSize, prevPrice, minStep, decimals], price: lastPrice } =
            await fetchMoexSecurity('sh', ticker, `Тикер "${ticker}" не найден на TQBR.`);
        const price = lastPrice ?? prevPrice;
        if (price === null || !minStep || !lotSize) return showError('sh', 'Нет данных о цене или шаге.');

        const vol = price * lotSize;
        const tickCost = minStep * lotSize;
        renderResult('sh', [
            ['Бумага', shortName, true],
            ['Цена / Лот', `${price.toFixed(decimals ?? 2)} ₽ / ${lotSize} шт.`, false],
            ['Шаг / 1 тик (лот)', `${minStep} ₽ / ${fmtNum(tickCost, 4)} ₽`, true]
        ], vol * (getNum('sh-limit') / 100), vol * (getNum('sh-market') / 100), tickCost);
    } catch (e) { showError('sh', e.message); }
}

async function calcFutures() {
    const ticker = $('fut-ticker').value.trim().toUpperCase();
    if (!ticker) return showError('fut', 'Введите тикер фьючерса.');

    try {
        const { sec: [shortName, prevPrice, minStep, stepPrice, moexFee = 0, decimals], price: lastPrice } =
            await fetchMoexSecurity('fut', ticker, `Контракт "${ticker}" не найден на FORTS.`);
        const price = lastPrice ?? prevPrice;
        if (price === null || !minStep || !stepPrice) return showError('fut', 'Нет данных о цене или STEPPRICE.');

        const feeInput = $('fut-exch-fee');
        if (ticker !== lastFutTicker || feeInput.value === '') {
            feeInput.value = moexFee;
            lastFutTicker = ticker;
        }
        const exchFee = getNum('fut-exch-fee', moexFee);
        const takerRub = exchFee * (getNum('fut-taker-mult') / 100) + getNum('fut-taker-add');

        renderResult('fut', [
            ['Контракт', shortName, true],
            ['Цена / Сбор MOEX', `${price.toFixed(decimals ?? 2)} пт. / ${exchFee.toFixed(2)} ₽`, false],
            ['Шаг / Цена тика', `${minStep} пт. / ${fmtNum(stepPrice, 4)} ₽`, true]
        ], getNum('fut-maker'), takerRub, stepPrice);
    } catch (e) { showError('fut', e.message); }
}

async function calcCurrency() {
    const visualName = $('cur-ticker').value.trim().toUpperCase();
    const lots = parseInt($('cur-lots').value, 10);
    if (!visualName || Number.isNaN(lots) || lots < 1) return showError('cur', 'Проверьте тикер и количество лотов.');

    const curList = await loadMarketList('cur');
    const matched = curList.find(({ display, secid }) => display.toUpperCase() === visualName || secid.toUpperCase() === visualName);
    const apiTicker = matched ? matched.secid : visualName;

    try {
        const { sec: [shortName, lotSize, prevPrice, minStep, decimals], price: lastPrice } =
            await fetchMoexSecurity('cur', apiTicker, `Пара "${visualName}" не найдена на CETS.`);
        const price = lastPrice ?? prevPrice;
        if (price === null || !minStep || !lotSize) return showError('cur', 'Нет данных о курсе или шаге.');

        const oneLotVol = price * lotSize;
        const oneLotTick = minStep * lotSize;
        const vol = oneLotVol * lots;
        const tickCost = oneLotTick * lots;
        const baseSmallFee = /USD|EUR/i.test(`${shortName} ${visualName} ${apiTicker}`) ? 100 : 50;
        const smallLotFee = lots < 50 ? baseSmallFee : 0;
        const makerPct = getNum('cur-maker') / 100;
        const takerPct = getNum('cur-taker') / 100;

        const buildCurInfo = (uLots, uVol, uTick, uFee) => buildRowsHtml([
            ['Инструмент', shortName, true],
            ['Курс / Объем', `${price.toFixed(decimals ?? 4)} ₽ / ${Math.round(uVol).toLocaleString('ru-RU')} ₽`, false],
            [`Цена тика (${uLots} лот.)`, `${fmtNum(uTick, 4)} ₽${uFee > 0 ? ` (+${uFee}₽ фикс)` : ''}`, true]
        ]);

        renderResult('cur', [
            ['Инструмент', shortName, true],
            ['Курс / Объем', `${price.toFixed(decimals ?? 4)} ₽ / ${Math.round(vol).toLocaleString('ru-RU')} ₽`, false],
            [`Цена тика (${lots} лот.)`, `${fmtNum(tickCost, 4)} ₽${smallLotFee > 0 ? ` (+${smallLotFee}₽ фикс)` : ''}`, true]
        ], vol * makerPct + smallLotFee, vol * takerPct + smallLotFee, tickCost, {
            makerRub: oneLotVol * makerPct,
            takerRub: oneLotVol * takerPct,
            tickCost: oneLotTick,
            oneLotVol,
            smallLotFee: baseSmallFee,
            buildInfoHtml: buildCurInfo
        });
    } catch (e) { showError('cur', e.message); }
}

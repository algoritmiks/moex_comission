const MOEX_HOST = 'https://' + 'iss.' + 'moex.com';
const STORAGE_KEY = 'moex_calc_settings_v5';

const SECURITIES_CACHE = { sh: [], fut: [], cur: [] };
const CACHE_PROMISES = { sh: null, fut: null, cur: null };
const LAST_CALC_DATA = { sh: null, fut: null, cur: null };
let RAW_CUR_ROWS = [];
let lastFutTicker = '';

const DEFAULT_SETTINGS = {
    'sh-limit': '0.01',
    'sh-market': '0.04',
    'sh-risk-enabled': false,
    'sh-drawdown': '1000',
    'sh-trades': '10',
    'sh-risk': '100',
    'sh-stop': '20',
    'sh-trade-type': 'market-market',

    'fut-maker': '0.14',
    'fut-taker-add': '0.18',
    'fut-taker-mult': '180',
    'fut-risk-enabled': false,
    'fut-drawdown': '5000',
    'fut-trades': '10',
    'fut-risk': '500',
    'fut-stop': '20',
    'fut-trade-type': 'market-market',

    'cur-lots': '50',
    'cur-maker': '0.0013',
    'cur-taker': '0.0065',
    'cur-show-swaps': false,
    'cur-risk-enabled': false,
    'cur-drawdown': '5000',
    'cur-trades': '10',
    'cur-risk': '500',
    'cur-stop': '20',
    'cur-trade-type': 'market-market'
};

const MARKET_ENDPOINTS = {
    sh: `${MOEX_HOST}/iss/engines/stock/markets/shares/boards/TQBR/securities.json?iss.meta=off&iss.only=securities&securities.columns=SECID,SHORTNAME`,
    fut: `${MOEX_HOST}/iss/engines/futures/markets/forts/boards/RFUD/securities.json?iss.meta=off&iss.only=securities&securities.columns=SECID,SHORTNAME`,
    cur: `${MOEX_HOST}/iss/engines/currency/markets/selt/boards/CETS/securities.json?iss.meta=off&iss.only=securities&securities.columns=SECID,SHORTNAME`
};

const saveSettings = () => {
    const data = Object.fromEntries(
        Object.keys(DEFAULT_SETTINGS).map((id) => {
            const el = document.getElementById(id);
            return [id, el?.type === 'checkbox' ? el.checked : (el?.value ?? '')];
        })
    );
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {}
};

const applyRiskVisibility = (prefix) => {
    const isEnabled = document.getElementById(`${prefix}-risk-enabled`)?.checked;
    const section = document.getElementById(`${prefix}-risk-section`);
    if (section) {
        section.style.display = isEnabled ? 'block' : 'none';
    }
    updateRiskDisplay(prefix);
};

const onRiskToggle = (prefix) => {
    saveSettings();
    applyRiskVisibility(prefix);
};

const loadSettings = () => {
    let saved = {};
    try {
        saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch {}

    Object.entries(DEFAULT_SETTINGS).forEach(([id, defVal]) => {
        const el = document.getElementById(id);
        if (!el) return;
        const val = (id in saved && saved[id] !== null && saved[id] !== undefined && saved[id] !== '') ? saved[id] : defVal;
        el.type === 'checkbox' ? (el.checked = Boolean(val)) : (el.value = val);
    });

    ['sh', 'fut', 'cur'].forEach(applyRiskVisibility);
};

const resetDefaults = () => {
    try {
        localStorage.removeItem(STORAGE_KEY);
    } catch {}
    loadSettings();
    rebuildCurrencyCache();
};
const setupRiskAutoCalc = (prefix) => {
    const ddEl = document.getElementById(`${prefix}-drawdown`);
    const trEl = document.getElementById(`${prefix}-trades`);
    const riskEl = document.getElementById(`${prefix}-risk`);

    if (!ddEl || !trEl || !riskEl) return;

    const recalcRisk = () => {
        const dd = parseFloat(ddEl.value);
        const tr = parseFloat(trEl.value);
        if (dd > 0 && tr > 0) {
            riskEl.value = Number((dd / tr).toFixed(2));
            saveSettings();
        }
    };

    ddEl.addEventListener('input', recalcRisk);
    trEl.addEventListener('input', recalcRisk);
};

const rebuildCurrencyCache = () => {
    const showSwaps = document.getElementById('cur-show-swaps').checked;
    SECURITIES_CACHE.cur = RAW_CUR_ROWS
        .filter(([, shortName = '']) => {
            if (showSwaps) return true;
            const upper = shortName.toUpperCase();
            return upper.endsWith('_TOD') || upper.endsWith('_TOM');
        })
        .map(([secid, shortName]) => ({
            display: shortName || secid,
            sub: '',
            secid
        }));
};

const onSwapToggle = () => {
    saveSettings();
    rebuildCurrencyCache();
    const input = document.getElementById('cur-ticker');
    input.focus();
    input.dispatchEvent(new Event('input'));
};

const loadMarketList = (type) => {
    if (CACHE_PROMISES[type]) return CACHE_PROMISES[type];

    CACHE_PROMISES[type] = fetch(MARKET_ENDPOINTS[type])
        .then((res) => {
            if (!res.ok) throw new Error('Ошибка загрузки справочника');
            return res.json();
        })
        .then((data) => {
            const rows = data.securities?.data || [];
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
        })
        .catch(() => {
            CACHE_PROMISES[type] = null;
            return [];
        });

    return CACHE_PROMISES[type];
};

const setupAutocomplete = (type, calcFn) => {
    const input = document.getElementById(`${type}-ticker`);
    const dropdown = document.getElementById(`${type}-dropdown`);
    let currentFiltered = [];
    let selectedIndex = -1;

    const updateHighlight = () => {
        const items = dropdown.querySelectorAll('.dropdown-item');
        items.forEach((el, idx) => {
            el.classList.toggle('active', idx === selectedIndex);
        });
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

        currentFiltered = (query === ''
            ? list
            : list.filter(({ display, sub }) =>
                display.toLowerCase().includes(query) || sub.toLowerCase().includes(query)
            )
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
            div.onmouseenter = () => {
                selectedIndex = idx;
                updateHighlight();
            };
            div.onmousedown = (e) => {
                e.preventDefault();
                selectItem(item);
            };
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

window.addEventListener('DOMContentLoaded', () => {
    loadSettings();
    Object.keys(DEFAULT_SETTINGS).forEach((id) => {
        const el = document.getElementById(id);
        if (el && el.type !== 'checkbox') {
            el.addEventListener('input', saveSettings);
            el.addEventListener('change', saveSettings);
        }
    });

    ['sh', 'fut', 'cur'].forEach((prefix) => {
        setupRiskAutoCalc(prefix);
        ['drawdown', 'trades', 'risk', 'stop', 'trade-type'].forEach((field) => {
            const el = document.getElementById(`${prefix}-${field}`);
            if (el) {
                el.addEventListener('input', () => updateRiskDisplay(prefix));
                el.addEventListener('change', () => updateRiskDisplay(prefix));
            }
        });
    });
    setupAutocomplete('sh', calcShares);
    setupAutocomplete('fut', calcFutures);
    setupAutocomplete('cur', calcCurrency);

    ['sh', 'fut', 'cur'].forEach(loadMarketList);
});

const fmtNum = (num, maxDec) => Number(num.toFixed(maxDec)).toString();

const formatTicks = (num, isInteger = false) => {
    const val = isInteger ? Math.round(num) : Number(num.toFixed(2));
    const str = isInteger ? val.toString() : val.toFixed(2);

    if (!isInteger && val % 1 !== 0) return `${str} тика`;

    const absInt = Math.abs(Math.round(val));
    const mod100 = absInt % 100;
    const mod10 = absInt % 10;

    if (mod100 >= 11 && mod100 <= 14) return `${str} тиков`;
    if (mod10 === 1) return `${str} тик`;
    if (mod10 >= 2 && mod10 <= 4) return `${str} тика`;
    return `${str} тиков`;
};

const formatUnits = (num, unitType) => {
    const absInt = Math.abs(Math.round(num));
    const mod100 = absInt % 100;
    const mod10 = absInt % 10;

    if (unitType === 'fut') {
        if (mod100 >= 11 && mod100 <= 14) return `${num} контрактов`;
        if (mod10 === 1) return `${num} контракт`;
        if (mod10 >= 2 && mod10 <= 4) return `${num} контракта`;
        return `${num} контрактов`;
    }
    if (mod100 >= 11 && mod100 <= 14) return `${num} лотов`;
    if (mod10 === 1) return `${num} лот`;
    if (mod10 >= 2 && mod10 <= 4) return `${num} лота`;
    return `${num} лотов`;
};

const showError = (prefix, msg) => {
    document.getElementById(`${prefix}-result`).style.display = 'none';
    const errEl = document.getElementById(`${prefix}-error`);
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
    const comboRub = makerRub + takerRub;
    const comboTicks = comboRub / tickCost;

    return `
        ${note ? `<div class="result-row" style="margin-top:10px;color:#047857;"><span>Расчёт комиссий:</span><strong>${note}</strong></div>` : ''}
        <div class="fee-blocks">
            <div class="fee-box">
                <div class="fee-box-title">Мейкер (Лимит)</div>
                <div class="fee-ticks">${formatTicks(makerTicks)}</div>
                <div class="fee-rub">1 ст.: ${fmtNum(makerRub, 4)} ₽</div>
            </div>
            <div class="fee-box">
                <div class="fee-box-title">Тейкер (Рынок)</div>
                <div class="fee-ticks">${formatTicks(takerTicks)}</div>
                <div class="fee-rub">1 ст.: ${fmtNum(takerRub, 4)} ₽</div>
            </div>
        </div>
        ${renderComboCard('Лимит + лимит (круг)', makerTicks * 2, makerRub * 2)}
        ${renderComboCard('Рынок + рынок (круг)', takerTicks * 2, takerRub * 2)}
        ${renderComboCard('Лимит + Рынок (круг)', comboTicks, comboRub)}
    `;
};
const updateRiskDisplay = (prefix) => {
    const box = document.getElementById(`${prefix}-risk-container`);
    const feeContainer = document.getElementById(`${prefix}-fee-container`);
    const data = LAST_CALC_DATA[prefix];
    const isEnabled = document.getElementById(`${prefix}-risk-enabled`)?.checked;

    if (!box || !data) return;

    const resetDefaultFees = () => {
        if (feeContainer && data.defaultFeeHtml) {
            feeContainer.innerHTML = data.defaultFeeHtml;
        }
    };

    if (!isEnabled) {
        box.innerHTML = '';
        resetDefaultFees();
        return;
    }

    const risk = parseFloat(document.getElementById(`${prefix}-risk`)?.value);
    const stopTicks = parseFloat(document.getElementById(`${prefix}-stop`)?.value);
    const tradeType = document.getElementById(`${prefix}-trade-type`)?.value || 'market-market';

    if (!risk || risk <= 0 || !stopTicks || stopTicks <= 0) {
        box.innerHTML = '';
        resetDefaultFees();
        return;
    }

    let feeRubUnit = 0;
    if (tradeType === 'limit-limit') feeRubUnit = data.makerRub * 2;
    else if (tradeType === 'market-limit') feeRubUnit = data.makerRub + data.takerRub;
    else feeRubUnit = data.takerRub * 2;

    const feeTicks = feeRubUnit / data.tickCost;
    const lossPerUnit = (stopTicks + feeTicks) * data.tickCost;
    let maxUnits = Math.floor(risk / lossPerUnit);

    if (prefix === 'cur' && maxUnits > 0 && maxUnits < 50 && data.smallLotFee) {
        const fixedRoundFee = data.smallLotFee * 2;
        maxUnits = Math.max(0, Math.floor((risk - fixedRoundFee) / lossPerUnit));
    }

    box.innerHTML = `
        <div class="risk-box">
            <div class="fee-box-title">Можно купить</div>
            <div class="risk-lots">${formatUnits(maxUnits, prefix)}</div>
        </div>
    `;

    if (prefix === 'cur' && feeContainer) {
        if (maxUnits > 0) {
            const extraFee = maxUnits < 50 ? data.smallLotFee : 0;
            const actualMaker = data.makerRub * maxUnits + extraFee;
            const actualTaker = data.takerRub * maxUnits + extraFee;
            const actualTick = data.tickCost * maxUnits;
            const note = `на ${formatUnits(maxUnits, 'cur')}${extraFee > 0 ? ` (+${extraFee}₽ фикс)` : ''}`;
            feeContainer.innerHTML = buildFeeBlocksHtml(actualMaker, actualTaker, actualTick, note);
        } else {
            resetDefaultFees();
        }
    }
};

const renderResult = (prefix, infoRowsHtml, makerRub, takerRub, tickCost, riskUnitData = null) => {
    document.getElementById(`${prefix}-error`).style.display = 'none';

    const defaultFeeHtml = buildFeeBlocksHtml(makerRub, takerRub, tickCost);
    LAST_CALC_DATA[prefix] = {
        ...(riskUnitData || { makerRub, takerRub, tickCost }),
        defaultFeeHtml
    };

    const resEl = document.getElementById(`${prefix}-result`);
    resEl.innerHTML = `
        ${infoRowsHtml}
        <div id="${prefix}-risk-container"></div>
        <div id="${prefix}-fee-container">${defaultFeeHtml}</div>
    `;
    resEl.style.display = 'block';
    updateRiskDisplay(prefix);
};

async function calcShares() {
    const ticker = document.getElementById('sh-ticker').value.trim().toUpperCase();
    const feeLimit = parseFloat(document.getElementById('sh-limit').value) || 0;
    const feeMarket = parseFloat(document.getElementById('sh-market').value) || 0;

    if (!ticker) return showError('sh', 'Введите тикер акции.');

    const url = `${MOEX_HOST}/iss/engines/stock/markets/shares/boards/TQBR/securities/${ticker}.json?iss.meta=off&iss.only=securities,marketdata&securities.columns=SHORTNAME,LOTSIZE,PREVPRICE,MINSTEP,DECIMALS&marketdata.columns=LAST`;
    try {
        const res = await fetch(url);
        if (!res.ok) throw new Error('Ошибка сети MOEX');
        const { securities, marketdata } = await res.json();

        if (!securities.data.length) return showError('sh', `Тикер "${ticker}" не найден на TQBR.`);

        const [shortName, lotSize, prevPrice, minStep, decimals] = securities.data[0];
        const [lastPrice] = marketdata.data[0];
        const price = lastPrice ?? prevPrice;
        const dec = typeof decimals === 'number' ? decimals : 2;

        if (price === null || !minStep || !lotSize) return showError('sh', 'Нет данных о цене или шаге.');

        const vol = price * lotSize;
        const tickCost = minStep * lotSize;
        const makerRub = vol * (feeLimit / 100);
        const takerRub = vol * (feeMarket / 100);

        const info = `
            <div class="result-row"><span>Бумага:</span><strong>${shortName}</strong></div>
            <div class="result-row"><span>Цена / Лот:</span><span>${price.toFixed(dec)} ₽ / ${lotSize} шт.</span></div>
            <div class="result-row"><span>Шаг / 1 тик (лот):</span><strong>${minStep} ₽ / ${fmtNum(tickCost, 4)} ₽</strong></div>
        `;

        renderResult('sh', info, makerRub, takerRub, tickCost);
    } catch (e) {
        showError('sh', e.message);
    }
}

async function calcFutures() {
    const ticker = document.getElementById('fut-ticker').value.trim().toUpperCase();
    const makerRub = parseFloat(document.getElementById('fut-maker').value) || 0;
    const takerAdd = parseFloat(document.getElementById('fut-taker-add').value) || 0;
    const takerMult = parseFloat(document.getElementById('fut-taker-mult').value) || 0;

    if (!ticker) return showError('fut', 'Введите тикер фьючерса.');

    const url = `${MOEX_HOST}/iss/engines/futures/markets/forts/boards/RFUD/securities/${ticker}.json?iss.meta=off&iss.only=securities,marketdata&securities.columns=SHORTNAME,PREVPRICE,MINSTEP,STEPPRICE,BUYSELLFEE,DECIMALS&marketdata.columns=LAST`;

    try {
        const res = await fetch(url);
        if (!res.ok) throw new Error('Ошибка сети MOEX');
        const { securities, marketdata } = await res.json();

        if (!securities.data.length) return showError('fut', `Контракт "${ticker}" не найден на FORTS.`);

        const [shortName, prevPrice, minStep, stepPrice, moexFee = 0, decimals] = securities.data[0];
        const [lastPrice] = marketdata.data[0];
        const price = lastPrice ?? prevPrice;
        const dec = typeof decimals === 'number' ? decimals : 2;

        if (price === null || !minStep || !stepPrice) return showError('fut', 'Нет данных о цене или STEPPRICE.');

        const feeInput = document.getElementById('fut-exch-fee');
        if (ticker !== lastFutTicker || feeInput.value === '') {
            feeInput.value = moexFee;
            lastFutTicker = ticker;
        }
        const parsedFee = parseFloat(feeInput.value);
        const exchFee = Number.isNaN(parsedFee) ? moexFee : parsedFee;
        const takerRub = exchFee * (takerMult / 100) + takerAdd;

        const info = `
            <div class="result-row"><span>Контракт:</span><strong>${shortName}</strong></div>
            <div class="result-row"><span>Цена / Сбор MOEX:</span><span>${price.toFixed(dec)} пт. / ${exchFee.toFixed(2)} ₽</span></div>
            <div class="result-row"><span>Шаг / Цена тика:</span><strong>${minStep} пт. / ${fmtNum(stepPrice, 4)} ₽</strong></div>
        `;

        renderResult('fut', info, makerRub, takerRub, stepPrice);
    } catch (e) {
        showError('fut', e.message);
    }
}

async function calcCurrency() {
    const visualName = document.getElementById('cur-ticker').value.trim().toUpperCase();
    const lots = parseInt(document.getElementById('cur-lots').value, 10);
    const makerPct = parseFloat(document.getElementById('cur-maker').value) || 0;
    const takerPct = parseFloat(document.getElementById('cur-taker').value) || 0;

    if (!visualName || Number.isNaN(lots) || lots < 1) return showError('cur', 'Проверьте тикер и количество лотов.');

    const curList = await loadMarketList('cur');
    const matched = curList.find(
        ({ display, secid }) => display.toUpperCase() === visualName || secid.toUpperCase() === visualName
    );
    const apiTicker = matched ? matched.secid : visualName;

    const url = `${MOEX_HOST}/iss/engines/currency/markets/selt/boards/CETS/securities/${apiTicker}.json?iss.meta=off&iss.only=securities,marketdata&securities.columns=SHORTNAME,LOTSIZE,PREVPRICE,MINSTEP,DECIMALS&marketdata.columns=LAST`;

    try {
        const res = await fetch(url);
        if (!res.ok) throw new Error('Ошибка сети MOEX');
        const { securities, marketdata } = await res.json();

        if (!securities.data.length) return showError('cur', `Пара "${visualName}" не найдена на CETS.`);

        const [shortName, lotSize, prevPrice, minStep, decimals] = securities.data[0];
        const [lastPrice] = marketdata.data[0];
        const price = lastPrice ?? prevPrice;
        const dec = typeof decimals === 'number' ? decimals : 4;

        if (price === null || !minStep || !lotSize) return showError('cur', 'Нет данных о курсе или шаге.');

        const vol = price * lotSize * lots;
        const tickCost = minStep * lotSize * lots;

        const isUsdOrEur = /USD|EUR/i.test(`${shortName} ${visualName} ${apiTicker}`);
        const baseSmallLotFee = isUsdOrEur ? 100 : 50;
        const smallLotFee = lots < 50 ? baseSmallLotFee : 0;

        const info = `
            <div class="result-row"><span>Инструмент:</span><strong>${shortName}</strong></div>
            <div class="result-row"><span>Курс / Объем:</span><span>${price.toFixed(dec)} ₽ / ${Math.round(vol).toLocaleString('ru-RU')} ₽</span></div>
            <div class="result-row"><span>Цена тика (${lots} лот.):</span><strong>${fmtNum(tickCost, 4)} ₽${smallLotFee > 0 ? ` (+${smallLotFee}₽ фикс)` : ''}</strong></div>
        `;

        const oneLotVol = price * lotSize;
        const oneLotTickCost = minStep * lotSize;
        renderResult('cur', info, vol * (makerPct / 100) + smallLotFee, vol * (takerPct / 100) + smallLotFee, tickCost, {
            makerRub: oneLotVol * (makerPct / 100),
            takerRub: oneLotVol * (takerPct / 100),
            tickCost: oneLotTickCost,
            smallLotFee: baseSmallLotFee
        });
    } catch (e) {
        showError('cur', e.message);
    }
}

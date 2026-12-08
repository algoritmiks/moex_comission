const MOEX_HOST = 'https://iss.moex.com';
const STORAGE_KEY = 'moex_calc_settings_v1';

const SECURITIES_CACHE = { sh: [], fut: [], cur: [] };
const CACHE_PROMISES = { sh: null, fut: null, cur: null };
let RAW_CUR_ROWS = [];
let lastFutTicker = '';

const DEFAULT_SETTINGS = {
    'sh-limit': '0.01',
    'sh-market': '0.04',
    'fut-maker': '0.14',
    'fut-taker-add': '0.18',
    'fut-taker-mult': '180',
    'cur-lots': '50',
    'cur-maker': '0.0013',
    'cur-taker': '0.0065',
    'cur-show-swaps': false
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
            return [id, el?.type === 'checkbox' ? el.checked : el?.value];
        })
    );
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {}
};

const loadSettings = () => {
    let saved = {};
    try {
        saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch {}

    Object.entries(DEFAULT_SETTINGS).forEach(([id, defVal]) => {
        const el = document.getElementById(id);
        if (!el) return;
        const val = id in saved ? saved[id] : defVal;
        el.type === 'checkbox' ? (el.checked = Boolean(val)) : (el.value = val);
    });
};

const resetDefaults = () => {
    try {
        localStorage.removeItem(STORAGE_KEY);
    } catch {}
    loadSettings();
    rebuildCurrencyCache();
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
            sub: secid,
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

const renderResult = (prefix, infoRowsHtml, makerRub, takerRub, tickCost) => {
    document.getElementById(`${prefix}-error`).style.display = 'none';

    const makerTicks = makerRub / tickCost;
    const takerTicks = takerRub / tickCost;
    const comboRub = makerRub + takerRub;
    const comboTicks = comboRub / tickCost;

    const resEl = document.getElementById(`${prefix}-result`);
    resEl.innerHTML = `
        ${infoRowsHtml}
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
    resEl.style.display = 'block';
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
        const info = `
            <div class="result-row"><span>Бумага:</span><strong>${shortName}</strong></div>
            <div class="result-row"><span>Цена / Лот:</span><span>${price.toFixed(dec)} ₽ / ${lotSize} шт.</span></div>
            <div class="result-row"><span>Шаг / 1 тик (лот):</span><strong>${minStep} ₽ / ${fmtNum(tickCost, 4)} ₽</strong></div>
        `;

        renderResult('sh', info, vol * (feeLimit / 100), vol * (feeMarket / 100), tickCost);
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
        const smallLotFee = lots < 50 ? (isUsdOrEur ? 100 : 50) : 0;

        const info = `
            <div class="result-row"><span>Инструмент:</span><strong>${shortName}</strong></div>
            <div class="result-row"><span>Курс / Объем:</span><span>${price.toFixed(dec)} ₽ / ${Math.round(vol).toLocaleString('ru-RU')} ₽</span></div>
            <div class="result-row"><span>Цена тика (${lots} лот.):</span><strong>${fmtNum(tickCost, 4)} ₽${smallLotFee > 0 ? ` (+${smallLotFee}₽ фикс)` : ''}</strong></div>
        `;

        renderResult('cur', info, vol * (makerPct / 100) + smallLotFee, vol * (takerPct / 100) + smallLotFee, tickCost);
    } catch (e) {
        showError('cur', e.message);
    }
}

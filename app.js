var MOEX_HOST = 'https://iss.' + 'moex.com';
var STORAGE_KEY = 'moex_calc_settings_v1';
var SECURITIES_CACHE = { sh: [], fut: [], cur: [] };
var CACHE_PROMISES = { sh: null, fut: null, cur: null };
var RAW_CUR_ROWS = [];

var DEFAULT_SETTINGS = {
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

function saveSettings() {
    var data = {};
    for (var id in DEFAULT_SETTINGS) {
        var el = document.getElementById(id);
        if (!el) continue;
        data[id] = el.type === 'checkbox' ? el.checked : el.value;
    }
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (e) {}
}

function loadSettings() {
    var saved = null;
    try {
        var raw = localStorage.getItem(STORAGE_KEY);
        if (raw) saved = JSON.parse(raw);
    } catch (e) {}

    for (var id in DEFAULT_SETTINGS) {
        var el = document.getElementById(id);
        if (!el) continue;
        var val = (saved && saved.hasOwnProperty(id)) ? saved[id] : DEFAULT_SETTINGS[id];
        if (el.type === 'checkbox') {
            el.checked = Boolean(val);
        } else {
            el.value = val;
        }
    }
}

function resetDefaults() {
    try {
        localStorage.removeItem(STORAGE_KEY);
    } catch (e) {}
    loadSettings();
    rebuildCurrencyCache();
}

function rebuildCurrencyCache() {
    var showSwaps = document.getElementById('cur-show-swaps').checked;
    SECURITIES_CACHE.cur = RAW_CUR_ROWS.filter(function(r) {
        if (showSwaps) return true;
        var name = (r[1] || '').toUpperCase();
        return name.endsWith('_TOD') || name.endsWith('_TOM');
    }).map(function(r) {
        return { display: r[1] || r[0], sub: r[0], secid: r[0] };
    });
}

function onSwapToggle() {
    saveSettings();
    rebuildCurrencyCache();
    var input = document.getElementById('cur-ticker');
    input.focus();
    input.dispatchEvent(new Event('input'));
}

function loadMarketList(type) {
    if (CACHE_PROMISES[type]) return CACHE_PROMISES[type];

    var url = '';
    if (type === 'sh') {
        url = MOEX_HOST + '/iss/engines/stock/markets/shares/boards/TQBR/securities.json?iss.meta=off&iss.only=securities&securities.columns=SECID,SHORTNAME';
    } else if (type === 'fut') {
        url = MOEX_HOST + '/iss/engines/futures/markets/forts/boards/RFUD/securities.json?iss.meta=off&iss.only=securities&securities.columns=SECID,SHORTNAME';
    } else if (type === 'cur') {
        url = MOEX_HOST + '/iss/engines/currency/markets/selt/boards/CETS/securities.json?iss.meta=off&iss.only=securities&securities.columns=SECID,SHORTNAME';
    }

    CACHE_PROMISES[type] = fetch(url)
        .then(function(res) {
            if (!res.ok) throw new Error('Ошибка загрузки справочника');
            return res.json();
        })
        .then(function(data) {
            var rows = data.securities.data || [];
            if (type === 'cur') {
                RAW_CUR_ROWS = rows;
                rebuildCurrencyCache();
            } else {
                SECURITIES_CACHE[type] = rows.map(function(r) {
                    return { display: r[0], sub: r[1] || '', secid: r[0] };
                });
            }
            return SECURITIES_CACHE[type];
        })
        .catch(function() {
            CACHE_PROMISES[type] = null;
            return [];
        });

    return CACHE_PROMISES[type];
}

function setupAutocomplete(type, calcFn) {
    var input = document.getElementById(type + '-ticker');
    var dropdown = document.getElementById(type + '-dropdown');

    function renderDropdown() {
        var query = input.value.trim().toLowerCase();
        dropdown.innerHTML = '';

        var list = SECURITIES_CACHE[type];
        if (!list.length) {
            dropdown.innerHTML = '<div class="dropdown-status">Загрузка актуального списка MOEX...</div>';
            dropdown.style.display = 'block';
            loadMarketList(type).then(function(loaded) {
                if (loaded.length && document.activeElement === input) {
                    renderDropdown();
                }
            });
            return;
        }

        var filtered = query === '' ? list.slice(0, 40) : list.filter(function(item) {
            return item.display.toLowerCase().indexOf(query) !== -1 ||
                   item.sub.toLowerCase().indexOf(query) !== -1;
        }).slice(0, 40);

        if (!filtered.length) {
            dropdown.innerHTML = '<div class="dropdown-status">Ничего не найдено</div>';
            dropdown.style.display = 'block';
            return;
        }

        for (var i = 0; i < filtered.length; i++) {
            (function(item) {
                var div = document.createElement('div');
                div.className = 'dropdown-item';
                div.innerHTML = '<span class="dropdown-ticker">' + item.display + '</span><span class="dropdown-name">' + item.sub + '</span>';
                div.onmousedown = function(e) {
                    e.preventDefault();
                    input.value = item.display;
                    dropdown.style.display = 'none';
                    calcFn();
                };
                dropdown.appendChild(div);
            })(filtered[i]);
        }
        dropdown.style.display = 'block';
    }

    input.addEventListener('focus', renderDropdown);
    input.addEventListener('input', renderDropdown);
    input.addEventListener('blur', function() {
        setTimeout(function() { dropdown.style.display = 'none'; }, 150);
    });
    input.addEventListener('keydown', function(e) {
        if (e.key === 'Enter') {
            dropdown.style.display = 'none';
            calcFn();
        }
    });
}
window.addEventListener('DOMContentLoaded', function() {
    loadSettings();
    for (var id in DEFAULT_SETTINGS) {
        var el = document.getElementById(id);
        if (el && el.type !== 'checkbox') {
            el.addEventListener('input', saveSettings);
            el.addEventListener('change', saveSettings);
        }
    }

    setupAutocomplete('sh', calcShares);
    setupAutocomplete('fut', calcFutures);
    setupAutocomplete('cur', calcCurrency);

    loadMarketList('sh');
    loadMarketList('fut');
    loadMarketList('cur');
});

function fmtNum(num, maxDec) {
    return Number(num.toFixed(maxDec)).toString();
}

function showError(prefix, msg) {
    var errEl = document.getElementById(prefix + '-error');
    var resEl = document.getElementById(prefix + '-result');
    resEl.style.display = 'none';
    errEl.textContent = msg;
    errEl.style.display = 'block';
}

function renderResult(prefix, infoRowsHtml, makerRub, takerRub, tickCost) {
    var errEl = document.getElementById(prefix + '-error');
    var resEl = document.getElementById(prefix + '-result');
    errEl.style.display = 'none';

    var makerTicks = makerRub / tickCost;
    var takerTicks = takerRub / tickCost;
    var comboRub = makerRub + takerRub;
    var comboTicks = comboRub / tickCost;

    var html = infoRowsHtml +
        '<div class="fee-blocks">' +
            '<div class="fee-box">' +
                '<div class="fee-box-title">Мейкер (Лимит)</div>' +
                '<div class="fee-ticks">' + makerTicks.toFixed(2) + ' тика</div>' +
                '<div class="fee-round">Круг: ' + (makerTicks * 2).toFixed(2) + ' тика</div>' +
                '<div class="fee-rub">1 ст.: ' + fmtNum(makerRub, 4) + ' ₽</div>' +
            '</div>' +
            '<div class="fee-box">' +
                '<div class="fee-box-title">Тейкер (Рынок)</div>' +
                '<div class="fee-ticks">' + takerTicks.toFixed(2) + ' тика</div>' +
                '<div class="fee-round">Круг: ' + (takerTicks * 2).toFixed(2) + ' тика</div>' +
                '<div class="fee-rub">1 ст.: ' + fmtNum(takerRub, 4) + ' ₽</div>' +
            '</div>' +
        '</div>' +
        '<div class="combo-box">' +
            '<strong>Вход лимит + выход рынок:</strong> ' +
            comboTicks.toFixed(2) + ' тика (нужно закрыть: <strong>' + Math.ceil(comboTicks) + ' тик.</strong> / ' + comboRub.toFixed(2) + ' ₽)' +
        '</div>';

    resEl.innerHTML = html;
    resEl.style.display = 'block';
}

async function calcShares() {
    var ticker = document.getElementById('sh-ticker').value.trim().toUpperCase();
    var feeLimit = parseFloat(document.getElementById('sh-limit').value) || 0;
    var feeMarket = parseFloat(document.getElementById('sh-market').value) || 0;

    if (!ticker) return showError('sh', 'Введите тикер акции.');

    var url = MOEX_HOST + '/iss/engines/stock/markets/shares/boards/TQBR/securities/' + ticker +
              '.json?iss.meta=off&iss.only=securities,marketdata&securities.columns=SHORTNAME,LOTSIZE,PREVPRICE,MINSTEP,DECIMALS&marketdata.columns=LAST';

    try {
        var res = await fetch(url);
        if (!res.ok) throw new Error('Ошибка сети MOEX');
        var data = await res.json();

        if (!data.securities.data.length) return showError('sh', 'Тикер "' + ticker + '" не найден на TQBR.');

        var sec = data.securities.data[0];
        var mkt = data.marketdata.data[0];
        var price = mkt[0] !== null ? mkt[0] : sec[2];
        var lotSize = sec[1];
        var minStep = sec[3];
        var dec = typeof sec[4] === 'number' ? sec[4] : 2;

        if (price === null || !minStep || !lotSize) return showError('sh', 'Нет данных о цене или шаге.');

        var vol = price * lotSize;
        var tickCost = minStep * lotSize;

        var info =
            '<div class="result-row"><span>Бумага:</span><strong>' + sec[0] + '</strong></div>' +
            '<div class="result-row"><span>Цена / Лот:</span><span>' + price.toFixed(dec) + ' ₽ / ' + lotSize + ' шт.</span></div>' +
            '<div class="result-row"><span>Шаг / 1 тик (лот):</span><strong>' + minStep + ' ₽ / ' + fmtNum(tickCost, 4) + ' ₽</strong></div>';

        renderResult('sh', info, vol * (feeLimit / 100), vol * (feeMarket / 100), tickCost);
    } catch (e) {
        showError('sh', e.message);
    }
}

var lastFutTicker = '';
async function calcFutures() {
    var ticker = document.getElementById('fut-ticker').value.trim().toUpperCase();
    var makerRub = parseFloat(document.getElementById('fut-maker').value) || 0;
    var takerAdd = parseFloat(document.getElementById('fut-taker-add').value) || 0;
    var takerMult = parseFloat(document.getElementById('fut-taker-mult').value) || 0;

    if (!ticker) return showError('fut', 'Введите тикер фьючерса.');

    var url = MOEX_HOST + '/iss/engines/futures/markets/forts/boards/RFUD/securities/' + ticker +
              '.json?iss.meta=off&iss.only=securities,marketdata&securities.columns=SHORTNAME,PREVPRICE,MINSTEP,STEPPRICE,BUYSELLFEE,DECIMALS&marketdata.columns=LAST';

    try {
        var res = await fetch(url);
        if (!res.ok) throw new Error('Ошибка сети MOEX');
        var data = await res.json();

        if (!data.securities.data.length) return showError('fut', 'Контракт "' + ticker + '" не найден на FORTS.');

        var sec = data.securities.data[0];
        var mkt = data.marketdata.data[0];
        var price = mkt[0] !== null ? mkt[0] : sec[1];
        var minStep = sec[2];
        var stepPrice = sec[3];
        var moexFee = sec[4] || 0;
        var dec = typeof sec[5] === 'number' ? sec[5] : 2;

        if (price === null || !minStep || !stepPrice) return showError('fut', 'Нет данных о цене или STEPPRICE.');

        var feeInput = document.getElementById('fut-exch-fee');
        if (ticker !== lastFutTicker || feeInput.value === '') {
            feeInput.value = moexFee;
            lastFutTicker = ticker;
        }
        var exchFee = parseFloat(feeInput.value);
        if (isNaN(exchFee)) exchFee = moexFee;

        var takerRub = exchFee * (takerMult / 100) + takerAdd;

        var info =
            '<div class="result-row"><span>Контракт:</span><strong>' + sec[0] + '</strong></div>' +
            '<div class="result-row"><span>Цена / Сбор MOEX:</span><span>' + price.toFixed(dec) + ' пт. / ' + exchFee.toFixed(2) + ' ₽</span></div>' +
            '<div class="result-row"><span>Шаг / Цена тика:</span><strong>' + minStep + ' пт. / ' + fmtNum(stepPrice, 4) + ' ₽</strong></div>';

        renderResult('fut', info, makerRub, takerRub, stepPrice);
    } catch (e) {
        showError('fut', e.message);
    }
}

async function calcCurrency() {
    var visualName = document.getElementById('cur-ticker').value.trim().toUpperCase();
    var lots = parseInt(document.getElementById('cur-lots').value, 10);
    var makerPct = parseFloat(document.getElementById('cur-maker').value) || 0;
    var takerPct = parseFloat(document.getElementById('cur-taker').value) || 0;

    if (!visualName || isNaN(lots) || lots < 1) return showError('cur', 'Проверьте тикер и количество лотов.');

    var curList = await loadMarketList('cur');
    var apiTicker = visualName;
    for (var i = 0; i < curList.length; i++) {
        if (curList[i].display.toUpperCase() === visualName || curList[i].secid.toUpperCase() === visualName) {
            apiTicker = curList[i].secid;
            break;
        }
    }

    var url = MOEX_HOST + '/iss/engines/currency/markets/selt/boards/CETS/securities/' + apiTicker +
              '.json?iss.meta=off&iss.only=securities,marketdata&securities.columns=SHORTNAME,LOTSIZE,PREVPRICE,MINSTEP,DECIMALS&marketdata.columns=LAST';

    try {
        var res = await fetch(url);
        if (!res.ok) throw new Error('Ошибка сети MOEX');
        var data = await res.json();

        if (!data.securities.data.length) return showError('cur', 'Пара "' + visualName + '" не найдена на CETS.');

        var sec = data.securities.data[0];
        var mkt = data.marketdata.data[0];
        var price = mkt[0] !== null ? mkt[0] : sec[2];
        var lotSize = sec[1];
        var minStep = sec[3];
        var dec = typeof sec[4] === 'number' ? sec[4] : 4;

        if (price === null || !minStep || !lotSize) return showError('cur', 'Нет данных о курсе или шаге.');

        var vol = price * lotSize * lots;
        var tickCost = minStep * lotSize * lots;

        var smallLotFee = 0;
        if (lots < 50) {
            var checkStr = (sec[0] + ' ' + visualName + ' ' + apiTicker).toUpperCase();
            var isUsdOrEur = checkStr.indexOf('USD') !== -1 || checkStr.indexOf('EUR') !== -1;
            smallLotFee = isUsdOrEur ? 100 : 50;
        }

        var makerRub = vol * (makerPct / 100) + smallLotFee;
        var takerRub = vol * (takerPct / 100) + smallLotFee;

        var info =
            '<div class="result-row"><span>Инструмент:</span><strong>' + sec[0] + '</strong></div>' +
            '<div class="result-row"><span>Курс / Объем:</span><span>' + price.toFixed(dec) + ' ₽ / ' + Math.round(vol).toLocaleString('ru-RU') + ' ₽</span></div>' +
            '<div class="result-row"><span>Цена тика (' + lots + ' лот.):</span><strong>' + fmtNum(tickCost, 4) + ' ₽' + (smallLotFee > 0 ? ' (+' + smallLotFee + '₽ фикс)' : '') + '</strong></div>';

        renderResult('cur', info, makerRub, takerRub, tickCost);
    } catch (e) {
        showError('cur', e.message);
    }
}

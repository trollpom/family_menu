import { pathToFileURL } from 'node:url';

const sandbox = 'https://b2b-api-gateway.uat.ya.magnit.ru/api';

async function request(fetcher, path, operation, init) {
  let response;
  try {
    response = await fetcher(sandbox + path, {
      ...init, redirect: 'error', signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new Error(`Тестовый API Магнита недоступен (${operation}).`);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`${operation}: Магнит вернул HTTP ${response.status}.`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error(`${operation}: Магнит вернул ответ вне формата JSON.`);
  }
}

function indexItems(payload, skus, operation) {
  if (!Array.isArray(payload?.items)) throw new Error(`${operation}: нет списка товаров.`);
  const found = new Map();
  for (const item of payload.items) {
    if (!skus.has(item?.good_id)) continue;
    if (found.has(item.good_id)) throw new Error(`${operation}: API вернул повтор артикула ${item.good_id}.`);
    found.set(item.good_id, item);
  }
  return found;
}

export async function checkMagnitSandbox(storeId, goods, env = process.env, fetcher = fetch) {
  if (typeof storeId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(storeId) || !goods.length ||
      goods.some(sku => typeof sku !== 'string' || !sku.trim() || sku.length > 128 || /[\x00-\x1f\x7f]/.test(sku))) {
    throw new Error('Укажите код тестового магазина и хотя бы один артикул B2B.');
  }
  const { MAGNIT_B2B_TEST_CLIENT_ID: clientId, MAGNIT_B2B_TEST_CLIENT_SECRET: clientSecret,
    MAGNIT_B2B_TEST_SCOPE: scope } = env;
  if (!clientId?.trim() || !clientSecret?.trim() || !scope?.trim()) {
    throw new Error('Нужны выданные Магнитом тестовые client_id, client_secret и scope. См. docs/magnit-b2b.md.');
  }
  const auth = await request(fetcher, '/v2/oauth/token', 'Авторизация', {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, scope, grant_type: 'client_credentials' }),
  });
  if (typeof auth?.access_token !== 'string' || !/^\S+$/.test(auth.access_token)) {
    throw new Error('Авторизация: Магнит не вернул токен доступа.');
  }

  const init = { headers: { Authorization: `Bearer ${auth.access_token}`, Accept: 'application/json' } };
  const storePath = `/v1/nomenclature/stores/${storeId}`;
  const [prices, stocks] = await Promise.all([
    request(fetcher, `${storePath}/prices`, 'Цены', init),
    request(fetcher, `${storePath}/stocks`, 'Остатки', init),
  ]);
  const skus = new Set(goods);
  const byPrice = indexItems(prices, skus, 'Цены');
  const byStock = indexItems(stocks, skus, 'Остатки');
  if (!Number.isSafeInteger(stocks.timestamp) || stocks.timestamp <= 0) {
    throw new Error('Остатки: Магнит не вернул время проверки.');
  }
  return {
    storeId, stockTimestamp: stocks.timestamp,
    items: [...skus].map(goodId => {
      const base = byPrice.get(goodId)?.base;
      const quantity = byStock.get(goodId)?.quantity;
      return {
        goodId,
        basePriceKopecks: base?.currency === 'RUB' && Number.isSafeInteger(base.value) && base.value > 0 ? base.value : null,
        stockQuantity: Number.isFinite(quantity) && quantity >= 0 ? quantity : null,
      };
    }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [storeId, ...goods] = process.argv.slice(2);
  if (storeId === '--help') {
    console.log('node scripts/check-magnit-b2b.mjs <код тестового магазина> <артикул B2B> [...]');
  } else {
    try { console.log(JSON.stringify(await checkMagnitSandbox(storeId, goods), null, 2)); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}

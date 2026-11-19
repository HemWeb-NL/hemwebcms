'use strict';
// AliExpress dropshipping (AliExpress Open Platform, api-sg.aliexpress.com). You need an app with the "Dropshipping"
// API (openservice.aliexpress.com → App Console): its App Key and App Secret. The shop owner then connects their
// AliExpress buyer account once ("Connect AliExpress": OAuth), which gives an access token (refreshed automatically).
// Every call is signed: HMAC-SHA256 with the app secret over the sorted parameters (for /auth/… calls the API path
// first), upper-case hex. Prices come in the shop's currency (target_currency).
// Orders: aliexpress.ds.order.create, paid at once (try_to_pay, with the payment method saved in AliExpress) or left
// unpaid (draft: pay it in AliExpress → My orders).
const crypto = require('crypto');
const { cents, list, text, httpsUrl, SupplierError, mockUrl } = require('./common');
const { call } = require('../../shop/payments/http');

const NAME = 'AliExpress';
const GW = 'https://api-sg.aliexpress.com';

function sign(secret, params, apiPath = '') {
  const s = apiPath + Object.keys(params).filter((k) => k !== 'sign' && params[k] !== undefined && params[k] !== null && params[k] !== '').sort().map((k) => k + params[k]).join('');
  return crypto.createHmac('sha256', secret).update(s, 'utf8').digest('hex').toUpperCase();
}
const stringify = (v) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : v);

async function raw(cfg, url, params, apiPath) {
  const p = { app_key: cfg.app_key, timestamp: String(Date.now()), sign_method: 'sha256', ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, stringify(v)])) };
  p.sign = sign(cfg.app_secret, p, apiPath);
  let r;
  try { r = await call(NAME, mockUrl(url), { method: 'POST', form: p, timeout: 30000 }); }
  catch (e) { throw new SupplierError(e.message, e.status || 502); }
  const er = r && (r.error_response || (r.code && r.code !== '0' && r.code !== 0 && r.message ? r : null));
  if (er) throw new SupplierError(`${NAME}: ${er.msg || er.message || er.sub_msg || er.code}`);
  return r;
}

async function session(cfg, ctx) {
  const t = ctx.store.get('aliexpress') || {};
  if (cfg.access_token && !t.access_token) return cfg.access_token;   // pasted by hand
  if (!t.access_token || t.app_key !== cfg.app_key) throw new SupplierError(`${NAME}: connect your AliExpress account first (Dropshipping → Settings → Connect AliExpress)`);
  if (t.expires_at && t.expires_at < Date.now() + 3600e3 && t.refresh_token) {
    const r = await raw(cfg, GW + '/rest/auth/token/refresh', { refresh_token: t.refresh_token }, '/auth/token/refresh');
    if (r.access_token) { const n = { app_key: cfg.app_key, access_token: r.access_token, refresh_token: r.refresh_token || t.refresh_token, expires_at: Date.now() + (+r.expires_in || 0) * 1000 || +r.expire_time || 0, account: r.account || t.account }; ctx.store.set('aliexpress', n); return n.access_token; }
  }
  return t.access_token;
}
async function ae(cfg, ctx, method, params) {
  const r = await raw(cfg, GW + '/sync', { method, session: await session(cfg, ctx), ...params });
  const key = method.replace(/\./g, '_') + '_response';
  return r[key] || r;
}

// the JSON of a list that AliExpress wraps as { thing_d_t_o: [...] } or { thing: [...] }
const unwrap = (v) => { if (Array.isArray(v)) return v; if (v && typeof v === 'object') { const k = Object.keys(v).find((x) => Array.isArray(v[x])); return k ? v[k] : [v]; } return []; };

module.exports = {
  id: 'aliexpress', name: NAME, currency: 'EUR', site: 'https://www.aliexpress.com',
  help: 'Create an app with the Dropshipping API at openservice.aliexpress.com (App Console) and fill in its App Key and App Secret. Then click "Connect AliExpress" and sign in with the AliExpress account that places the orders. Set the callback URL of your app to the address shown under Connect.',
  fields: [
    { name: 'app_key', label: 'App Key' },
    { name: 'app_secret', label: 'App Secret', secret: true },
    { name: 'access_token', label: 'Access token (optional: only when you got one another way)', secret: true },
  ],
  ready: (cfg) => Boolean(cfg.app_key && cfg.app_secret),
  oauth: true,
  authorizeUrl: (cfg, redirect, state) => `${GW}/oauth/authorize?response_type=code&force_auth=true&redirect_uri=${encodeURIComponent(redirect)}&client_id=${encodeURIComponent(cfg.app_key)}&state=${encodeURIComponent(state)}`,
  async connect(cfg, code, ctx) {
    const r = await raw(cfg, GW + '/rest/auth/token/create', { code }, '/auth/token/create');
    if (!r.access_token) throw new SupplierError(`${NAME}: ${r.message || 'the authorisation code was not accepted'}`);
    ctx.store.set('aliexpress', { app_key: cfg.app_key, access_token: r.access_token, refresh_token: r.refresh_token || '', expires_at: Date.now() + (+r.expires_in || 0) * 1000 || +r.expire_time || 0, account: r.account || r.user_nick || '' });
    return { message: `AliExpress connected${r.account ? ` (${r.account})` : ''}` };
  },
  async test(cfg, ctx) {
    await session(cfg, ctx);
    await module.exports.search(cfg, { q: 'phone case', page: 1 }, ctx);
    return { message: 'Connected to AliExpress' };
  },

  async search(cfg, { q, page = 1 }, ctx) {
    const r = await ae(cfg, ctx, 'aliexpress.ds.text.search', { keyWord: q || '', local: 'en_US', countryCode: ctx.country || 'NL', currency: ctx.currency || 'EUR', pageSize: 20, pageIndex: page });
    const data = r.data || (r.result && r.result.data) || r.result || {};
    const prods = unwrap(data.products || data.product_list || []);
    return {
      items: prods.map((p) => ({ id: String(p.itemId || p.product_id || p.productId), title: text(p.title || p.subject, 150), image: httpsUrl(p.itemMainPic || p.product_main_image_url || p.imageUrl), cost_cents: cents(p.targetSalePrice || p.salePrice || p.target_sale_price), currency: ctx.currency || 'EUR' })).filter((p) => p.id && p.id !== 'undefined'),
      page: +page, more: prods.length >= 20,
    };
  },

  async product(cfg, id, ctx) {
    const r = await ae(cfg, ctx, 'aliexpress.ds.product.get', { product_id: id, ship_to_country: ctx.country || 'NL', target_currency: ctx.currency || 'EUR', target_language: (ctx.lang || 'en').toUpperCase() });
    const res = r.result || r;
    const base = res.ae_item_base_info_dto || {};
    if (!base.subject && !res.ae_item_sku_info_dtos) throw new SupplierError(`${NAME}: product ${id} not found or not available for dropshipping to ${ctx.country || 'NL'}`, 404);
    const images = String((res.ae_multimedia_info_dto || {}).image_urls || '').split(';').map(httpsUrl).filter(Boolean);
    const skus = unwrap(res.ae_item_sku_info_dtos);
    return {
      id: String(base.product_id || id), title: text(base.subject, 150), description: String(base.detail || base.mobile_detail || ''), images, currency: base.currency_code || ctx.currency || 'EUR',
      url: `https://www.aliexpress.com/item/${encodeURIComponent(id)}.html`,
      variants: skus.map((s) => {
        const props = unwrap(s.ae_sku_property_dtos);
        return { id: String(s.sku_attr || s.id || s.sku_id), sku: String(s.sku_id || s.sku_code || ''), name: props.map((p) => p.property_value_definition_name || p.sku_property_value).filter(Boolean).join(' / '),
          cost_cents: cents(s.offer_sale_price || s.sku_price), stock: s.sku_available_stock !== undefined ? +s.sku_available_stock : null, image: httpsUrl((props.find((p) => p.sku_image) || {}).sku_image) };
      }),
    };
  },

  async shipping(cfg, { country, line }, ctx) {
    const r = await ae(cfg, ctx, 'aliexpress.ds.freight.query', { queryDeliveryReq: { quantity: line.qty, shipToCountry: country, productId: line.product_id, selectedSkuId: line.sku || undefined, language: 'en_US', currency: ctx.currency || 'EUR', locale: 'en_US' } });
    const res = r.result || r;
    const opts = unwrap(res.delivery_options).map((o) => ({ name: o.code || o.service_name, cents: o.free_shipping ? 0 : cents(o.shipping_fee_cent || o.shipping_fee_format || o.freight && o.freight.cent), days: o.delivery_date_desc || o.max_delivery_days })).filter((o) => o.name);
    if (!opts.length) return { name: '', cents: null };   // AliExpress picks one
    return opts.sort((a, b) => (a.cents ?? 1e9) - (b.cents ?? 1e9))[0];
  },

  async createOrder(cfg, { order, lines, auto }, ctx) {
    const c = order.customer || {};
    const items = [];
    for (const l of lines) {
      const ship = await module.exports.shipping(cfg, { country: c.country || 'NL', line: l }, ctx).catch(() => ({ name: '' }));
      items.push({ product_id: +l.product_id, product_count: l.qty, sku_attr: l.variant_id, logistics_service_name: ship.name || undefined, order_memo: `Order ${order.number}` });
    }
    const r = await ae(cfg, ctx, 'aliexpress.ds.order.create', {
      param_place_order_request4_open_api_d_t_o: { out_order_id: String(order.number), logistics_address: { address: c.street || '', address2: c.address2 || '', city: c.city || '', contact_person: c.name || '', full_name: c.name || '', country: c.country || 'NL', province: c.region || c.city || '', zip: c.postal_code || '', mobile_no: String(c.phone || '').replace(/[^\d]/g, '').slice(-12), phone_country: '' }, product_items: items },
      ds_extend_request: { payment: { pay_currency: ctx.currency || 'EUR', try_to_pay: auto ? 'true' : 'false' } },
    });
    const res = r.result || r;
    if (res.is_success === false || res.is_success === 'false') throw new SupplierError(`${NAME}: ${res.error_msg || res.error_code || 'the order was not placed'}`);
    const ids = unwrap(res.order_list).map((x) => (typeof x === 'object' ? x.number || x.order_id : x)).filter(Boolean).map(String);
    if (!ids.length) throw new SupplierError(`${NAME}: the order was not placed`);
    return { supplier_order_id: ids.join(','), status: auto ? 'confirmed' : 'draft', message: `AliExpress order ${ids.join(', ')}${auto ? ' placed and paid' : ' placed, not paid yet: pay it in AliExpress → My orders'}` };
  },
  async confirmOrder() { throw new SupplierError(`${NAME}: pay the order in AliExpress → My orders (the API can't pay an order afterwards)`); },
  async orderStatus(cfg, id, ctx) {
    const first = String(id).split(',')[0];
    const r = await ae(cfg, ctx, 'aliexpress.trade.ds.order.get', { single_order_query: { order_id: first } });
    const o = r.result || r;
    const logi = unwrap(o.logistics_info_list);
    return { status: text(o.order_status, 40), tracking: logi.map((l) => ({ carrier: text(l.logistics_service, 60), code: text(l.logistics_no, 80), url: l.logistics_no ? `https://global.cainiao.com/newDetail.htm?mailNoList=${encodeURIComponent(l.logistics_no)}` : '' })).filter((t) => t.code) };
  },
  _sign: sign,
};

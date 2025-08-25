// /.netlify/functions/usdsek  — Finnhub USD/SEK with ~20s cache
let cache = { t: 0, data: null };
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: CORS, body: "" };

  const TTL = 20_000; // 20s
  const now = Date.now();
  const force = event.queryStringParameters?.force === "1";

  try {
    if (!force && cache.data && (now - cache.t) < TTL) {
      return { statusCode: 200, headers: { "Content-Type":"application/json", ...CORS }, body: JSON.stringify({ ...cache.data, cached:true }) };
    }

    const key = process.env.FINNHUB_KEY;
    if (!key) return { statusCode: 500, headers: CORS, body: JSON.stringify({ error:"Missing FINNHUB_KEY" }) };

    const url = `https://finnhub.io/api/v1/forex/rates?base=USD&token=${key}`;
    const r = await fetch(url);
    const j = await r.json();       // { base: "USD", quote: { "SEK": <rate>, ... } }
    const rate = j?.quote?.SEK;

    if (!Number.isFinite(rate)) {
      if (cache.data) {
        return { statusCode: 200, headers: { "Content-Type":"application/json", ...CORS }, body: JSON.stringify({ ...cache.data, note:"Upstream issue; serving cached." }) };
      }
      return { statusCode: 502, headers: CORS, body: JSON.stringify({ error:"SEK not in response" }) };
    }

    const data = { pair:"USD/SEK", rate:Number(rate), source:"Finnhub (forex/rates)", ts:new Date().toISOString() };
    cache = { t: now, data };
    return { statusCode: 200, headers: { "Content-Type":"application/json", ...CORS }, body: JSON.stringify(data) };
  } catch (e) {
    if (cache.data) {
      return { statusCode: 200, headers: { "Content-Type":"application/json", ...CORS }, body: JSON.stringify({ ...cache.data, note:"Error upstream; serving cached." }) };
    }
    return { statusCode: 500, headers: CORS, body: JSON.stringify({ error:"usdsek function failed", message:e.message }) };
  }
};

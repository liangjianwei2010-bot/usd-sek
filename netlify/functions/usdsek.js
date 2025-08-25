// /.netlify/functions/usdsek
// Robust USD/SEK using Finnhub with fallback to candles (OANDA:USD_SEK)
// Caches for 20s to respect free-tier limits.

let cache = { t: 0, data: null };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: CORS, body: "" };
  }

  const TTL = 20_000; // 20 seconds
  const force = event.queryStringParameters?.force === "1";
  const now = Date.now();

  try {
    if (!force && cache.data && (now - cache.t) < TTL) {
      return ok({ ...cache.data, cached: true });
    }

    const key = process.env.FINNHUB_KEY;
    if (!key) return err(500, "Missing FINNHUB_KEY");

    // -------- Attempt 1: forex/rates (prefer)
    try {
      const r = await fetch(`https://finnhub.io/api/v1/forex/rates?base=USD&token=${key}`);
      const j = await r.json(); // shape: { base: "USD", quote: { SEK: <rate>, ... } }
      const rate = j?.quote?.SEK;
      if (isFinite(Number(rate))) {
        return saveAndReturn({
          pair: "USD/SEK",
          rate: Number(rate),
          source: "Finnhub (forex/rates)",
          ts: new Date().toISOString(),
        });
      }
    } catch (_) {
      // fallthrough to attempt 2
    }

    // -------- Attempt 2: candles for OANDA:USD_SEK (latest close)
    // get last ~2 hours 1-minute candles to ensure at least one datapoint
    const to = Math.floor(Date.now() / 1000);
    const from = to - 2 * 60 * 60;

    const r2 = await fetch(
      `https://finnhub.io/api/v1/forex/candle?symbol=OANDA:USD_SEK&resolution=1&from=${from}&to=${to}&token=${key}`
    );
    const j2 = await r2.json(); // { s: "ok", c: [close...], t: [timestamps...] }
    if (j2?.s === "ok" && Array.isArray(j2.c) && j2.c.length > 0) {
      const last = Number(j2.c[j2.c.length - 1]);
      if (isFinite(last)) {
        return saveAndReturn({
          pair: "USD/SEK",
          rate: last,
          source: "Finnhub (forex/candle OANDA:USD_SEK)",
          ts: new Date().toISOString(),
        });
      }
    }

    // If both attempts fail:
    return err(502, "Could not obtain USD/SEK from Finnhub (rates & candles failed)");

  } catch (e) {
    if (cache.data) {
      // serve cached on unexpected errors
      return ok({ ...cache.data, note: "Upstream error; serving cached." });
    }
    return err(500, `usdsek function failed: ${e.message}`);
  }

  // ---- helpers
  function ok(bodyObj) {
    return { statusCode: 200, headers: { "Content-Type": "application/json", ...CORS }, body: JSON.stringify(bodyObj) };
  }
  function err(code, message) {
    return { statusCode: code, headers: { "Content-Type": "application/json", ...CORS }, body: JSON.stringify({ error: message }) };
  }
  function saveAndReturn(data) {
    cache = { t: now, data };
    return ok(data);
  }
};

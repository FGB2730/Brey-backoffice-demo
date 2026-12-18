import { Router, type IRouter } from "express";
import { setAssetPrice, PriceValidationError } from "../services/prices";
import { logger } from "../lib/logger";
import { requireRole } from "../middlewares/auth";
import { assertProductAccess } from "../middlewares/product-guard";
import { parseBody, priceSchema } from "../lib/validation";

const router: IRouter = Router();

router.post("/prices", requireRole("operator", "admin"), async (req, res) => {
  try {
    const input = parseBody(res, priceSchema, req.body);
    if (!input) return;
    // productId is optional in priceSchema (prices are per-ticker, not product-scoped);
    // only check access if the caller explicitly supplies one.
    if (input.productId && !assertProductAccess(input.productId, res)) return;
    const p = await setAssetPrice(input);
    res.json(p);
  } catch (e) {
    if (e instanceof PriceValidationError) {
      res.status(e.httpStatus).json({ error: e.code, message: e.message });
      return;
    }
    logger.error(
      {
        err: e,
        productId: (req.body as { productId?: unknown })?.productId,
        ticker: (req.body as { ticker?: unknown })?.ticker,
        businessDate: (req.body as { businessDate?: unknown })?.businessDate,
      },
      "price registration failed",
    );
    res.status(500).json({
      error: "internal_error",
      message: "Erro interno ao registrar o preço. Verifique os logs.",
    });
  }
});

const TICKER_RE = /^[A-Z0-9]{1,20}$/;

router.get("/prices/fetch-yahoo", async (req, res) => {
  const ticker = typeof req.query.ticker === "string" ? req.query.ticker.toUpperCase() : "LFTS11";
  if (!TICKER_RE.test(ticker)) {
    return res.status(400).json({ error: "invalid_ticker", message: "Ticker inválido. Use apenas letras e números (até 20 caracteres)." });
  }
  const symbol = `${ticker}.SA`;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=1d&range=5d`;
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      logger.warn({ status: response.status, symbol }, "yahoo finance non-200");
      return res.status(502).json({ error: "upstream_error", message: "Yahoo Finance retornou um erro. Tente novamente." });
    }
    const data = (await response.json()) as {
      chart: {
        result: Array<{
          timestamp: number[];
          indicators: { quote: Array<{ close: (number | null)[] }> };
        }> | null;
        error?: { description: string } | null;
      };
    };
    const result = data.chart.result?.[0];
    if (!result) {
      return res.status(502).json({ error: "no_data", message: "Yahoo Finance não retornou dados para este ticker." });
    }
    const timestamps = result.timestamp;
    const closes = result.indicators.quote[0].close;

    const todayBR = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

    let businessDate: string | null = null;
    let closePrice: number | null = null;
    for (let i = timestamps.length - 1; i >= 0; i--) {
      const dateBR = new Date(timestamps[i] * 1000).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
      if (dateBR === todayBR) continue;
      if (closes[i] != null) {
        businessDate = dateBR;
        closePrice = closes[i];
        break;
      }
    }

    if (!businessDate || closePrice == null) {
      return res.status(404).json({ error: "no_completed_day", message: "Não foi possível encontrar um pregão completo nos últimos 5 dias úteis." });
    }

    return res.json({ ticker, businessDate, closePrice: closePrice.toFixed(2), source: "yahoo_finance" });
  } catch (e) {
    logger.error({ err: e, symbol }, "yahoo finance fetch failed");
    return res.status(502).json({ error: "fetch_failed", message: "Falha ao conectar ao Yahoo Finance. Verifique sua conexão e tente novamente." });
  }
});

export default router;

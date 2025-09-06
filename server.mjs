import express from "express";
import cors from "cors";
import * as tse from "tse-client";
import ARIMA from "arima";

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static("public"));

function yyyymmddToISO(d){
  const s = String(d);
  const y = +s.slice(0,4), m = +s.slice(4,6)-1, dd = +s.slice(6,8);
  const dt = new Date(Date.UTC(y,m,dd));
  return dt.toISOString().slice(0,10); // YYYY-MM-DD
}

async function fetchSeries(symbol, start){
  const settings = {
    columns: [[0,"date"], [6,"close"]],
    adjustPrices: 1, // تعدیل: افزایش سرمایه + سود نقدی
  };
  if (start) settings.startDate = start; // YYYYMMDD
  const { data, error } = await tse.getPrices([symbol], settings);
  if (error) throw new Error(error.title || "TSETMC fetch error");
  if (!data || !data[0] || !data[0].date?.length) throw new Error("داده‌ای یافت نشد");
  const datesISO = data[0].date.map(yyyymmddToISO);
  const closes   = data[0].close.map(Number);
  return { datesISO, closes };
}

function futureDates(lastISO, n){
  const [y,m,d] = lastISO.split("-").map(Number);
  const base = new Date(Date.UTC(y, m-1, d));
  const out = [];
  for (let i=1;i<=n;i++){
    const t = new Date(base);
    t.setUTCDate(t.getUTCDate()+i);
    out.push(t.toISOString().slice(0,10));
  }
  return out;
}

function forecastARIMA(series, horizon=30){
  // AutoARIMA روی سطح قیمت‌ها (بدون لاگ) — آموزشی
  const model = new ARIMA({ auto: true, verbose: false }).fit(series);
  const [pred, errors] = model.predict(horizon);
  return { pred: Array.from(pred), errors: Array.from(errors) };
}

/** GET /api/prices?symbol=فملی&start=20180101 */
app.get("/api/prices", async (req, res) => {
  try{
    const { symbol, start } = req.query;
    if (!symbol) return res.status(400).json({ error: "symbol الزامی است" });
    const { datesISO, closes } = await fetchSeries(symbol, start);
    res.json({ symbol, dates: datesISO, closes, lastDate: datesISO.at(-1) });
  }catch(e){ res.status(500).json({ error: String(e.message||e) }); }
});

/** GET /api/forecast?symbol=فملی&start=20180101&horizon=30 */
app.get("/api/forecast", async (req, res) => {
  try{
    const { symbol, start } = req.query;
    let horizon = parseInt(req.query.horizon||"30",10);
    if (!symbol) return res.status(400).json({ error: "symbol الزامی است" });
    if (isNaN(horizon) || horizon<5 || horizon>90) horizon = 30;

    const { datesISO, closes } = await fetchSeries(symbol, start);
    if (closes.length < 90) return res.status(400).json({ error: "حداقل ~۹۰ رکورد لازم است" });

    const { pred } = forecastARIMA(closes, horizon);
    const futDates = futureDates(datesISO.at(-1), horizon);

    const pick = (i)=> Math.round(pred[i-1]); // 10/20/30
    res.json({
      symbol,
      history: { dates: datesISO, closes },
      forecast: { horizon, dates: futDates, values: pred.map(v=>Math.round(v)) },
      p10: horizon>=10 ? pick(10) : null,
      p20: horizon>=20 ? pick(20) : null,
      p30: horizon>=30 ? pick(30) : null
    });
  }catch(e){ res.status(500).json({ error: String(e.message||e) }); }
});

app.get("/api/symbols", (req,res)=>{
  res.json(["فولاد","فملی","خودرو","شپنا","خساپا","شاخص کل6","شاخص کل (هم وزن)6"]);
});

const PORT = process.env.PORT || 8080;
app.listen(PORT, ()=> console.log(`Server running: http://localhost:${PORT}`));

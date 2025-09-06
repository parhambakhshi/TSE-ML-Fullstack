const express = require("express");
const cors = require("cors");
const tse = require("tse-client");
const ARIMA = require("arima");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static("public"));

function yyyymmddToISO(d){
  const s = String(d);
  const y = +s.slice(0,4), m = +s.slice(4,6)-1, dd = +s.slice(6,8);
  const dt = new Date(Date.UTC(y,m,dd));
  return dt.toISOString().slice(0,10);
}
async function fetchSeries(symbol){
  const settings = {
    columns: [[0,"date"], [6,"close"]],
    adjustPrices: 1,
  };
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
  const model = new ARIMA({ auto: true, verbose: false }).fit(series);
  // برخی نسخه‌ها [pred, errors] برمی‌گردانند
  const out = model.predict(horizon);
  let pred = [], errors = [];
  if (Array.isArray(out) && out.length>=2) {
    pred = Array.from(out[0]);
    errors = Array.from(out[1] || []);
  } else if (Array.isArray(out) && out.length===1) {
    pred = Array.from(out[0]);
  } else {
    pred = Array.from(out);
  }
  // اگر خطاها موجود نبودند، برآورد ساده بسازیم
  if (!errors.length) {
    const recent = series.slice(-60);
    const mu = recent.reduce((a,b)=>a+b,0)/recent.length;
    const sd = Math.sqrt(recent.reduce((s,v)=>s+(v-mu)*(v-mu),0)/recent.length) || 0;
    errors = Array(horizon).fill(sd);
  }
  const ciLower = pred.map((p,i)=> p - 1.96*(errors[i]||0));
  const ciUpper = pred.map((p,i)=> p + 1.96*(errors[i]||0));
  return { pred, ciLower, ciUpper };
}

app.get("/api/prices", async (req, res) => {
  try{
    const { symbol } = req.query;
    if (!symbol) return res.status(400).json({ error: "symbol الزامی است" });
    const { datesISO, closes } = await fetchSeries(symbol);
    res.json({ symbol, dates: datesISO, closes, lastDate: datesISO.at(-1) });
  }catch(e){ console.error(e); res.status(500).json({ error: String(e.message||e) }); }
});

app.get("/api/forecast", async (req, res) => {
  try{
    const { symbol } = req.query;
    let horizon = parseInt(req.query.horizon||"30",10);
    if (!symbol) return res.status(400).json({ error: "symbol الزامی است" });
    if (isNaN(horizon) || horizon<5 || horizon>90) horizon = 30;

    const { datesISO, closes } = await fetchSeries(symbol);
    if (closes.length < 90) return res.status(400).json({ error: "حداقل ~۹۰ رکورد لازم است" });

    const { pred, ciLower, ciUpper } = forecastARIMA(closes, horizon);
    const futDates = futureDates(datesISO.at(-1), horizon);

    const pick = (i)=> Math.round(pred[i-1]);
    const ciPick = (i)=> ({
      low: Math.round(ciLower[i-1]),
      high: Math.round(ciUpper[i-1])
    });

    res.json({
      symbol,
      history: { dates: datesISO, closes },
      forecast: {
        horizon,
        dates: futDates,
        values: pred.map(Math.round),
        ciLower: ciLower.map(Math.round),
        ciUpper: ciUpper.map(Math.round)
      },
      p10: horizon>=10 ? pick(10) : null,
      p20: horizon>=20 ? pick(20) : null,
      p30: horizon>=30 ? pick(30) : null,
      p10_ci: horizon>=10 ? ciPick(10) : null,
      p20_ci: horizon>=20 ? ciPick(20) : null,
      p30_ci: horizon>=30 ? ciPick(30) : null
    });
  }catch(e){ console.error(e); res.status(500).json({ error: String(e.message||e) }); }
});

app.get("/health", (req,res)=> res.json({ ok:true }));

const PORT = process.env.PORT || 8080;
app.listen(PORT, ()=> console.log("Server running: http://localhost:"+PORT));

# Stock Analyser India — mobile app (Android + iPhone)

Built with React Native / Expo. All the analysis runs **on the phone**: no server, no API key.



## What's new in v3.0
- **Morning "Top setups" home page.** A free GitHub job (`.github/workflows/morning-scan.yml` → `scripts/scan.mjs`) runs every weekday at about 8:35 AM IST. It scores all Nifty 100 stocks on:
  - technical setup quality (38%)
  - the stock's own backtested edge (15%)
  - news sentiment and overnight catalysts such as results, order wins, upgrades and probes (15%)
  - live pre-market global cues: US futures, Asian markets and last night's US/Europe close, weighted by each stock's beta (12%)
  - sector strength (10%)
  - Nifty trend (7%)
  - unusual volume (3%)
  
  It publishes the best intraday longs and shorts plus swing setups to the `data` branch, and the app loads them instantly.
- **Track record.** Every pick is checked the next day against real 5-minute candles: was it filled, did it hit the stop or Target 1 first, or was it squared off at 3:15. The home page shows the win rate and average R.
- **Intraday plan = pure technicals:**
  - 11–13 checks: EMA 21/50 trend, Supertrend, MACD momentum, RSI, close vs CPR, closing strength, volume, VWAP, ADX, Heikin-Ashi, the 15-min chart, and (live) open vs CPR and the 15-min opening-range breakout
  - Setup quality 0–100; it says **NO TRADE** when signals disagree
  - CPR-based entries, ATR-sized stops, reward:risk of at least 1.5
- **Swing plan = technical + sentiment:**
  - Technical: weekly trend, 50/200-day trend, Ichimoku, relative strength vs Nifty and vs its sector, accumulation, RSI, MACD, nearness to the 52-week high
  - Sentiment: news, catalysts, global cues and fundamentals
  - New entries pause when quarterly results are due
- **Backtests** of both rule sets on every stock (about 2 years, no look-ahead, ambiguous days counted as losses).
- **Neural networks:** an ANN (MLP 16-8) and an LSTM (8 units, 8-day memory), written from scratch and gradient-checked, trained on the phone for every analysis. They're compared with ridge regression and a naive forecast on unseen days, and the better network joins the expected high/low blend.
- **Market dashboard** from NSE's official data: Nifty/Next 50/Midcap/Smallcap, breadth, India VIX, a sector heatmap and Nifty 100 movers.
- **Commodities:** gold, silver, crude oil, natural gas and copper from international futures, converted to ₹ in MCX units, each with full intraday and swing analysis.

**First-time setup of the morning scan:** it runs automatically on schedule. To run it now, go to GitHub → Actions → "Morning scan (top setups)" → Run workflow. The Nifty 100 list lives in `scripts/nifty100.json`; update it when NSE rebalances the index (March and September).

## What's new in v2.0
- **Official NSE data:** prices now come from NSE's own market-data service (NSE MCP, launched 2026). It provides live quotes about 1–3 minutes behind and the official end-of-day bhavcopy. The last 6 months of daily candles are replaced with NSE's official OHLC, and Yahoo fills in the older history. The **Data** tab cross-checks NSE against BSE and Yahoo.
- **Global tab:** shows how Nifty, Sensex, the stock's sector index and 17 world markets/macro factors (US, UK, Germany, France, Japan, Hong Kong, China, Korea, Taiwan, Singapore, Australia, crude, USD/INR, gold, US VIX) move this stock. For each it gives beta, correlation, what-if scenarios, an "overnight cue" model that predicts the opening gap, and a 3-month comparison chart.
- **Entry / exit levels:** intraday and swing plans with entry zone, stop-loss, targets, reward:risk and breakout/breakdown triggers, plus live entry/exit signals.
- **Interactive charts:** touch-and-drag crosshair, volume pane, toggleable overlays (moving averages, Bollinger, Ichimoku cloud, Supertrend, Parabolic SAR) and entry/stop/target lines drawn on the chart.
- **26 indicators** (was 15). Added EMA 50/200, Ichimoku, Parabolic SAR, Aroon, ROC, Williams %R, Keltner, Donchian breakout, Chaikin Money Flow, VWAP, Heikin-Ashi and Fibonacci retracements.

## 1. Try it on your phone in 5 minutes (Expo Go)

1. Install **Node.js LTS** on your laptop: https://nodejs.org
2. Install **Expo Go** on your phone (Play Store / App Store).
3. In this folder on the laptop:
   ```bash
   npm install
   npx expo start
   ```
4. Scan the QR code. On Android, scan it with the Expo Go app; on iPhone, use the Camera app. Phone and laptop must be on the same Wi-Fi. If they aren't, run `npx expo start --tunnel` instead.

## 2. Build a real APK you can install and share (Android)

```bash
npm install -g eas-cli
eas login                      # free Expo account
eas build -p android --profile preview
```
EAS builds the app in the cloud (about 10–15 min) and gives you a link to download the `.apk`. Open the link on your phone and install it. You may need to allow "install unknown apps".

For iPhone you need an Apple Developer account. Run `eas build -p ios`.

## What it shows

- **Overview:** the expected LOW/HIGH for the session, an overall score (technical, news, market mood, fundamentals), key points, and today's 5-minute chart with the forecast lines drawn on it.
- **Range:** 5 methods (adaptive ATR, EWMA volatility, classic pivots, Camarilla, ML ridge regression) blended into one range, plus a wide band. Also the opening gap, pivot tables, and the model's error on recent days it wasn't trained on.
- **Technical:** candlestick chart (1M/3M/6M/1Y) with SMA 20/50/200 and support/resistance lines, RSI, MACD, and 15 indicator readings: Supertrend, ADX, Stochastic, CCI, MFI, Bollinger %B and squeeze, OBV, volume surge, Golden/Death cross, and candlestick patterns.
- **News:** Google News India headlines from the last 7 days, each scored with a finance word list. Tap a headline to open it.
- **Fundamentals:** P/E, P/B, ROE, debt/equity, margins, growth, holdings, analyst target, and a quality score.
- **Risk:** returns from 1 day to 3 years, volatility, Sharpe, drawdown, VaR, beta against Nifty, and the 52-week range.

Search works by name or symbol. Recent searches are saved. Pull down to refresh.

## How the range adapts to the time of day (IST)
- Before 9:15 AM, after 3:30 PM and on weekends: forecasts the **next** session from the previous close.
- During market hours: anchors on **today's open**, uses the opening gap, and never shows a range smaller than what has already traded.
- NSE holidays aren't modelled. On the day before a holiday, the "next session" date will be wrong.

## Code layout
```
App.js                       screens & tabs
src/engine/data.js           Yahoo Finance + Google News fetch, IST market hours
src/engine/indicators.js     indicators, signals, S/R, candle patterns, pivots
src/engine/range.js          expected low/high models (incl. on-device ridge regression)
src/engine/sentiment.js      headline scoring, market mood (Nifty, India VIX)
src/engine/analyse.js        fundamentals, risk, combined score
src/components/Charts.js     SVG charts
```

Data comes from Yahoo Finance (unofficial and may be delayed about 15 minutes) and Google News. Yahoo sometimes blocks the fundamentals request, so that tab can be empty for a while. For education only, not investment advice.

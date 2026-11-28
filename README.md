# Stock Analyser India — mobile app (Android + iPhone)

Built with React Native / Expo. All the analysis runs **on the phone**: no server, no API key.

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

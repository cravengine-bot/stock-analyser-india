// Shown once after each update ("What's new"). Newest first.
export const CHANGELOG = {
  '5.5.7': [
    'Fixed: dragging across a chart on a stock page no longer slides to the next tab; it moves the chart\'s crosshair instead.',
    'Fixed: the version number and the "What\'s new" note were missing after the last few updates.',
    'Also in recent updates: IPOs get Take / Skip / Wait with separate listing-gain and long-term plans and their own targets; the scroll freeze after touching the 5-minute chart is fixed; scans also run on Saturday and Sunday.',
  ],
  '5.5.6': [
    'Fixed: after touching the 5-minute chart on a stock\'s Overview, the page could stop scrolling on every tab until you reopened the stock.',
    'The app version is now shown at the bottom of the More page.',
  ],
  '5.5.5': [
    'Each open IPO now has two separate answers: one for listing-day gains and one for holding long term (1–2 years), each with Take, Skip or Wait and its own plan, targets and exit level.',
    'The long-term view looks at how much money goes into the business, how strongly big institutions bid, retail hype, SME risk and the news. Not backtested.',
  ],
  '5.5.4': [
    'IPO verdict is now Take, Skip or Wait, with a step-by-step plan for each: how to apply, what to do on listing day, when to sell, and what to do if you skip it.',
    'Targets and the exit level are now worked out for each IPO from its own numbers (institutional demand, overall demand, owners selling, market trend, recent IPOs, news) instead of fixed percentages. Not backtested.',
  ],
  '5.5.3': [
    'IPO verdict now also weighs the wider picture: Nifty trend, how recent IPOs have done since listing, and news headlines about the company (good vs warning signs).',
    'IPOs marked Consider show targets if you get shares: Target 1 (+8% or +15%), Target 2 (+15% or +30%) and an exit level 5% below the issue price. These are rule-of-thumb levels, not backtested.',
  ],
  '5.5.2': [
    'Smarter IPO verdict: Consider / Neutral / Avoid now weighs who is bidding (big institutions vs retail), how much is fresh money vs existing owners selling, overall demand, and SME risk, with the good points and risks listed. Company financials and valuation are not included (no free source).',
  ],
  '5.5.1': [
    'IPOs open for subscription now show a verdict: Consider, Neutral or Avoid, with a short reason, based on how many times the issue is subscribed (stricter for SME IPOs). A rough guide only, not advice.',
  ],
  '5.5.0': [
    'Swing picks now check all liquid Nifty 500 stocks every night (before: 96), and there is a swing plan every day: STRONG when a stock clears the model\'s bar, otherwise the BEST OF TODAY. Replaying the last 30 sessions, 8 of 10 finished best-of-day swing picks reached +5%.',
    'Fixed: the bar a stock had to clear was set far too high by mistake, which is why 8 and 9 December showed no picks.',
    'Intraday at 9:30: strong picks are marked STRONG (59–61% reached Target 1 in tests). When no stock is strong, the single best stock of the day is shown as BEST OF TODAY (53–59%), so there is a plan every day.',
    'Models retrained on about 450 liquid stocks instead of 96.',
  ],
  '5.4.0': [
    'New swing picks: a model trained on 6 years of NSE data picks up to 3 stocks a day that aim for +5% within 3 weeks (stop -8%). In the last 6 months, which the model never saw, 53% of its picks reached +5%.',
    'New 9:30 intraday buys: at 9:30 AM the app checks the first 15 minutes of trading and picks up to 3 stocks. Buy when the price goes above the 9:15-9:30 high; target +0.75%, stop -1.25%. In the last 6 months 57% reached the target. Needs your Upstox key (More -> Upstox live data).',
    'A notification at 9:30 AM when the intraday picks are ready.',
    'Old intraday buy and sell picks are removed from Home: they did not hold up in testing.',
  ],
  '5.3.0': [
    'New look: the "Marigold night" colours (warm saffron accent, jade for gains, rose for losses) in dark and light, a new Arth logo and a new app icon.',
    'Smarter sell picks: intraday sells must now pass a Target-1 filter, a model trained on thousands of past trades. On the last 6 months it raised how often Target 1 was hit (16% to 21%) and the profit per trade.',
    'Stricter intraday buys: setup quality 80+ is now needed. In testing on the last 6 months, looser buys lost money; 80+ was the best buy version.',
    'Pick cards show the filter\'s chance of reaching Target 1 before the stop.',
  ],
  '5.2.0': [
    'Every home-page pick now shows the checks it passed, the strongest reasons against it, and "won X of Y similar past trades". Hold a pick card to see them.',
    'Costs included: plans show quantity, money needed and trading costs (brokerage, STT, charges, slippage) for your risk per trade. Set it in More → Risk per trade (default ₹1,000).',
    'Track record shows profit after costs, a warning if live results fall below the backtest, and a "Being tested" card for rule changes we are trying quietly.',
    'Entry alerts: a notification when one of today\'s intraday picks reaches its entry between 9:30 and 11:30 AM. Turn off in More.',
    'The stock page now marks the morning plan as tracked and the live plan as a live update that is not tracked.',
  ],
  '5.1.0': [
    'Stricter picks: a stock reaches Home only with setup quality 70+, at least 15 past trades that made money (profit factor 1.3+), Target 1 reached first in 30%+ of past trades, and ₹10 crore+ daily turnover. At most one pick per sector, 3 buys, 2 sells and 3 swing picks a day. Some days will show none, on purpose.',
    'Honest track record: intraday picks are now checked on 5-minute candles. A pick only counts as entered between 9:30 and 11:30 after the first 15-minute candle confirms, and we can see whether the stop or Target 1 came first.',
    'Track record keeps every pick forever: switch between 30 sessions and All time, see a likely win-rate range, and results by price range for intraday and swing.',
    'Stock page: the CPR range is shown on the plan card, and intraday plans show "Expired for today" after 11:30 AM.',
  ],
  '5.0.4': [
    'Track record now has two results only: WIN (entry reached and Target 1 hit) or LOSS.',
    'Every loss shows its reason: entry never reached, gapped past stop, stop hit first, closed without target, or time exit.',
    'Track record page redesigned: a summary for intraday and swing, a breakdown of why picks lost, and a day-by-day list.',
  ],
  '5.0.3': [
    'Stock pages: no more blinking while you scroll. The price card now glides up into the slim bar without the page redrawing.',
    'Vibration only happens when you actually tap to open something, not when your finger touches a stock while scrolling.',
  ],
  '5.0.2': [
    'Watchlist: swipe-to-delete is gone. Tap Select at the top, tick the stocks you want, then tap Remove (or Select all).',
    'Long-press a watchlist stock and choose Remove from watchlist to delete just that one.',
  ],
  '5.0.1': [
    'Smoother stock pages: the price card now shrinks and grows gradually with your scroll, fading into the slim price bar instead of snapping.',
  ],
  '5.0.0': [
    'Haptics: a light vibration when you tap the bottom bar, press buttons and cards, star a stock, or a reload finishes.',
    'App lock: More → App lock asks for your fingerprint or screen lock whenever Arth opens.',
    'Watchlist: tap a stock for a quick-look card that slides up with its price, day range and 1-month chart. Drag it up for the full analysis.',
  ],
  '4.9.0': [
    'Sparklines: a tiny one-month price line next to every stock in your watchlist.',
    'Long-press any stock in your watchlist or search results for quick actions: open, watchlist, price alert, paper trade or share.',
    'Stock pages: the price card shrinks to a slim bar as you scroll down, so the price stays in view.',
    'New: More → Compare stocks. Put two stocks on one growth chart for 1M, 6M, 1Y or 3Y.',
    'Welcome screens: three quick slides explaining Arth, the scores and paper trading (shown once).',
  ],
  '4.8.0': [
    'Better loading screens: skeleton cards with a soft shine, a splash where the market line draws itself, and orbiting dots around the logo while a stock is analysed.',
    'Home now greets you (Good morning 👋) with a market mood chip, plus a "Today in 30 seconds" card: Nifty direction, stocks up vs down, top gainer and loser, and how many setups passed.',
    'Appearance: a new Auto option follows your phone\'s dark or light setting.',
    'Friendlier error screens with a Try again button.',
    'Setups: swipe left or right to move between Intraday, Swing and New listings.',
    'Paper trading: confetti 🎉 when a trade closes at its target or in profit.',
  ],
  '4.7.1': [
    'Smoother swiping on stock pages: the page no longer jumps up and down while you swipe sideways.',
    'The section now follows your finger and the next one slides in from the side you swipe from. Tapping a section slides it in too.',
  ],
  '4.7.0': [
    'Cleaner navigation: the ☰ menu is gone. Everything is in More on the bottom bar, and the Arth logo sits at the top of each main page.',
    'The bottom bar has a rounded highlight that slides to the tab you pick and fits neatly inside the bar.',
    'New reload button: a soft tile with a refresh icon that spins while syncing and flips to a green tick.',
    'Stock pages: swipe left or right to move between Overview, Levels, Chart and the other sections. Dots show where you are.',
    'New glowing cards for Nifty on Home and for the price on stock pages, with ▲/▼ change badges.',
  ],
  '4.6.0': [
    'Meet Arth: the app has a new name, a new logo and a fully refreshed 2026 look.',
    'New colours: deep ink background, soft indigo highlights, mint for gains and coral for losses. Light mode got the same refresh.',
    'Rounder cards, bigger headings and prices, pill-shaped buttons, and a floating bottom bar.',
    'New loading animation: the Arth logo with a spinning glow ring while a stock is analysed. A new opening splash too.',
    'Going back to Home now has its own smooth zoom-in animation.',
  ],
  '4.5.2': [
    'Stock pages: the intraday chart now uses real-time 5-minute candles from Upstox (Yahoo as backup).',
    'New listings under 15 days now get a simple plan: buy above yesterday\'s high only while the stock holds above its listing-day open, with a stop under yesterday\'s low. It is not backtested, so use small size.',
  ],
  '4.5.1': [
    'Track record now shows every day of the last 30 days: how many morning picks passed, failed or never triggered, with a plain reason for each pick. Open More → Track record and tap a day.',
  ],
  '4.5.0': [
    'A calmer look: softer, low-glare colours that are easier on the eyes.',
    'Dark or light: choose in More → Appearance.',
    'Every page now has a ↻ reload button at the top. It spins while syncing and shows ✓ when done. Pulling the screen down no longer reloads.',
    'New animations: an opening splash, smoother page changes, shimmering placeholders while data loads, watchlist cards that slide in, and prices that glow green or red when they move.',
    'Search: your search history (with Clear) and today\'s trending stocks.',
  ],
  '4.4.3': [
    'IPOs: More → IPOs now lists issues open for subscription on NSE, with price band, open and close dates, lot size and how many times it is subscribed.',
    'FII/DII cash flows: More → F&O shows how much foreign and domestic institutions bought or sold in the cash market on the last trading day.',
  ],
  '4.4.2': [
    'Watchlist move alerts: More → Price alerts → choose 2%, 3% or 5%, and get a notification (once a day per stock) when a watchlist stock moves that much.',
    'Sector heatmap on Home is now live from Upstox when your token is saved.',
    'Paper trading report: profit curve, win rate, average win and loss, profit factor, best and worst trade.',
  ],
  '4.4.1': [
    'Live option chain: More → F&O shows Nifty (weekly) and Bank Nifty (monthly) live from Upstox: put/call ratio, max pain, support and resistance strikes, and the strikes around the current price. It refreshes every minute while the market is open.',
    'Stock pages now use the real-time Upstox price when your token is saved.',
  ],
  '4.4.0': [
    'Upstox live data: add your Upstox token in More → Upstox live data, and the watchlist, alerts and paper trading get live prices from Upstox.',
    'No token? Nothing changes: prices still come from NSE and Yahoo. The token stays only on your phone.',
  ],
  '4.3.1': [
    'Test of the new small updates: if you can read this, the 1–2 MB update reached your phone without a reinstall. 🎯',
    'More → App updates now shows the version of the app\'s code (4.3.1) separately from the Android app version (4.3.0).',
  ],
  '4.3.0': [
    'Small updates are switched on: most future updates are about 1–2 MB, download by themselves in the background, and are ready the next time you open the app (or tap the blue "Update ready" bar).',
    'Full downloads (the green bar) are now needed only when the app\'s Android parts change.',
  ],
  '4.2.2': [
    'Smooth animations: screens fade and slide in, stock pages slide in from the right, the ☰ menu slides from the left, and tab switches animate.',
    'Setup cards appear one after another and shrink slightly when pressed; the bottom bar icon pops and gets an underline.',
    'Pressing Back on the Home screen now asks "Exit or Cancel" — the app closes only when you tap Quit.',
  ],
  '4.2.1': [
    'What\'s new: this card appears once after every update, so you can see the update really arrived.',
    'Market countdown on Home: "Opens in…" or "Closes in…" (NSE hours and holidays).',
    'Watchlist: sort by % change, name or price; swipe a stock left to delete it; day high and low on each row.',
    'Share a setup: tap Share on any pick or plan to send its entry, stop-loss and targets on WhatsApp or anywhere.',
  ],
  '4.2.0': [
    'The app updates itself: a green "Update available" bar appears when a new version is out.',
    'Every release is tested on an Android emulator before it reaches your phone.',
  ],
};

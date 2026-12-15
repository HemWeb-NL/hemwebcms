# Payments

**Shop → Payments** is where you connect payment providers and choose which payment methods customers see.

## Payment providers

| Provider | What it offers |
|---|---|
| **Mollie** | iDEAL, cards, Bancontact, Apple Pay, Klarna and more. |
| **Stripe** | Cards, iDEAL, Apple Pay, Google Pay and more (Stripe Checkout). |
| **PayPal** | PayPal on its own. |
| **Skrill** | Skrill Quick Checkout. |
| **Tikkie** (ABN AMRO) | A payment request; the order page shows the Tikkie link and follows the status. |
| **Rabo Smart Pay** | Rabobank’s checkout (formerly OmniKassa). |
| **ING Checkout** | ING’s checkout, through Pay. |
| **Revolut Business** | Revolut’s hosted checkout. |
| **bunq** | A bunq.me link per order. |
| **Kraken (crypto)** | Any coin Kraken trades, from any wallet, also MetaMask and other browser wallets; euros to your bank account, or euros or coins kept. See [Crypto (Kraken)](#crypto-kraken). |
| **Bank transfer** | The customer gets your IBAN and a reference on the order page and by email; you choose *Mark as paid* when the money is in. |

Every provider has its own **test** and **live** details (Kraken has no test details: in test mode its payments are simulated) and a **Test** button that checks them. Keys are stored encrypted and never shown again in full. Start in test mode, place an order yourself, and switch to live when it works.

## Crypto (Kraken)

With **Kraken (crypto)** customers pay in crypto. The money goes where you choose: euros in your bank account, euros or coins at Kraken, or coins in your own wallet. All you need is a Kraken account; the CMS does the rest through Kraken's API. Customers never see the name Kraken: they see crypto, the coin and the network.

**Coins.** You choose the coins in **Shop → Payments → Kraken (crypto) → Coins**. The built-in list has Bitcoin, Ether, Litecoin, Dogecoin, Solana, USDC and Tether (each on Solana or Tron and on Ethereum), and Pepecoin.
- **Add coins from Kraken** shows every coin Kraken trades, with a search box.
- A coin without a euro market is converted in two steps, for example ATOM → USDT → euros.
- Pick a coin and choose its network (Kraken's deposit method). The market, the decimals and the icon are filled in for you.
- Each coin can be switched off, moved, edited (name, icon, how customers pay, wallet link) or removed.
- Each coin is also a payment method under **Payment methods and fees**. The first method, *Crypto*, lets the customer choose the coin on the order page.

**Every coin, automatically.** Switch on *Also accept every other coin Kraken trades* and customers can pay with any coin Kraken trades, as long as:
- its market is open;
- the spread between the best buy and sell price is small (1% by default);
- it trades enough per day (€ 100,000 by default).

These coins come after your own and customers can search them. For every payment the CMS also checks Kraken's order book: if selling the amount would cost more than the largest price difference you allow (2% by default), that coin isn't possible for that payment. The network is the one Kraken gives for the coin. Coins that would need a tag or memo are refused automatically.

**Logos.** Every coin shows its own logo. Logos are loaded from hemweb.nl, and from the site itself if that doesn't work. Common coins come with the CMS. For any other coin, the logo is fetched once from CoinGecko's public list of coins and then kept. A coin that has no logo anywhere gets a badge with its symbol. You can also give a coin of your own the https address of a logo.

**Picking the coin at checkout.** Under the crypto method the customer can pick the coin and its network right away, with a search; the order page then opens on that coin. They can also choose it after ordering.

**Currencies for a site.** `/shop-api/coin-rates` gives every coin of the checkout with its euro price and the dollar rate (Kraken's public prices, a minute old at most). A site with its own currency menu (for example pepecoin.be) uses it: when the visitor picks a currency or a coin there, the shop's prices follow. It answers only while something that needs it is switched on (a coin under *Also show prices in*, the converter or prices in other currencies); otherwise nothing is fetched.

**QR code and network fee.** Live payments show a QR code: the payment link with the amount (or the address) for a wallet app on a phone. The box also says about how much network fee the customer's wallet adds on top when sending; that fee goes to the network, not to you, and is not part of the amount to send. It is estimated from the network's current fees (Bitcoin and Litecoin: the fee rate of the next half hour; Ethereum and its tokens: the gas price) or a usual fee for other networks.

**A currency menu.** Fill in `*` instead: visitors get a currency menu at the bottom right with euros, dollars and every coin of the checkout, with their logos and a search, and every price follows their choice. A site with its own currency menu (such as pepecoin.be) uses that one instead.

**A converter.** The block **Crypto converter** (Shop) converts euros, dollars and every coin of the checkout at live rates, picked from lists with logos and a search.

**Prices in a coin.** Fill in **Also show prices in** with a coin symbol, for example `PEP`. Every price on the site then also shows its worth in that coin (≈ 378,000 PEP), at Kraken’s rate of the last few minutes; no API key is needed for that. A small switch at the bottom left lets visitors list all prices in the coin instead; the site remembers their choice. Orders stay in euros: at checkout the customer sees the exact amount in the coin they pay with.

> **Warning:** Leave out coins that need a tag or memo with a deposit (such as XRP): a deposit without one is lost.

**Where the money goes:**

The order counts as **paid as soon as the crypto is in at Kraken**: the confirmation goes out and the order is handled like any other. The sale and the payout then follow by themselves; if one of them fails, you get a notification.

**Time for the network.** A payment sent just before the time limit can still be on its way: the order only expires once the coin's network has had time to confirm it (Bitcoin, Bitcoin Cash and Pepecoin an hour, Litecoin, Dogecoin and most others half an hour, Ethereum a quarter, Solana and Tron a few minutes). Until then the customer sees that the payment is still being watched for. A late payment that still covers the order makes it paid after all (the address is watched for a week). The sale and the payout wait as long as Kraken needs before the coins can be traded and the euros withdrawn (Pepecoin can take up to an hour); there is no time limit on that.

| Choice | What happens | Finished when |
|---|---|---|
| To your bank account | Sold for euros, then sent by SEPA to the bank account saved in Kraken (the withdrawal key) | The transfer has gone out without an error |
| Keep as euros at Kraken | Sold for euros | Sold |
| Keep the coins at Kraken | Nothing is sold | The deposit is in |
| To your own wallet | Sent to your wallet saved in Kraken (a wallet key per coin) | That withdrawal has gone out |

**How a payment goes.** The customer sees the steps (choose a coin, pay, confirmation, processing, done) and the time left to pay.
1. Choose a coin. A coin is offered only while Kraken is online, its deposits are open and, when it is sold, its markets take market orders.
2. Pay. The customer sees the exact amount, the network and a deposit address of your Kraken account, with copy buttons, a link for wallet apps, and a **browser wallet** button for MetaMask, Rabby, Coinbase Wallet and the like (Ether and tokens on Ethereum).
3. Confirmation. The network confirms the deposit. Once it is in at Kraken, the order is paid: the confirmation goes out and the order is handled like any other.
4. Processing. The payout you chose is carried out.
5. Done.

**The time limit.** The customer pays within the **time to pay** (30 minutes by default). If nothing has arrived by then, the payment and the order expire. A payment that still arrives within a week is processed if, at the price of that moment, it covers the order; the order then becomes paid after all.

**What the customer pays.** The order amount, plus a **surcharge** (2.5% by default, you set it), plus every cost on the way:
- the trading fee, on both markets for a coin that goes through a second one;
- the price difference of selling that amount: the CMS reads Kraken's order book, so a large amount or a thin market costs more;
- the payout fee;
- any deposit fee.

The amount is raised where needed to every minimum on the way: deposit, order size and value, payout. The order page shows the breakdown. The customer pays the network fee in their own wallet.

**When something is off.** A customer who sends too little is asked for the rest, and you get a notification. A failed withdrawal is tried again three times, an hour apart; nothing is sent meanwhile and you get a notification.

**Setting it up:**
1. In Kraken, create an API key (Settings → API) with *Query Funds*, *Deposit Funds*, *Create & Modify Orders*, *Query Open Orders & Trades*, *Query Closed Orders & Trades* and *Withdraw Funds*.
2. Save in Kraken under a name where the money goes (Funding → Withdraw): your bank account (the withdrawal key), or your own wallet per coin.
3. In **Shop → Payments → Kraken (crypto)**, fill in the API key, the private key and the withdrawal key, set the surcharge and the time to pay, and choose the coins and where the money goes.
4. Choose **Test**. It checks the keys, the withdrawal keys and which coins are open, without moving any money.

In **test mode** you need no key: prices, order books and market status are Kraken's real ones, but deposits, sales and withdrawals are simulated. The order page has a *Simulate the payment* button.

> **Note:** The API key can trade and withdraw. It is stored encrypted and used only for the steps above, and withdrawals only go to what you saved in Kraken. Crypto payments can't be refunded from the CMS: send the crypto back from Kraken, or transfer euros to the customer and record the refund by hand.

## Prices in other currencies

Under **Shop settings → Prices in other currencies** visitors can switch the prices they see to another currency. It is off by default; while it is off, the shop fetches no exchange rates or crypto prices at all.

- **Major currencies:** US dollar, euro, pound, yen, Swiss franc and the Canadian, Australian and New Zealand dollar are ticked when you switch it on. Any pair between them is a cross: prices are converted from the shop's currency through the euro.
- **More currencies:** tick any of SEK, NOK, DKK, PLN, CZK, HUF, CNY, HKD, SGD, INR, KRW, MXN, BRL, ZAR, TRY and ILS.
- **Also in crypto:** the coins of the crypto checkout, with their logos (needs crypto payments switched on).

Visitors pick the currency from a small menu in the site's header, beside the price on a product page and at checkout (or at the bottom right on a page without a place for it). Their choice is kept in their browser. Every price then shows in that currency, marked as approximate (≈ £ 19.51); the checkout also says what they pay in the shop's own currency, for example *You pay € 22,95 (in crypto at checkout)*. Orders, totals, VAT and the payment stay in the shop's currency: the other currencies are only for showing.

**Rates.** Currencies use the European Central Bank's daily reference rates (public, no key), coins the exchange's public prices. They are fetched the first time a visitor needs them after you switch the feature on, then at most every 6 hours (coins every few minutes). The last good rates are kept in the database, so they are there after a restart too. The card shows when the rates were fetched; **Refresh rates now** fetches them right away.

**In code.** A site's own module can switch it on with the shop setting `display_currency`:

```js
db.setSetting('shop', { ...db.getSetting('shop', {}), display_currency: { enabled: true, fiat: ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD'], crypto: true } });
```

A theme shows the header menu with `${c.currencyPicker}` (empty while the feature is off).

## Live prices

Prices shown in another currency or in a coin follow the rate live: while the page is visible, the rates are fetched again every minute (the server keeps them a minute), and a price that changed flashes briefly. Prices in the shop's own currency change only when you change them.

**A site's own live price.** A site that has its own live price (pepecoin.be's PEP price over its WebSocket) hands it to the shop with a window event; the shop then paints the prices with it:

```js
const ev = new CustomEvent('hw:rate', { cancelable: true, detail: {
  code: 'PEP',            // the currency or coin
  eurPerUnit: 0.00031,    // euros for one unit
  usdPerUnit: 0.00034,    // dollars for one unit (used when eurPerUnit is missing)
  source: 'pepecoin.be',
  at: Date.now(),         // when the price is from (ms)
} });
dispatchEvent(ev);
if (ev.defaultPrevented) { /* the shop paints the prices: leave them to it */ }
```

Send it once on load and again with each new price; the shop's script loads deferred, so also send your latest price again on the `hw:rate-ready` event it dispatches once it listens. When the shop shows prices in that currency (its coin under *Also show prices in*, a site's own currency menu, or the coins of *Prices in other currencies*), it takes the rate, paints every price again and calls `preventDefault()`; the site then stops writing those prices itself. A pushed rate wins over the fetched one for two minutes. Amounts of an order itself (`data-fixed`, the exact amount to pay in a coin) never change. `window.HWPrices.refresh()` fetches the rates now, `window.HWPrices.setRate('PEP', 0.00031)` does what the event does.

## Payment methods and costs

At the checkout every payment method is its own choice: iDEAL, credit card, Bancontact, PayPal, bank transfer, crypto and so on, whichever provider handles it. A provider's methods take over the settings of its own page (fees and order amounts) until you set a method on its own. Methods that need the provider's page (Apple Pay, Klarna) are offered there. If a provider account refuses a method, the customer goes to the provider's page with every method instead. Prefer one choice per provider? Switch off **Show every payment method on its own** at the top of Payment methods and fees.

Every method of every provider can be switched on or off on its own. Per method you set:

- the **name** customers see at the checkout, and the **order** of the methods;
- the **order amounts** it is offered for (a minimum and a maximum);
- the provider’s **commission**: a fixed amount and/or a percentage;
- who pays it: **included in the price** (only recorded, for your finance overview) or **the customer** as payment costs at the checkout.

The screen shows what each method costs on an example order.

> **Warning:** Within the EU you may not charge customers extra for most consumer cards and SEPA payments (the PSD2 surcharge ban). The screen warns you when a setting would do that.

## Refunds

From an order you can refund the whole amount or a part, with a reason. Through the provider where it allows it (Mollie, Stripe, PayPal, Tikkie, Revolut, Skrill, ING Checkout and bunq), or recorded by hand when you paid it back yourself (bank transfer, Rabo Smart Pay). See [Orders and customers](orders-and-customers.md#refunds).

## Finance

**Shop → Finance** shows revenue, payment costs paid by customers, refunds, commission and net revenue for a period (this month, last month, a quarter, a year or your own dates; live, test or both), per payment method, per day or month and per order, with an export to CSV for your bookkeeping.

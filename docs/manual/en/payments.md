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
| **Kraken (crypto)** | Crypto from any wallet, also MetaMask and other browser wallets; Kraken sells it and pays euros out to your bank account. See [Crypto (Kraken)](#crypto-kraken). |
| **Bank transfer** | The customer gets your IBAN and a reference on the order page and by email; you choose *Mark as paid* when the money is in. |

Every provider has its own **test** and **live** details (Kraken has no test details: in test mode its payments are simulated) and a **Test** button that checks them. Keys are stored encrypted and never shown again in full. Start in test mode, place an order yourself, and switch to live when it works.

## Crypto (Kraken)

With **Kraken (crypto)** customers pay in crypto and you get euros in your bank account. You need nothing on your site but a Kraken account; the CMS does the rest through Kraken’s API.

**What customers can pay with:** Bitcoin, Ether, Litecoin, Dogecoin, Solana, USDC and Tether (each on Solana or Tron and on Ethereum), and Pepecoin. Coins that need a tag or memo with a deposit (such as XRP) are left out on purpose: a deposit without one is lost. Each coin is a payment method of its own, so you can switch coins on or off; the first method, *Crypto*, lets the customer choose the coin on the order page.

**How a payment goes:**

1. At checkout the CMS checks that Kraken is online, the coin’s deposits are open and its euro market takes market orders. If not, the coin is not offered.
2. The customer sees the coin, the **network**, the exact **amount** and a **deposit address** of your Kraken account. The price holds 30 minutes; after that one click gets a new price. A payment that arrives late is still processed.
3. Customers can copy the amount and the address, open the payment in their wallet app (Bitcoin, Litecoin, Dogecoin, Solana, Ethereum), or pay from a **browser wallet** such as MetaMask, Rabby or Coinbase Wallet with one button (Ether, USDC and Tether on Ethereum). The wallet is switched to Ethereum mainnet first.
4. Once Kraken has credited the deposit, the CMS **sells it for euros** with a market order (only while the market is open) and **withdraws the euros by SEPA** to your bank account.
5. Only when that withdrawal has gone out without an error does the order count as **paid**: then the confirmation is sent and the order is handled like any other.

**What the customer pays:** the order amount, plus a **surcharge** (10% by default, you set it) plus every Kraken fee: the trading fee, the SEPA withdrawal fee and any deposit fee. The amount is raised where needed to Kraken’s minimum deposit, minimum order and minimum withdrawal. The order page shows the breakdown. The customer pays the network fee in their own wallet.

**When something is off:** if a customer sends too little, the order page asks for the rest and you get a notification. If the withdrawal fails, nothing is sent, the money stays at Kraken, the CMS tries again (three times, an hour apart) and you get a notification.

**Setting it up:**

1. In Kraken, create an API key (Settings → API) with: *Query Funds*, *Deposit Funds*, *Create & Modify Orders*, *Query Open Orders & Trades*, *Query Closed Orders & Trades* and *Withdraw Funds*.
2. Save your bank account in Kraken (Funding → Withdraw → EUR → SEPA) under a name. That name is the **withdrawal key**.
3. In **Shop → Payments → Kraken (crypto)** fill in the API key, the private key and the withdrawal key, set the surcharge, and choose **Test**: it checks the key and the withdrawal key without moving any money.

In **test mode** you need no key at all: prices and market status are Kraken’s real ones, but deposits, sales and withdrawals are simulated. The order page has a *Simulate the payment* button.

> **Note:** The API key can trade and withdraw. It is stored encrypted and only used for the steps above, and withdrawals only go to the bank account you saved in Kraken. Crypto payments can’t be refunded through Kraken from the CMS: send the crypto back from Kraken, or transfer euros to the customer and record the refund by hand.

## Payment methods and costs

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

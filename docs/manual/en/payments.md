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
| **Bank transfer** | The customer gets your IBAN and a reference on the order page and by email; you choose *Mark as paid* when the money is in. |

Every provider has its own **test** and **live** details and a **Test** button that checks them. Keys are stored encrypted and never shown again in full. Start in test mode, place an order yourself, and switch to live when it works.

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

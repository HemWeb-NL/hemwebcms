# Orders and customers

## Orders

**Orders** lists every order, newest first; the menu shows how many are waiting for you. Filter by status, and open an order to see its lines, the customer, the delivery address, the payment, the shipments and its history.

| Status | Meaning |
|---|---|
| Pending payment | The customer is paying, or hasn’t paid yet. |
| Paid | The payment is in. Stock goes down, you get a notification and the customer an email. |
| Processing | You are preparing it. |
| Shipped | On its way; the customer has the track & trace link. |
| Completed | Delivered. |
| Canceled, Expired, Failed | The order didn’t go through. |
| Refunded | All of it was paid back. |

Change the status from the order, with a note, and choose whether the customer gets an email. **Check with …** (the provider’s name) asks the payment provider for the latest status, in case a status message didn’t arrive. For a bank transfer you choose **Mark as paid** when the money is in.

The emails about orders are email templates you can change: *Order paid*, *Order shipped*, *Order refunded* and *Order: pay by bank transfer* for the customer, and *New order* for you. See [Email](email.md).

## Refunds

Choose **Refund…** on an order: the whole amount or a part, with a reason, and whether the customer gets an email. The refund goes through the payment provider where it allows it, or you record a refund you made yourself (bank transfer, Rabo Smart Pay). Every refund is kept on the order; the order becomes *refunded* when all of it went back. A refund you make in the provider’s own dashboard is recorded too when the provider reports it.

## Shipments

From a paid order, **Make shipping label** (see [Shipping and delivery](shipping-and-delivery.md)). The order lists its shipments with their status; you can download the label again, refresh the status, or cancel a shipment.

## Customer accounts

Customers can make an account at the checkout or at `/account`, and sign in with a password or with Google, Microsoft or Apple. In their account they keep their addresses, see their orders, set a new password and can delete the account (their orders stay, without the account). You can switch accounts off, or require one to order (**Shop settings**).

**Customers** (under Shop) lists the accounts. Open one to see its addresses and orders, change the name, block the account, send a link to set a new password, or delete it.

## Finance

**Finance** gives revenue, refunds, costs and net revenue per period and payment method, with a CSV export. See [Payments](payments.md#finance).

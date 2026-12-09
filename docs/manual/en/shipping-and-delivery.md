# Shipping and delivery

## Shipping with a parcel service

Under **Shop settings → Shipping** you connect a shipping service:

- **Sendcloud** and **MyParcel**: PostNL, DHL, DPD, UPS, GLS and more with one account.
- **PostNL** and **DHL Parcel**: directly, with your own contract.

Each has a test environment and a **Test** button. Then, from a paid order, choose **Make shipping label**: the label opens as a PDF, the order becomes *shipped*, and the customer gets an email with the track & trace link. The order shows the parcel’s status; a delivered parcel completes the order. Weights come from the products, or a default weight.

**Pick-up points**: switch them on and customers search points near their postal code at the checkout, each with its own price. The label is made out to that point.

You also set the countries you deliver to, the shipping prices and the amount from which shipping is free.

## Delivering yourself

For shops that deliver themselves, such as a drinks shop or a restaurant, see **Delivery & opening hours**:

- **Opening hours** per weekday (two time ranges a day; a range may run past midnight, such as 20:00–02:00), days that are different (holidays) and the time zone. With *Customers can only order while the shop is open*, visitors can still look around and fill their cart, but the cart says when they can order again and checkouts are refused while you are closed.
- **Delivery areas**: four-digit postal code ranges per place, each switchable. With *Deliver only within these areas*, other postal codes are refused at the checkout. The **Delivery check** block lets visitors check their postal code and can show a map of your area.
- **Minimum age**: an age question on every page, the date of birth at the checkout and a tick that the customer will show their ID at delivery (for alcohol).
- **Address lookup** (the Netherlands): postal code and house number fill in the street and city.
- **Phone required**, so the driver can call.

The opening hours are also shown behind the [calendar](calendar.md) and by the **Opening hours** block.

## Following a delivery

With **Deliveries** (permission `delivery.drive`, the role *Delivery driver*), drivers see the paid orders to deliver on their phone. **Start delivery** shares the phone’s location while they drive, only then, and the customer gets an email with a link to a map that shows where the driver is. **Delivered** stops sharing and completes the order. The customer’s map shows only the driver’s position and first name, nothing else about the order.

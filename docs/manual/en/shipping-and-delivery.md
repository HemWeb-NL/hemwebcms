# Shipping and delivery

## Shipping with a parcel service

Under **Shop settings → Shipping** you connect a shipping service:

- **Sendcloud** and **MyParcel**: PostNL, DHL, DPD, UPS, GLS and more with one account.
- **PostNL** and **DHL Parcel**: directly, with your own contract.

Each has a test environment and a **Test** button. Then, from a paid order, choose **Make shipping label**: the label opens as a PDF, the order becomes *shipped*, and the customer gets an email with the track & trace link. The order shows the parcel’s status; a delivered parcel completes the order. Weights come from the products, or a default weight.

**Pick-up points**: switch them on and customers search points near their postal code at the checkout, each with its own price. The label is made out to that point.

You also set the countries you deliver to, the shipping prices and the amount from which shipping is free.

## Countries and addresses

Under **Shop settings → We deliver to** you choose the countries the checkout offers: tick **Every country in the world**, or pick them from the list. Search a country by name, choose a whole part of the world (Europe, Asia …) or a group (European Union, European Economic Area, Benelux) with one click, and use **Select all** and **Select none** (on the countries found, when you searched). The chosen countries are listed by name; remove one with ×. **Your own country** comes first in the country select at checkout; the other countries follow sorted by their name in the site’s language.

The address form follows the country the customer chooses: its fields in the country’s order and with its names (*ZIP code* and *State* in the United States, *Postcode* in the United Kingdom, *Eircode* in Ireland, *CEP* in Brazil, *Prefecture* in Japan), the required fields, a list of states or provinces where an address needs one, and the postal code with an example and a check of its pattern. Countries without postal codes (Hong Kong, the United Arab Emirates, Ghana …) get no postal code field. The checkout checks every address the same way on the server.

### Address fields in other forms

Other forms on a site (an order or contact form, a site such as hemweb.nl or TheorieDelft) can use the same formats:

- **In the browser**: load `/shop-assets/address.js` and mark the form:

  ```html
  <script src="/shop-assets/address.js" defer></script>
  <form data-hw-address data-countries="NL,BE,DE" data-lang="nl">
    <select name="country"></select>
    <div data-hw-address-fields></div>
    …
  </form>
  ```

  The script fills the country select (when it is empty), draws the address fields of the chosen country, checks them before the form is sent and fills the hidden fields `street` and `address2`. The server gets `street`, `address2`, `district`, `city`, `region`, `postal_code` and `country` (and `street_name`, `house_number`, `house_addition` where the house number is a field of its own). `data-countries` takes ISO codes, `*` for every country, or nothing for the shop’s countries. In code: `HemwebAddress.mount(form, { countries, lang, country, formats, formatsUrl, prefix })` gives `value()`, `check()`, `problem()` (the first wrong field and its message, without showing it), `fill()` (the hidden `street` and `address2` without sending the form) and `set(address)` (choose its country and fill in a saved address). Fields in a hidden part of the form are not checked. Fields the server already drew for the chosen country (`data-hw-address-country="NL"` on the fields box) stay as they are, with their values and messages, until the customer picks another country.
- **The data**: `GET /shop-api/countries?lang=nl` (the shop’s countries; `&all=1`: every country, with parts of the world and groups) and `GET /shop-api/address-formats?country=FR` (or `FR,DE`, or `*`; without: the shop’s countries), with the labels in `lang`.
- **A site's own list of countries** (hemweb.nl, TheorieDelft): `data-formats-url` (or `formatsUrl`) points to a URL of the site that answers `{ formats, labels, autocomplete }`, with the formats from `compact()` (the labels every country shares come once, in `labels`).
- **Without the shop module**: give the formats to the page yourself, from the CMS’s `src/modules/shop/address-formats.js` (`format(cc)`, `localize(format, T)`, `compose(cc, fields)` to check what was sent) and `src/modules/shop/countries.js` (`list(lang)`, `name(cc, lang)`), as `window.HEMWEB_ADDRESS_FORMATS = { CC: format }` or a `data-formats` attribute; `/shop-assets/address.js` is served on every CMS site.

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

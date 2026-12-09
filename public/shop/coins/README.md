# Coin icons

Icons of the coins customers can pay with (Shop → Payments → Kraken), by lowercase symbol, served at `/shop-assets/coins/<symbol>.svg`. Sites load them from hemweb.nl (`HEMWEB_COIN_ICONS`, default `https://hemweb.nl/shop-assets/coins/`) and fall back to their own copy; a coin without an icon gets a badge with its symbol. `src/modules/shop/payments/coin-icons.js` lists them: update it when icons are added.

- All but `pep.svg`: [cryptocurrency-icons](https://github.com/spothq/cryptocurrency-icons) 0.18.1, colour set, CC0 1.0 (LICENSE-cryptocurrency-icons.md). `generic.svg` is that set's generic coin.
- `pep.svg`: Pepecoin's own icon (the pepecoin.be brand files).

A coin of your own can also use an https address of its own icon.

# Coin icons

The bundled coin logos, by lowercase symbol: [cryptocurrency-icons](https://github.com/spothq/cryptocurrency-icons) 0.18.1, colour set, CC0 1.0 (LICENSE-cryptocurrency-icons.md), and `pep.svg`, Pepecoin's own icon (the pepecoin.be brand files). `src/modules/shop/payments/coin-icons.js` lists them: update it when icons are added.

They are served at `/coin-icons/<symbol>` (src/modules/shop/payments/coin-logos.js). For a coin without one there, that route fetches the coin's own logo once from CoinGecko's public list of coins and keeps it in the data folder; otherwise it gives a badge with the symbol. Sites load the logos from hemweb.nl (`HEMWEB_COIN_ICONS`, default `https://hemweb.nl/coin-icons/`) and fall back to their own route.

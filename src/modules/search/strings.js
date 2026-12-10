'use strict';
// The search's texts on the website, in the languages sites use most (10 Dec 2026). English is the key; a language
// without its own texts gets the CMS's (English or Dutch, core/ui-i18n.js). Admin texts: i18n-search.nl.json.
const L = {
  nl: {
    Search: 'Zoeken', 'Search this site': 'Zoek op deze site', 'What are you looking for?': 'Waar ben je naar op zoek?', 'Nothing found for “{}”.': 'Niets gevonden voor “{}”.',
    '{} results for “{}”': '{} resultaten voor “{}”', '1 result for “{}”': '1 resultaat voor “{}”', 'Try other words, or look in the': 'Probeer andere woorden, of kijk in de', sitemap: 'sitemap',
    Everything: 'Alles', Page: 'Pagina', Pages: 'Pagina’s', 'Blog post': 'Blogbericht', 'Blog posts': 'Blogberichten', Product: 'Product', Products: 'Producten', Category: 'Categorie', Categories: 'Categorieën',
    'Go to': 'Ga naar', Close: 'Sluiten', 'See all results': 'Alle resultaten', 'Searching…': 'Zoeken…', 'to move': 'kiezen', 'to open': 'openen', 'to close': 'sluiten',
    'Results': 'Resultaten', 'Previous': 'Vorige', 'Next': 'Volgende', 'Page {} of {}': 'Pagina {} van {}', 'Search result pages': 'Pagina’s met resultaten', 'Filter by kind': 'Filter op soort',
    'Type to search': 'Typ om te zoeken', 'Opens in a new tab': 'Opent in een nieuw tabblad', 'Search box': 'Zoekvak', 'A search field that searches the whole site': 'Een zoekveld dat de hele site doorzoekt',
    Placeholder: 'Tekst in het veld', Sitemap: 'Sitemap', 'All pages of this site': 'Alle pagina’s van deze site',
  },
  de: {
    Search: 'Suche', 'Search this site': 'Diese Website durchsuchen', 'What are you looking for?': 'Wonach suchen Sie?', 'Nothing found for “{}”.': 'Nichts gefunden für „{}“.',
    '{} results for “{}”': '{} Ergebnisse für „{}“', '1 result for “{}”': '1 Ergebnis für „{}“', 'Try other words, or look in the': 'Versuchen Sie andere Wörter oder sehen Sie in der', sitemap: 'Sitemap',
    Everything: 'Alles', Page: 'Seite', Pages: 'Seiten', 'Blog post': 'Beitrag', 'Blog posts': 'Beiträge', Product: 'Produkt', Products: 'Produkte', Category: 'Kategorie', Categories: 'Kategorien',
    'Go to': 'Gehe zu', Close: 'Schließen', 'See all results': 'Alle Ergebnisse', 'Searching…': 'Suche läuft…', 'to move': 'wählen', 'to open': 'öffnen', 'to close': 'schließen',
    Results: 'Ergebnisse', Previous: 'Zurück', Next: 'Weiter', 'Page {} of {}': 'Seite {} von {}', 'Search result pages': 'Ergebnisseiten', 'Filter by kind': 'Nach Art filtern',
    'Type to search': 'Tippen, um zu suchen', 'Opens in a new tab': 'Öffnet in einem neuen Tab', Sitemap: 'Sitemap', 'All pages of this site': 'Alle Seiten dieser Website',
  },
  fr: {
    Search: 'Rechercher', 'Search this site': 'Rechercher sur ce site', 'What are you looking for?': 'Que cherchez-vous ?', 'Nothing found for “{}”.': 'Aucun résultat pour « {} ».',
    '{} results for “{}”': '{} résultats pour « {} »', '1 result for “{}”': '1 résultat pour « {} »', 'Try other words, or look in the': 'Essayez d’autres mots, ou consultez le', sitemap: 'plan du site',
    Everything: 'Tout', Page: 'Page', Pages: 'Pages', 'Blog post': 'Article', 'Blog posts': 'Articles', Product: 'Produit', Products: 'Produits', Category: 'Catégorie', Categories: 'Catégories',
    'Go to': 'Aller à', Close: 'Fermer', 'See all results': 'Tous les résultats', 'Searching…': 'Recherche…', 'to move': 'choisir', 'to open': 'ouvrir', 'to close': 'fermer',
    Results: 'Résultats', Previous: 'Précédent', Next: 'Suivant', 'Page {} of {}': 'Page {} sur {}', 'Search result pages': 'Pages de résultats', 'Filter by kind': 'Filtrer par type',
    'Type to search': 'Tapez pour rechercher', 'Opens in a new tab': 'S’ouvre dans un nouvel onglet', Sitemap: 'Plan du site', 'All pages of this site': 'Toutes les pages de ce site',
  },
  es: {
    Search: 'Buscar', 'Search this site': 'Buscar en este sitio', 'What are you looking for?': '¿Qué estás buscando?', 'Nothing found for “{}”.': 'No hay resultados para «{}».',
    '{} results for “{}”': '{} resultados para «{}»', '1 result for “{}”': '1 resultado para «{}»', 'Try other words, or look in the': 'Prueba con otras palabras o mira el', sitemap: 'mapa del sitio',
    Everything: 'Todo', Page: 'Página', Pages: 'Páginas', 'Blog post': 'Entrada', 'Blog posts': 'Entradas', Product: 'Producto', Products: 'Productos', Category: 'Categoría', Categories: 'Categorías',
    'Go to': 'Ir a', Close: 'Cerrar', 'See all results': 'Todos los resultados', 'Searching…': 'Buscando…', 'to move': 'elegir', 'to open': 'abrir', 'to close': 'cerrar',
    Results: 'Resultados', Previous: 'Anterior', Next: 'Siguiente', 'Page {} of {}': 'Página {} de {}', 'Search result pages': 'Páginas de resultados', 'Filter by kind': 'Filtrar por tipo',
    'Type to search': 'Escribe para buscar', 'Opens in a new tab': 'Se abre en una pestaña nueva', Sitemap: 'Mapa del sitio', 'All pages of this site': 'Todas las páginas de este sitio',
  },
};

function T(lang, s, ...args) {
  const l = String(lang || 'en').slice(0, 2);
  let out = (L[l] && L[l][s]) || null;
  if (out == null) { try { out = l === 'en' ? s : require('../../core/ui-i18n').t(l, s); } catch { out = s; } }
  for (const a of args) out = out.replace('{}', a);
  return out;
}

/** The texts the browser's instant search needs, in a language. */
const BROWSER = ['Search', 'Search this site', 'What are you looking for?', 'Nothing found for “{}”.', '{} results for “{}”', '1 result for “{}”', 'Go to', 'Close', 'See all results', 'Searching…',
  'to move', 'to open', 'to close', 'Results', 'Type to search', 'Opens in a new tab'];
const browser = (lang) => Object.fromEntries(BROWSER.map((k) => [k, T(lang, k)]));

module.exports = { T, browser, LANGS: Object.keys(L) };

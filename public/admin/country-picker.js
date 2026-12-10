// HemWeb CMS: the country picker of Shop settings ("We deliver to"), as App.countryPicker(host, state, onChange) (10 Dec 2026).
// Every country in the world, or a choice made with a search, per part of the world or group (Europe, the European
// Union …) and select all / none; the chosen countries listed by name, and the shop's own country (first in the
// country select at checkout). Names and parts of the world come from /shop-api/countries in the language of the CMS.
// state: { value: '*' or 'NL,BE,DE' (own country first), home: 'NL' or '' }; onChange(state) after every change;
// returns { set(value, home) } for changes made by someone else in the same form.
(function () {
  'use strict';
  var App = window.App, $ = App.$, $$ = App.$$, esc = App.esc;
  var worldData = {}; // per language of the CMS
  function loadWorld() {
    var lang = window.HemwebLang && window.HemwebLang.get ? window.HemwebLang.get() : 'en';
    if (worldData[lang]) return worldData[lang];
    worldData[lang] = fetch('/shop-api/countries?all=1&lang=' + encodeURIComponent(lang), { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      // the list in plain alphabetical order (the endpoint puts the shop's own country first)
      .then(function (d) { d.countries.sort(function (x, y) { return x.name.localeCompare(y.name, lang); }); return d; });
    worldData[lang].catch(function () { delete worldData[lang]; });
    return worldData[lang];
  }
  var fold = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); };
  function countryPicker(host, state, onChange) {
    var W = null, byCode = {}, chosen = [], q = '';
    var codesOf = function (v) { return String(v || '').toUpperCase().split(/[\s,;]+/).filter(function (c) { return c && c !== '*'; }); };
    var every = function () { return state.value === '*'; };
    function load() {
      chosen = codesOf(state.value).filter(function (c) { return !W || byCode[c]; });
      chosen = chosen.filter(function (c, i) { return chosen.indexOf(c) === i; });
    }
    var nameOf = function (c) { return byCode[c] ? byCode[c].name : c; };
    var byName = function (a, b) { return nameOf(a).localeCompare(nameOf(b)); };
    // the value saved: '*' or the chosen codes with the shop's own country first
    function emit() {
      if (!every()) {
        if (state.home && chosen.indexOf(state.home) < 0) state.home = '';
        var home = state.home || chosen[0] || '';
        state.value = (home ? [home] : []).concat(chosen.filter(function (c) { return c !== home; })).join(',');
      }
      onChange(state); paint();
    }
    host.innerHTML = '<p class="small muted">' + esc(App.t('Loading countries…')) + '</p>';
    loadWorld().then(function (data) {
      W = data; W.countries.forEach(function (c) { byCode[c.code] = c; });
      load(); draw();
    }).catch(function () {
      // without the list: the codes typed as before
      host.innerHTML = '<input data-cp-plain value="' + esc(state.value || '') + '" placeholder="NL, BE, DE" translate="no"><small>' + esc(App.t('Two-letter codes, separated by commas, or * for every country. The first is the default.')) + '</small>';
      $('[data-cp-plain]', host).addEventListener('input', function (e) { state.value = e.target.value.trim(); state.home = ''; onChange(state); });
    });
    function draw() {
      var groups = W.regions.filter(function (r) { return W.countries.some(function (c) { return c.region === r.id; }); }).map(function (r) {
        return { id: 'r:' + r.id, name: r.name, codes: W.countries.filter(function (c) { return c.region === r.id; }).map(function (c) { return c.code; }) };
      }).concat((W.groups || []).map(function (g) { return { id: 'g:' + g.id, name: g.name, codes: g.codes }; }));
      host.innerHTML = '<div class="cp">' +
        '<label class="check cp-every"><input type="checkbox" data-cp-every' + (every() ? ' checked' : '') + '> ' + esc(App.t('Every country in the world')) + ' <span class="muted small">(' + W.countries.length + ')</span></label>' +
        '<div class="cp-pick" data-cp-pick>' +
          '<div class="cp-bar"><input type="search" data-cp-q placeholder="' + esc(App.t('Search a country')) + '" aria-label="' + esc(App.t('Search a country')) + '" autocomplete="off">' +
          '<button type="button" class="btn btn-sm" data-cp-all>' + esc(App.t('Select all')) + '</button><button type="button" class="btn btn-sm" data-cp-none>' + esc(App.t('Select none')) + '</button></div>' +
          '<div class="cp-groups" role="group" aria-label="' + esc(App.t('Parts of the world')) + '">' + groups.map(function (g) {
            return '<button type="button" class="cp-group" data-cp-group="' + esc(g.id) + '" aria-pressed="false"><span translate="no">' + esc(g.name) + '</span> <small data-cp-count></small></button>';
          }).join('') + '</div>' +
          '<div class="cp-list" data-cp-list translate="no"></div>' +
        '</div>' +
        '<div class="cp-chosen" data-cp-chosen></div>' +
        '<label class="field cp-home"><span>' + esc(App.t('Your own country (first in the list at checkout)')) + '</span><select data-cp-home translate="no"></select></label>' +
      '</div>';
      var list = $('[data-cp-list]', host);
      function drawList() {
        var f = fold(q), shown = W.countries.filter(function (c) { return !f || fold(c.name).indexOf(f) >= 0 || c.code.toLowerCase() === f; });
        list.innerHTML = W.regions.map(function (r) {
          var cs = shown.filter(function (c) { return c.region === r.id; });
          return cs.length ? '<div class="cp-region"><b>' + esc(r.name) + '</b>' + cs.map(function (c) {
            return '<label class="cp-item"><input type="checkbox" value="' + c.code + '"' + (chosen.indexOf(c.code) >= 0 ? ' checked' : '') + '> <span>' + esc(c.name) + '</span> <small>' + c.code + '</small></label>';
          }).join('') + '</div>' : '';
        }).join('') || '<p class="small muted">' + esc(App.t('No country found.')) + '</p>';
      }
      var visible = function () { return $$('input[type=checkbox]', list).map(function (i) { return i.value; }); };
      drawList();
      $('[data-cp-every]', host).addEventListener('change', function (e) {
        if (e.target.checked) { state.value = '*'; } else { state.value = chosen.join(','); if (!chosen.length && state.home) chosen = [state.home]; }
        emit();
      });
      $('[data-cp-q]', host).addEventListener('input', function (e) { q = e.target.value.trim(); drawList(); });
      list.addEventListener('change', function (e) {
        var c = e.target.value, at = chosen.indexOf(c);
        if (e.target.checked && at < 0) chosen.push(c); else if (!e.target.checked && at >= 0) chosen.splice(at, 1);
        emit();
      });
      $('[data-cp-all]', host).addEventListener('click', function () { visible().forEach(function (c) { if (chosen.indexOf(c) < 0) chosen.push(c); }); emit(); });
      $('[data-cp-none]', host).addEventListener('click', function () { var v = q ? visible() : chosen.slice(); chosen = chosen.filter(function (c) { return v.indexOf(c) < 0; }); emit(); });
      $$('[data-cp-group]', host).forEach(function (b) {
        b.addEventListener('click', function () {
          var g = groups.filter(function (x) { return x.id === b.getAttribute('data-cp-group'); })[0], codes = g.codes.filter(function (c) { return byCode[c]; });
          var all = codes.every(function (c) { return chosen.indexOf(c) >= 0; });
          if (all) chosen = chosen.filter(function (c) { return codes.indexOf(c) < 0; });
          else codes.forEach(function (c) { if (chosen.indexOf(c) < 0) chosen.push(c); });
          emit();
        });
      });
      host.addEventListener('click', function (e) {
        var rm = e.target.closest('[data-cp-rm]'); if (!rm) return;
        chosen = chosen.filter(function (c) { return c !== rm.getAttribute('data-cp-rm'); }); emit();
      });
      $('[data-cp-home]', host).addEventListener('change', function (e) { state.home = e.target.value; emit(); });
      host._groups = groups;
      paint();
    }
    // the states that follow the choice: ticks, group buttons, the chosen list and the own country
    function paint() {
      if (!W || !$('.cp', host)) return;
      var all = every();
      $('[data-cp-every]', host).checked = all;
      $('[data-cp-pick]', host).hidden = all;
      $$('[data-cp-list] input', host).forEach(function (i) { i.checked = chosen.indexOf(i.value) >= 0; });
      (host._groups || []).forEach(function (g) {
        var b = $('[data-cp-group="' + g.id + '"]', host); if (!b) return;
        var codes = g.codes.filter(function (c) { return byCode[c]; }), n = codes.filter(function (c) { return chosen.indexOf(c) >= 0; }).length;
        b.classList.toggle('is-on', n === codes.length && n > 0); b.classList.toggle('is-some', n > 0 && n < codes.length);
        b.setAttribute('aria-pressed', n === codes.length && n > 0 ? 'true' : 'false');
        $('[data-cp-count]', b).textContent = n + '/' + codes.length;
      });
      var sorted = chosen.slice().sort(byName);
      $('[data-cp-chosen]', host).innerHTML = all
        ? '<p class="small">' + esc(App.t('The checkout offers every country in the world, sorted by name.')) + '</p>'
        : !chosen.length ? '<p class="small warn-text">' + esc(App.t('Choose at least one country.')) + '</p>'
          : '<p class="small"><b>' + esc(App.t('{} countries chosen', chosen.length)) + '</b></p><div class="cp-chips" translate="no">' + sorted.map(function (c) {
            return '<span class="cp-chip">' + esc(nameOf(c)) + ' <small>' + c + '</small><button type="button" data-cp-rm="' + c + '" aria-label="' + esc(App.t('Remove') + ' ' + nameOf(c)) + '" title="' + esc(App.t('Remove')) + '">×</button></span>';
          }).join('') + '</div>';
      var opts = all ? W.countries.map(function (c) { return c.code; }) : sorted;
      var home = state.home && opts.indexOf(state.home) >= 0 ? state.home : (all ? (W.default || 'NL') : (codesOf(state.value)[0] || ''));
      $('[data-cp-home]', host).innerHTML = opts.map(function (c) { return '<option value="' + c + '"' + (c === home ? ' selected' : '') + '>' + esc(nameOf(c)) + '</option>'; }).join('');
      $('[data-cp-home]', host).closest('.cp-home').hidden = !opts.length;
    }
    return {
      // a change from someone else in the form (live editing)
      set: function (value, home) {
        if (value === state.value && (home || '') === (state.home || '')) return;
        state.value = value; state.home = home || '';
        if (W) { load(); paint(); }
      },
    };
  }
  App.countryPicker = countryPicker;
})();

'use strict';
/*
 * What changed in each version of HemWeb CMS, in words for the people who run a site (not the commit log). The blog
 * module's post on a CMS update (modules/blog, "Updates") lists the lines of every version since the site's last one;
 * a version without lines here falls back to the descriptions of its migrations.
 *
 * For a new release: add its version at the top, a few short lines in English and Dutch.
 */
const CHANGELOG = {
  '1.14.0': {
    en: [
      'Install with Docker: an install script sets up the CMS and its own mail server with Docker on any Linux server (amd64 and arm64), with --update, --status and --uninstall.',
      'Copies installed with the Windows or Ubuntu installer, or with Docker, now get their updates through that installer.',
      'Analytics: a world map of where your visitors are, on the Analytics page and the dashboard. It uses the browser’s time zone, never the IP address.',
      'Protection against quantum computers: HTTPS, mail and code updates use post-quantum key exchange where the server supports it, and the security report shows where your site stands.',
      'Live chat: you only show as online for visitors after switching it on yourself, the chat can be set to answer with the AI only, and answers can use your site’s own data, pictures and buttons.',
      'A site that was installed before its code repository existed can be linked to it later, and the AI assistant is available even when the setup wizard was left open.',
      'The built-in theme no longer shows a link to the admin in the site menu; signing in stays at /admin.',
    ],
    nl: [
      'Installeren met Docker: een installatiescript zet de CMS en een eigen mailserver met Docker op elke Linux-server (amd64 en arm64), met --update, --status en --uninstall.',
      'Installaties met de installer voor Windows of Ubuntu, of met Docker, krijgen hun updates nu via die installer.',
      'Statistieken: een wereldkaart van waar je bezoekers zijn, op de pagina Statistieken en het dashboard. Op basis van de tijdzone van de browser, nooit het IP-adres.',
      'Bescherming tegen quantumcomputers: HTTPS, mail en code-updates gebruiken een post-quantum sleuteluitwisseling waar de server dat ondersteunt, en het beveiligingsrapport laat zien hoe je site ervoor staat.',
      'Livechat: je staat pas online voor bezoekers als je dat zelf aanzet, de chat kan alleen met AI antwoorden, en antwoorden kunnen de gegevens, foto’s en knoppen van je eigen site gebruiken.',
      'Een site die geïnstalleerd werd voordat zijn code-repository bestond, kan daar later aan gekoppeld worden, en de AI-assistent is er ook als de installatiewizard open bleef staan.',
      'Het standaardthema toont geen link naar het beheer meer in het menu van de site; inloggen blijft via /admin.',
    ],
  },
  '1.13.1': {
    en: ['A tray icon for Windows and Ubuntu with the status, updates, logs and uninstall, and improvements to both installers.', 'Updating Node.js on Windows tries again when Windows Installer is busy or not running.'],
    nl: ['Een pictogram in het systeemvak voor Windows en Ubuntu met de status, updates, logboeken en verwijderen, en verbeteringen aan beide installers.', 'Node.js bijwerken op Windows probeert het opnieuw als Windows Installer bezig is of niet draait.'],
  },
};

/** The lines of one version in a language (English when that language has none), or []. */
function notes(version, lang = 'en') {
  const v = CHANGELOG[version];
  if (!v) return [];
  return (v[lang] && v[lang].length ? v[lang] : v.en) || [];
}

module.exports = { CHANGELOG, notes, versions: () => Object.keys(CHANGELOG) };

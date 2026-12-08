'use strict';
/*
 * A CMS installed with one of HemWeb's installers (HEMWEB_PACKAGED, set by the installer): the program files and Node.js
 * come with the installer and are replaced as a whole by its next version, so the CMS never changes them itself
 * (System → CMS updates, Node.js / npm and fixing packages under Security → Maintenance). The website's own updates
 * (a site that is a project of its own) still work.
 *
 *   deb     the Ubuntu package (.deb / .run): /opt/hemweb-cms, updated with the tray icon or apt
 *   msi     the Windows installer: Program Files\HemWeb CMS, updated with the tray icon or the newest MSI
 *   docker  the Docker image: updated with install.sh --update (docker compose pull)
 */
const KINDS = ['deb', 'msi', 'docker'];

/** 'deb' | 'msi' | 'docker', or '' for a CMS that is not installed by an installer. */
function kind() {
  const k = String(process.env.HEMWEB_PACKAGED || '').trim().toLowerCase();
  return KINDS.includes(k) ? k : '';
}

const HOW = {
  deb: 'This CMS was installed with the Ubuntu package: update it with the tray icon (Check for updates) or with the newest hemweb-cms .deb from the release (sudo apt install ./hemweb-cms_<version>_amd64.deb). Node.js comes with it.',
  msi: 'This CMS was installed with the Windows installer: update it with the tray icon (Check for updates) or with the newest MSI from the release. Node.js comes with it.',
  docker: 'This CMS runs in Docker: update it with sudo bash install.sh --update (or docker compose pull && docker compose up -d in its folder). Node.js comes with the image.',
};
/** What to tell someone who wants to update this installed CMS ('' when it is not installed by an installer). */
const how = (k = kind()) => HOW[k] || '';

module.exports = { kind, how, KINDS };

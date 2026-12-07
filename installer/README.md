# HemWeb CMS installers

Installers for a single HemWeb CMS site on its own server or computer. Each one brings its own Node.js, runs the CMS
as a service that starts with the machine and can set up HTTPS (the CMS's own Let's Encrypt support) and a mail server
for the domain. Sites that HemWeb sets up itself (live, test and develop from GitHub) keep using HemWeb's own server
setup; these installers are for everyone else.

| Download | For | How |
| --- | --- | --- |
| `HemWebCMS-<version>-en.msi`, `-nl.msi` | Windows Server 2016+ / Windows 10+, 64-bit | Double-click: a setup wizard |
| `hemweb-cms_<version>_amd64.deb` | Ubuntu 24.04 (and 22.04, Debian 12), 64-bit | `sudo apt install ./hemweb-cms_<version>_amd64.deb`: questions in the terminal |
| `HemWebCMS-<version>-linux-x64.run` | the same | `bash HemWebCMS-<version>-linux-x64.run`: a window on a desktop, the terminal over SSH |

After installing, open `/admin` on the site (the installer says where) and create your account in the setup wizard.

## What gets installed

**Windows (MSI)**

- `C:\Program Files\HemWeb CMS`: `app` (the CMS, minified and obfuscated), `node` (Node.js 22), `tools` (the
  service wrapper WinSW and the configuration script), `redist` (hMailServer and the Visual C++ runtime).
- The Windows service **HemWeb CMS** (`hemweb-cms`, LocalSystem, restarts on failure).
- The site: `C:\ProgramData\HemWeb CMS\site` (`.env`, `data\` with the database and uploads), locked to SYSTEM and
  the administrators. Logs and `setup-status.json` next to it. Kept on uninstall and upgrade.
- With a domain: HTTPS on ports 80 and 443 (Let's Encrypt) and, if chosen, **hMailServer** with DKIM, `noreply@`
  for the CMS, `postmaster@` forwarded to you and IMAP for the webmail. Windows Installer can't run other installers
  during an MSI, so the scheduled task *HemWeb CMS mail setup* installs the mail server right after the MSI finishes.
  The DNS records to make are then in `C:\ProgramData\HemWeb CMS\dns-records.txt`.
- Firewall rules *HemWeb CMS web* / *HemWeb CMS mail*, Start menu entries for the admin, the setup log, the tray icon
  and uninstalling. `C:\ProgramData\HemWeb CMS\info.json` tells the tray icon the site's address (readable by users).

Unattended: `msiexec /i HemWebCMS-<version>-en.msi /qn DOMAIN=www.example.com ADMINEMAIL=you@example.com`
(also `PORT=3000`, `INSTALLMAIL=1`, `USEHTTPS=1`, `OPENFIREWALL=1`; set one to an empty value to switch it off, e.g.
`INSTALLMAIL=""`).

**Ubuntu (deb / run)**

- `/opt/hemweb-cms` (`app`, `node`), the systemd service `hemweb-cms` as the user `hemweb` (it may use ports 80 and
  443 without root), `/usr/sbin/hemweb-cms-setup`.
- The site: `/var/lib/hemweb-cms/site` (`.env`, `data/`), kept on removal and purge. Log: `/var/log/hemweb-cms`.
- With a domain: HTTPS (Let's Encrypt) and, if chosen, Postfix, Dovecot and OpenDKIM from Ubuntu's own packages,
  installed by `hemweb-cms-mail-setup.service` as soon as apt is done. DNS records: `/var/lib/hemweb-cms/dns-records.txt`.
- ufw rules (SSH stays open). Unattended: preseed the questions (`hemweb-cms/domain`, `/email`, `/https`, `/mail`,
  `/port`, `/firewall`, `/language`) with `debconf-set-selections`, or
  `sudo bash HemWebCMS-<version>-linux-x64.run --domain www.example.com --email you@example.com --yes`.
- The tray icon (`hemweb-cms-tray`, GTK with Ayatana AppIndicator: Ubuntu Desktop shows it out of the box) and
  `/var/lib/hemweb-cms/info.json` for it.
- Later: `sudo hemweb-cms-setup status`, `sudo hemweb-cms-setup` (asks again when there is no `.env`).

## The tray icon and uninstalling

Both installers add a **tray icon** that starts when you sign in (Start menu / app menu: *HemWeb CMS (tray icon)*).
It shows whether the server runs and offers: open the admin or the website, restart / stop / start the server,
**updates** (the newest release on GitHub, checked daily; the download is checked against `SHA256SUMS.txt` before it
is installed), **settings** (domain, email, port, HTTPS), the **mail server** (set up or repair, the DNS records,
restart), the logs, and **Uninstall HemWeb CMS**. Changes ask for administrator rights (UAC on Windows, your password
through pkexec on Ubuntu).

Uninstalling keeps the website's data unless you tick *Also delete the website's data*; *Also remove the mail server*
removes hMailServer (Windows) or Postfix, Dovecot and OpenDKIM (Ubuntu).

- Windows: the tray menu, Start menu *Uninstall HemWeb CMS*, or *Apps* in Settings (that one keeps the data and the
  mail server). Without a desktop: `powershell -ExecutionPolicy Bypass -File "C:\Program Files\HemWeb CMS\tools\setup.ps1" -Phase uninstall-all [-RemoveData] [-RemoveMail]`
  (copy the script to a temporary folder first, since it removes its own folder).
- Ubuntu: the tray menu, the app menu *Uninstall HemWeb CMS*, `bash HemWebCMS-<version>-linux-x64.run --uninstall`, or
  `sudo hemweb-cms-setup uninstall [--remove-data] [--remove-mail] [--yes]`. `sudo apt remove hemweb-cms` keeps
  everything but the program; `sudo apt purge hemweb-cms` also deletes the site.

The same actions without the tray: `sudo hemweb-cms-setup restart|start|stop|info|mail-now|mail-restart` and
`sudo hemweb-cms-setup settings --domain www.example.com --email you@example.com --port 3000 --https yes` on Ubuntu;
`setup.ps1 -Phase restart|start|stop|info|mail-now|mail-restart|settings` on Windows.

## Building

The bundled programs are listed with their SHA-256 (or Authenticode signer) in `payloads.json`; the build scripts
download them into `installer/cache` once and refuse a file that doesn't match. Output goes to `installer/out`.

- **Windows**: Node.js 22, the .NET 8 SDK and WiX 5:
  `dotnet tool install --global wix --version 5.0.2`, then
  `wix extension add -g WixToolset.UI.wixext/5.0.2 WixToolset.Util.wixext/5.0.2`, then
  `powershell -ExecutionPolicy Bypass -File installer\windows\build.ps1`.
  `installer\windows\sandbox-test.ps1` tests both MSIs in Windows Sandbox.
- **Ubuntu**: on Linux x86-64 with Node.js 22 and `dpkg-deb`: `bash installer/linux/build.sh`.

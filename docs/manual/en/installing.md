# Installing

There are four ways to get HemWeb XMS running. Each installs its own Node.js, runs the XMS as a service that starts with the machine, and can set up HTTPS (a free Let’s Encrypt certificate) and a mail server for your domain.

| Download | For | How |
|---|---|---|
| `HemWebCMS-<version>-en.msi` or `-nl.msi` | Windows Server 2016 or newer, Windows 10 or 11 (64-bit) | Double-click: a setup wizard |
| `hemweb-cms_<version>_amd64.deb` | Ubuntu 24.04 (also 22.04 and Debian 12), 64-bit | `sudo apt install ./hemweb-cms_<version>_amd64.deb` |
| `HemWebCMS-<version>-linux-x64.run` | the same | `bash HemWebCMS-<version>-linux-x64.run`: a window on a desktop, questions in the terminal over SSH |
| `hemweb-xms-docker-install.sh` | any 64-bit Linux server with Docker (amd64 or arm64) | `sudo bash hemweb-xms-docker-install.sh` |

The downloads are on the [releases page on GitHub](https://github.com/HemWeb-NL/hemwebcms/releases) and on [hemweb.nl/xms](https://hemweb.nl/en/xms). Check a download against `SHA256SUMS.txt` from the same release.

Would you rather not install anything yourself? HemWeb sets up a server with the XMS, your domain name and email for you: [order at hemweb.nl](https://hemweb.nl/en/xms/order).

## Before you start

- For HTTPS your domain name must point to the server (an A record, and AAAA for IPv6), and ports 80 and 443 must be open.
- For the mail server also ports 25, 465, 587 and 993. After installing, the installer writes the DNS records your mail needs (SPF, DKIM, DMARC) to a file `dns-records.txt`; add them at your domain’s DNS.
- Without a domain the XMS runs on a port of your choice (3000 by default), for example to try it out.

## Windows (MSI)

1. Download the English or Dutch MSI and double-click it.
2. The wizard asks your domain, email address, the port, whether to install the mail server, HTTPS and the firewall.
3. When it is done, the browser opens `/admin` and the [installation wizard](setup-wizard.md) starts.

What it installs: `C:\Program Files\HemWeb CMS` (the XMS and Node.js), the Windows service **HemWeb CMS**, and your site’s data in `C:\ProgramData\HemWeb CMS\site` (kept when you uninstall or upgrade). The mail server (hMailServer, with DKIM) is installed right after the MSI by the scheduled task *HemWeb CMS mail setup*.

Unattended: `msiexec /i HemWebCMS-<version>-en.msi /qn DOMAIN=www.example.com ADMINEMAIL=you@example.com` (also `PORT=3000`, `INSTALLMAIL=1`, `USEHTTPS=1`, `OPENFIREWALL=1`).

> **Note:** On a Windows PC with Smart App Control switched on, Windows may block the service until the installer’s programs are code-signed. Windows Server is not affected.

## Ubuntu (deb or run)

`sudo apt install ./hemweb-cms_<version>_amd64.deb` asks its questions in the terminal. The `.run` file shows a window on a desktop and asks in the terminal over SSH. Without questions:

```bash
sudo bash HemWebCMS-<version>-linux-x64.run --domain www.example.com --email you@example.com --yes
```

It installs `/opt/hemweb-cms`, the systemd service `hemweb-cms` (running as the user `hemweb`), and your site’s data in `/var/lib/hemweb-cms/site`. The mail server uses Postfix, Dovecot and OpenDKIM from Ubuntu. Later: `sudo hemweb-cms-setup status`, `sudo hemweb-cms-setup restart`, or `sudo hemweb-cms-setup settings --domain … --https yes`.

## Docker

```bash
curl -fsSLO https://github.com/HemWeb-NL/hemwebcms/releases/latest/download/hemweb-xms-docker-install.sh
sudo bash hemweb-xms-docker-install.sh
```

The script asks your domain, email address, HTTPS, the mail server, the port and the language, installs Docker when it is missing (after asking), and puts everything in one folder: `/opt/hemweb-xms`. Back that folder up as a whole. Later:

- `sudo bash /opt/hemweb-xms/install.sh --update`: the newest version; your site keeps its data.
- `--status`: what runs, and the DNS records your mail needs.
- `--uninstall`: stops the XMS (your data stays); add `--remove-data` to delete it too.

## The tray icon

The Windows and Ubuntu installers add a tray icon. It shows whether your site runs and lets you open the admin or the website, restart, stop or start the server, install **updates** (checked daily; every download is checked against its checksum), change the **settings** (domain, email, port, HTTPS), set up or repair the **mail server**, read the logs and **uninstall**.

## Updating an installed XMS

An XMS installed with the MSI, the `.deb` or Docker is updated by its installer: the tray icon, the newest MSI or `.deb`, or `install.sh --update`. **System → CMS updates** in the admin tells you which. Your site’s data, settings and own modules always stay. See [Updates and backups](updates-and-backups.md).

## Uninstalling

Use the tray icon, the Start menu or app menu entry *Uninstall HemWeb CMS*, or:

- Windows: *Apps* in Settings (keeps your data and the mail server).
- Ubuntu: `sudo hemweb-cms-setup uninstall [--remove-data] [--remove-mail]`, or `sudo apt remove hemweb-cms` (keeps the site) / `sudo apt purge hemweb-cms` (deletes it).

Your website’s data is kept unless you choose to delete it.

## From the source (developers)

With Node.js 22.13 or newer:

```bash
git clone https://github.com/HemWeb-NL/hemwebcms
cd hemwebcms && npm ci && npm run build
cd dist && npm install --omit=dev --ignore-scripts && node server.js
```

Open `http://localhost:3000/admin`. Settings go in `.env` (see `.env.example`); see [Extending](extending.md).

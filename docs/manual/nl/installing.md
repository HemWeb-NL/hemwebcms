# Installeren

Je kunt HemWeb XMS op vier manieren aan de praat krijgen. Elke manier installeert zijn eigen Node.js, draait de XMS als dienst die met de computer opstart, en kan HTTPS (een gratis certificaat van Let’s Encrypt) en een mailserver voor je domein instellen.

| Download | Voor | Hoe |
|---|---|---|
| `HemWebCMS-<versie>-en.msi` of `-nl.msi` | Windows Server 2016 of nieuwer, Windows 10 of 11 (64-bit) | Dubbelklikken: een installatiewizard |
| `hemweb-cms_<versie>_amd64.deb` | Ubuntu 24.04 (ook 22.04 en Debian 12), 64-bit | `sudo apt install ./hemweb-cms_<versie>_amd64.deb` |
| `HemWebCMS-<versie>-linux-x64.run` | hetzelfde | `bash HemWebCMS-<versie>-linux-x64.run`: een venster op een desktop, vragen in de terminal via SSH |
| `hemweb-xms-docker-install.sh` | elke 64-bit Linux-server met Docker (amd64 of arm64) | `sudo bash hemweb-xms-docker-install.sh` |

De downloads staan op de [releasepagina op GitHub](https://github.com/HemWeb-NL/hemwebcms/releases) en op [hemweb.nl/xms](https://hemweb.nl/nl/xms). Controleer een download met `SHA256SUMS.txt` uit dezelfde release.

Liever niets zelf installeren? HemWeb zet een server met de XMS, je domeinnaam en e-mail voor je klaar: [bestel op hemweb.nl](https://hemweb.nl/nl/xms/bestellen).

## Voordat je begint

- Voor HTTPS moet je domeinnaam naar de server wijzen (een A-record, en AAAA voor IPv6), en moeten poort 80 en 443 open staan.
- Voor de mailserver ook poort 25, 465, 587 en 993. Na de installatie schrijft de installer de DNS-records die je mail nodig heeft (SPF, DKIM, DMARC) in een bestand `dns-records.txt`; voeg ze toe bij de DNS van je domein.
- Zonder domein draait de XMS op een poort naar keuze (standaard 3000), bijvoorbeeld om hem uit te proberen.

## Windows (MSI)

1. Download de Nederlandse of Engelse MSI en dubbelklik erop.
2. De wizard vraagt je domein, e-mailadres, de poort, of de mailserver geïnstalleerd moet worden, HTTPS en de firewall.
3. Als hij klaar is, opent de browser `/admin` en start de [installatiewizard](setup-wizard.md).

Wat er geïnstalleerd wordt: `C:\Program Files\HemWeb CMS` (de XMS en Node.js), de Windows-dienst **HemWeb CMS**, en de gegevens van je site in `C:\ProgramData\HemWeb CMS\site` (die blijven bij verwijderen en upgraden). De mailserver (hMailServer, met DKIM) wordt direct na de MSI geïnstalleerd door de geplande taak *HemWeb CMS mail setup*.

Zonder vragen: `msiexec /i HemWebCMS-<versie>-nl.msi /qn DOMAIN=www.voorbeeld.nl ADMINEMAIL=jij@voorbeeld.nl` (ook `PORT=3000`, `INSTALLMAIL=1`, `USEHTTPS=1`, `OPENFIREWALL=1`).

> **Opmerking:** Op een Windows-pc met Smart App Control kan Windows de dienst blokkeren zolang de programma’s van de installer niet ondertekend zijn. Windows Server heeft daar geen last van.

## Ubuntu (deb of run)

`sudo apt install ./hemweb-cms_<versie>_amd64.deb` stelt zijn vragen in de terminal. Het `.run`-bestand toont een venster op een desktop en vraagt in de terminal via SSH. Zonder vragen:

```bash
sudo bash HemWebCMS-<versie>-linux-x64.run --domain www.voorbeeld.nl --email jij@voorbeeld.nl --yes
```

Het installeert `/opt/hemweb-cms`, de systemd-dienst `hemweb-cms` (als de gebruiker `hemweb`), en de gegevens van je site in `/var/lib/hemweb-cms/site`. De mailserver gebruikt Postfix, Dovecot en OpenDKIM van Ubuntu. Later: `sudo hemweb-cms-setup status`, `sudo hemweb-cms-setup restart`, of `sudo hemweb-cms-setup settings --domain … --https yes`.

## Docker

```bash
curl -fsSLO https://github.com/HemWeb-NL/hemwebcms/releases/latest/download/hemweb-xms-docker-install.sh
sudo bash hemweb-xms-docker-install.sh
```

Het script vraagt je domein, e-mailadres, HTTPS, de mailserver, de poort en de taal, installeert Docker als dat er nog niet is (na het te vragen), en zet alles in één map: `/opt/hemweb-xms`. Maak een back-up van die map als geheel. Later:

- `sudo bash /opt/hemweb-xms/install.sh --update`: de nieuwste versie; je site houdt zijn gegevens.
- `--status`: wat er draait, en de DNS-records die je mail nodig heeft.
- `--uninstall`: stopt de XMS (je gegevens blijven); met `--remove-data` worden ze ook verwijderd.

## Het pictogram in het systeemvak

De installers voor Windows en Ubuntu zetten een pictogram in het systeemvak. Het laat zien of je site draait en daarmee open je het beheer of de website, herstart, stop of start je de server, installeer je **updates** (elke dag gecontroleerd; elke download wordt met zijn controlesom gecontroleerd), wijzig je de **instellingen** (domein, e-mail, poort, HTTPS), stel je de **mailserver** in of herstel je hem, lees je de logboeken en **verwijder** je de XMS.

## Een geïnstalleerde XMS bijwerken

Een XMS die met de MSI, de `.deb` of Docker is geïnstalleerd, wordt bijgewerkt met zijn installer: het pictogram in het systeemvak, de nieuwste MSI of `.deb`, of `install.sh --update`. **Systeem → CMS-updates** in het beheer zegt welke. De gegevens, instellingen en eigen modules van je site blijven altijd. Zie [Updates en back-ups](updates-and-backups.md).

## Verwijderen

Gebruik het pictogram in het systeemvak, het item *Uninstall HemWeb CMS* in het startmenu of appmenu, of:

- Windows: *Apps* in Instellingen (houdt je gegevens en de mailserver).
- Ubuntu: `sudo hemweb-cms-setup uninstall [--remove-data] [--remove-mail]`, of `sudo apt remove hemweb-cms` (houdt de site) / `sudo apt purge hemweb-cms` (verwijdert hem).

De gegevens van je website blijven bewaard, tenzij je kiest om ze te verwijderen.

## Vanuit de broncode (ontwikkelaars)

Met Node.js 22.13 of nieuwer:

```bash
git clone https://github.com/HemWeb-NL/hemwebcms
cd hemwebcms && npm ci && npm run build
cd dist && npm install --omit=dev --ignore-scripts && node server.js
```

Open `http://localhost:3000/admin`. Instellingen staan in `.env` (zie `.env.example`); zie [De XMS uitbreiden](extending.md).

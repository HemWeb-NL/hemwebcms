#!/usr/bin/python3
"""HemWeb CMS tray icon for Ubuntu (GTK 3 + Ayatana AppIndicator; installed as /usr/bin/hemweb-cms-tray).

Shows whether the CMS runs and offers: open the admin or the website, restart / stop / start the server, updates (the
newest release on GitHub: download the .deb, check its SHA-256, install it with apt), settings (domain, email, port,
HTTPS), the mail server (set up, repair, DNS records, restart), the logs, and uninstalling. Changes run
hemweb-cms-setup through pkexec (the system asks for your password). It reads only what every user may read:
/var/lib/hemweb-cms/info.json and setup-status (the site's .env stays locked).

  hemweb-cms-tray                  the icon (started at sign-in)
  hemweb-cms-tray --uninstall      the uninstall window (menu: Uninstall HemWeb CMS)
  hemweb-cms-tray --selftest FILE  what the icon would show, as JSON (for tests; no display needed)
"""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

STATE = '/var/lib/hemweb-cms'
SETUP = '/usr/sbin/hemweb-cms-setup'
API = 'https://api.github.com/repos/HemWebNL/hemwebcms/releases/latest'
ICON = 'hemweb-cms'
NL = (os.environ.get('LANGUAGE') or os.environ.get('LC_ALL') or os.environ.get('LC_MESSAGES') or os.environ.get('LANG') or '').startswith('nl')


def t(en, nl):
    return nl if NL else en


def info():
    d = {'version': '', 'siteUrl': '', 'adminUrl': 'http://localhost:3000/admin/', 'domain': '', 'host': '', 'port': '3000',
         'https': False, 'mail': False, 'email': '', 'lang': ''}
    try:
        with open(os.path.join(STATE, 'info.json')) as f:
            d.update(json.load(f))
    except (OSError, ValueError):
        pass
    try:
        with open(os.path.join(STATE, 'setup-status')) as f:
            for line in f:
                k, _, v = line.strip().partition('=')
                d['status_' + k] = v
    except OSError:
        pass
    if not d['version']:
        try:
            with open('/opt/hemweb-cms/app/package.json') as f:
                d['version'] = json.load(f).get('version', '')
        except (OSError, ValueError):
            pass
    d['hostname'] = d.get('host') or d.get('domain') or ''
    return d


def service_state(unit='hemweb-cms'):
    try:
        r = subprocess.run(['systemctl', 'is-active', unit], capture_output=True, text=True, timeout=10)
        return r.stdout.strip() or 'unknown'
    except (OSError, subprocess.SubprocessError):
        return 'unknown'


def answers(i):
    """Whether the CMS takes connections (when systemd can't say, e.g. in a container)."""
    import socket
    port = 80 if i.get('https') else int(i.get('port') or 3000)
    try:
        socket.create_connection(('127.0.0.1', port), timeout=0.3).close()
        return True
    except OSError:
        return False


def installed(pkg):
    return subprocess.run(['dpkg', '-s', pkg], capture_output=True).returncode == 0


def version_tuple(v):
    try:
        return tuple(int(x) for x in v.lstrip('vV').split('.')[:3])
    except ValueError:
        return (0,)


def latest_release():
    req = urllib.request.Request(API, headers={'User-Agent': 'hemweb-cms-tray', 'Accept': 'application/vnd.github+json'})
    with urllib.request.urlopen(req, timeout=20) as r:
        d = json.load(r)
    return {'tag': d['tag_name'], 'page': d['html_url'], 'assets': {a['name']: a['browser_download_url'] for a in d.get('assets', [])}}


def selftest(path):
    i = info()
    out = {k: i[k] for k in ('version', 'adminUrl', 'siteUrl', 'hostname', 'https', 'mail')}
    out['service'] = service_state()
    try:
        with urllib.request.urlopen(i['adminUrl'].replace('localhost', '127.0.0.1'), timeout=20) as r:
            out['adminHttp'] = r.status
    except urllib.error.HTTPError as e:
        out['adminHttp'] = e.code
    except Exception as e:  # noqa: BLE001
        out['adminHttp'] = str(e)
    try:
        r = latest_release()
        out['latest'] = r['tag']
        out['assets'] = sorted(r['assets'])
    except Exception as e:  # noqa: BLE001
        out['latest'] = 'error: %s' % e
    with open(path, 'w') as f:
        json.dump(out, f, indent=1)
    return 0


# ---------------------------------------------------------------- the window parts (GTK)
def gtk():
    import gi
    gi.require_version('Gtk', '3.0')
    from gi.repository import Gtk, GLib
    return Gtk, GLib


def message(text, kind='info', title='HemWeb CMS'):
    Gtk, _ = gtk()
    types = {'info': Gtk.MessageType.INFO, 'error': Gtk.MessageType.ERROR, 'question': Gtk.MessageType.QUESTION, 'warning': Gtk.MessageType.WARNING}
    buttons = Gtk.ButtonsType.OK_CANCEL if kind == 'question' else Gtk.ButtonsType.OK
    d = Gtk.MessageDialog(message_type=types.get(kind, Gtk.MessageType.INFO), buttons=buttons, text=title)
    d.format_secondary_text(text)
    d.set_icon_name(ICON)
    r = d.run()
    d.destroy()
    return r == Gtk.ResponseType.OK


def notify(text, error=False):
    try:
        subprocess.Popen(['notify-send', '-i', ICON, '-u', 'critical' if error else 'normal', 'HemWeb CMS', text])
    except OSError:
        pass


def uninstall_dialog():
    """Asks what to remove, then runs the removal through pkexec. True when it started."""
    Gtk, _ = gtk()
    d = Gtk.Dialog(title=t('Uninstall HemWeb CMS', 'HemWeb CMS verwijderen'))
    d.set_icon_name(ICON)
    d.add_button(t('Cancel', 'Annuleren'), Gtk.ResponseType.CANCEL)
    d.add_button(t('Uninstall', 'Verwijderen'), Gtk.ResponseType.OK)
    box = d.get_content_area()
    box.set_spacing(10)
    box.set_border_width(14)
    label = Gtk.Label(label=t('This removes HemWeb CMS: the server, its service and the tray icon. The website\'s data is kept unless you choose otherwise.',
                              'Dit verwijdert HemWeb CMS: de server, de service en het pictogram. De gegevens van de website blijven, tenzij je hieronder iets anders kiest.'))
    label.set_line_wrap(True)
    label.set_max_width_chars(60)
    label.set_xalign(0)
    data = Gtk.CheckButton(label=t('Also delete the website\'s data (database, uploads, settings). This can\'t be undone.',
                                   'Ook de gegevens van de website verwijderen (database, uploads, instellingen). Dit kan niet ongedaan worden gemaakt.'))
    mail = Gtk.CheckButton(label=t('Also remove the mail server (Postfix, Dovecot, OpenDKIM)', 'Ook de mailserver verwijderen (Postfix, Dovecot, OpenDKIM)'))
    mail.set_sensitive(installed('postfix') or installed('dovecot-core'))
    for w in (label, data, mail):
        box.pack_start(w, False, False, 0)
    d.show_all()
    while True:
        r = d.run()
        if r != Gtk.ResponseType.OK:
            d.destroy()
            return False
        if data.get_active() and not message(t('Really delete the website\'s data? Make a backup first if you want to keep anything.',
                                               'De gegevens van de website echt verwijderen? Maak eerst een back-up als je iets wilt bewaren.'), 'question'):
            continue
        break
    args = ['pkexec', SETUP, 'uninstall', '--yes'] + (['--remove-data'] if data.get_active() else []) + (['--remove-mail'] if mail.get_active() else [])
    d.destroy()
    r = subprocess.run(args, capture_output=True, text=True)
    if r.returncode in (126, 127):  # the password window was closed
        return False
    if r.returncode != 0:
        message((r.stdout + r.stderr)[-800:] or t('The removal did not finish.', 'Het verwijderen is niet gelukt.'), 'error')
        return False
    message(t('HemWeb CMS has been removed.', 'HemWeb CMS is verwijderd.'))
    return True


class Tray:
    def __init__(self):
        self.Gtk, self.GLib = gtk()
        import gi
        try:
            gi.require_version('AyatanaAppIndicator3', '0.1')
            from gi.repository import AyatanaAppIndicator3 as AppIndicator
        except (ValueError, ImportError):
            gi.require_version('AppIndicator3', '0.1')
            from gi.repository import AppIndicator3 as AppIndicator
        Gtk = self.Gtk
        self.busy = False
        self.pending = None
        self.ind = AppIndicator.Indicator.new('hemweb-cms', ICON, AppIndicator.IndicatorCategory.APPLICATION_STATUS)
        self.ind.set_status(AppIndicator.IndicatorStatus.ACTIVE)
        self.ind.set_title('HemWeb CMS')
        m = Gtk.Menu()
        self.m = m

        def item(menu, label, cb=None):
            i = Gtk.MenuItem(label=label)
            if cb:
                i.connect('activate', lambda _w: cb())
            menu.append(i)
            return i

        item(m, t('Open HemWeb CMS', 'HemWeb CMS openen'), lambda: self.open(info()['adminUrl']))
        self.site = item(m, t('Open the website', 'De website openen'), lambda: self.open(info()['siteUrl'] or info()['adminUrl'].replace('/admin/', '/')))
        m.append(Gtk.SeparatorMenuItem())
        self.status = item(m, '')
        self.status.set_sensitive(False)
        self.restart = item(m, t('Restart the server', 'De server herstarten'), lambda: self.run(['restart'], t('The server has restarted.', 'De server is herstart.')))
        self.startstop = item(m, '', self.start_stop)
        m.append(Gtk.SeparatorMenuItem())
        self.update = item(m, t('Check for updates…', 'Controleren op updates…'), lambda: self.check_updates(True))
        item(m, t('Settings…', 'Instellingen…'), self.settings)
        mail = item(m, t('Mail server', 'Mailserver'))
        sub = Gtk.Menu()
        mail.set_submenu(sub)
        self.mail_setup = item(sub, '', self.set_up_mail)
        self.mail_dns = item(sub, t('DNS records for mail', 'DNS-records voor de mail'), lambda: self.show_file(os.path.join(STATE, 'dns-records.txt')))
        self.mail_restart = item(sub, t('Restart the mail server', 'De mailserver herstarten'), lambda: self.run(['mail-restart'], t('The mail server has restarted.', 'De mailserver is herstart.')))
        logs = item(m, t('Logs', 'Logboeken'))
        lsub = Gtk.Menu()
        logs.set_submenu(lsub)
        item(lsub, t('Setup log', 'Installatielog'), lambda: self.show_file('/var/log/hemweb-cms/setup.log'))
        item(lsub, t('Server log (journal)', 'Serverlog (journal)'), self.journal)
        m.append(Gtk.SeparatorMenuItem())
        item(m, t('Uninstall HemWeb CMS…', 'HemWeb CMS verwijderen…'), self.uninstall)
        item(m, t('Close this icon', 'Dit pictogram sluiten'), Gtk.main_quit)
        m.show_all()
        self.ind.set_menu(m)
        self.refresh()
        self.GLib.timeout_add_seconds(10, self.refresh)
        self.GLib.timeout_add_seconds(30, lambda: (self.check_updates(False), False)[1])
        self.GLib.timeout_add_seconds(24 * 3600, lambda: (self.check_updates(False), True)[1])

    def refresh(self):
        i = info()
        st = service_state()
        if st == 'unknown':
            st = 'active' if answers(i) else 'inactive'
        names = {'active': t('running', 'draait'), 'inactive': t('stopped', 'gestopt'), 'failed': t('stopped (error)', 'gestopt (fout)'),
                 'activating': t('starting', 'start'), 'deactivating': t('stopping', 'stopt')}
        state = t('busy…', 'bezig…') if self.busy else names.get(st, st)
        self.status.set_label(t('Server: ', 'Server: ') + state + ('  (%s)' % i['version'] if i['version'] else ''))
        self.ind.set_icon_full(ICON if st == 'active' else ICON + '-stopped', 'HemWeb CMS: ' + state)
        self.startstop.set_label(t('Stop the server', 'De server stoppen') if st == 'active' else t('Start the server', 'De server starten'))
        for w in (self.restart, self.startstop):
            w.set_sensitive(not self.busy)
        self.site.set_sensitive(st == 'active')
        mail_on = i.get('mail') and installed('postfix')
        self.mail_setup.set_label(t('Repair the mail server', 'De mailserver herstellen') if mail_on else t('Set up a mail server…', 'Een mailserver instellen…'))
        self.mail_dns.set_sensitive(os.path.exists(os.path.join(STATE, 'dns-records.txt')))
        self.mail_restart.set_sensitive(bool(mail_on))
        if self.pending:
            self.update.set_label(t('Install update %s…', 'Update %s installeren…') % self.pending['tag'])
        return True

    @staticmethod
    def open(target):
        subprocess.Popen(['xdg-open', target])

    def show_file(self, path):
        if not os.path.exists(path):
            message(t('This file isn\'t there yet.', 'Dit bestand is er nog niet.'))
            return
        subprocess.Popen(['xdg-open', path])

    @staticmethod
    def journal():
        for term in (['gnome-terminal', '--'], ['x-terminal-emulator', '-e']):
            try:
                subprocess.Popen(term + ['journalctl', '-u', 'hemweb-cms', '-f', '-n', '200'])
                return
            except OSError:
                continue

    def run(self, args, done, then=None):
        """hemweb-cms-setup through pkexec, in the background; a notification says how it went."""
        if self.busy:
            return
        self.busy = True
        self.refresh()
        notify(t('Working on it…', 'Bezig…'))

        def work():
            r = subprocess.run(['pkexec', SETUP] + args, capture_output=True, text=True)

            def finish():
                self.busy = False
                self.refresh()
                if r.returncode in (126, 127):
                    return False
                if r.returncode == 0:
                    notify(done)
                    if then:
                        then()
                else:
                    lines = [x for x in (r.stdout + r.stderr).strip().splitlines() if x.strip()]
                    message(t('That didn\'t work: ', 'Dat is niet gelukt: ') + (lines[-1] if lines else t('see the setup log.', 'zie het installatielog.')), 'error')
                return False
            self.GLib.idle_add(finish)
        threading.Thread(target=work, daemon=True).start()

    def start_stop(self):
        if service_state() == 'active':
            self.run(['stop'], t('The server has stopped.', 'De server is gestopt.'))
        else:
            self.run(['start'], t('The server runs.', 'De server draait.'))

    def settings(self):
        Gtk = self.Gtk
        i = info()
        d = Gtk.Dialog(title=t('HemWeb CMS settings', 'Instellingen van HemWeb CMS'))
        d.set_icon_name(ICON)
        d.add_button(t('Cancel', 'Annuleren'), Gtk.ResponseType.CANCEL)
        d.add_button(t('Save and restart', 'Opslaan en herstarten'), Gtk.ResponseType.OK)
        grid = Gtk.Grid(column_spacing=12, row_spacing=10, border_width=14)
        d.get_content_area().add(grid)
        domain, email = Gtk.Entry(text=i['hostname']), Gtk.Entry(text=i.get('email') or '')
        port = Gtk.SpinButton.new_with_range(1, 65535, 1)
        port.set_value(int(i.get('port') or 3000))
        https = Gtk.CheckButton(label=t("HTTPS with Let's Encrypt on ports 80 and 443 (you accept the Let's Encrypt Subscriber Agreement)",
                                        "HTTPS met Let's Encrypt op poort 80 en 443 (je gaat akkoord met de Let's Encrypt Subscriber Agreement)"))
        https.set_active(bool(i.get('https')))
        rows = [(t('Domain name (empty: only on this computer)', 'Domeinnaam (leeg: alleen op deze computer)'), domain),
                (t('Your email address', 'Je e-mailadres'), email), (t('Port without HTTPS', 'Poort zonder HTTPS'), port)]
        for n, (label, w) in enumerate(rows):
            lab = Gtk.Label(label=label, xalign=0)
            grid.attach(lab, 0, n, 1, 1)
            w.set_hexpand(True)
            grid.attach(w, 1, n, 1, 1)
        grid.attach(https, 0, len(rows), 2, 1)
        d.show_all()
        while True:
            if d.run() != Gtk.ResponseType.OK:
                d.destroy()
                return
            if https.get_active() and not domain.get_text().strip():
                message(t('HTTPS needs a domain name.', 'HTTPS heeft een domeinnaam nodig.'), 'error')
                continue
            break
        args = ['settings', '--domain', domain.get_text().strip(), '--email', email.get_text().strip(), '--port', str(port.get_value_as_int()),
                '--https', 'yes' if https.get_active() else 'no']
        d.destroy()
        self.run(args, t('The settings are saved and the server has restarted.', 'De instellingen zijn opgeslagen en de server is herstart.'))

    def set_up_mail(self):
        i = info()
        if not i['hostname']:
            message(t('Set the website\'s domain name under Settings first.', 'Stel eerst onder Instellingen de domeinnaam van de website in.'))
            return
        if not (i.get('mail') and installed('postfix')):
            if not message(t('Install a mail server (Postfix, Dovecot, OpenDKIM) for %s?\n\nIt gets DKIM, noreply@ for the CMS and postmaster@ forwarded to you. The DNS records to make are shown afterwards.',
                             'Een mailserver (Postfix, Dovecot, OpenDKIM) installeren voor %s?\n\nHij krijgt DKIM, noreply@ voor de CMS en postmaster@ doorgestuurd naar jou. De DNS-records die je moet maken zie je daarna.') % i['hostname'], 'question'):
                return
        self.run(['mail-now'], t('The mail server is ready. Make the DNS records under Mail server → DNS records.', 'De mailserver is klaar. Maak de DNS-records onder Mailserver → DNS-records.'))

    # ---- updates
    def check_updates(self, asked):
        def work():
            try:
                r, err = latest_release(), None
            except Exception as e:  # noqa: BLE001
                r, err = None, str(e)

            def finish():
                have = version_tuple(info()['version'])
                if r is None:
                    if asked:
                        message(t('Could not check for updates: ', 'Controleren op updates lukte niet: ') + err, 'error')
                elif version_tuple(r['tag']) > have:
                    self.pending = r
                    self.refresh()
                    if asked:
                        self.install_update(r)
                    else:
                        notify(t('Version %s is available: choose "Install update" in the HemWeb CMS menu.', 'Versie %s is er: kies "Update installeren" in het menu van HemWeb CMS.') % r['tag'])
                elif asked:
                    message(t('HemWeb CMS is up to date (%s).', 'HemWeb CMS is bijgewerkt (%s).') % info()['version'])
                return False
            self.GLib.idle_add(finish)
        if asked and self.pending:
            self.install_update(self.pending)
            return
        threading.Thread(target=work, daemon=True).start()

    def install_update(self, r):
        version = r['tag'].lstrip('vV')
        name = 'hemweb-cms_%s_amd64.deb' % version
        if name not in r['assets']:
            self.open(r['page'])
            return
        if not message(t('Install HemWeb CMS %s now?\n\nThe server restarts during the update; the website\'s data and settings stay.',
                         'HemWeb CMS %s nu installeren?\n\nDe server herstart tijdens de update; de gegevens en instellingen van de website blijven.') % r['tag'], 'question'):
            return
        self.busy = True
        self.refresh()
        notify(t('Downloading %s…', '%s wordt gedownload…') % r['tag'])

        def work():
            err = None
            path = os.path.join(tempfile.mkdtemp(prefix='hemweb-cms-'), name)
            try:
                os.chmod(os.path.dirname(path), 0o755)  # apt reads the package as its own user
                ua = {'User-Agent': 'hemweb-cms-tray'}
                with urllib.request.urlopen(urllib.request.Request(r['assets'][name], headers=ua), timeout=300) as resp, open(path, 'wb') as f:
                    while True:
                        b = resp.read(1 << 20)
                        if not b:
                            break
                        f.write(b)
                os.chmod(path, 0o644)
                sums = ''
                if 'SHA256SUMS.txt' in r['assets']:
                    with urllib.request.urlopen(urllib.request.Request(r['assets']['SHA256SUMS.txt'], headers=ua), timeout=60) as resp:
                        sums = resp.read().decode()
                want = next((ln.split()[0].lower() for ln in sums.splitlines() if ln.strip().endswith('  ' + name)), None)
                if not want:
                    raise RuntimeError(t('the release has no checksum for ', 'de release heeft geen controlegetal voor ') + name)
                h = hashlib.sha256()
                with open(path, 'rb') as f:
                    for b in iter(lambda: f.read(1 << 20), b''):
                        h.update(b)
                if h.hexdigest() != want:
                    raise RuntimeError(t('the download is damaged (checksum)', 'de download is beschadigd (controlegetal)'))
                p = subprocess.run(['pkexec', 'env', 'DEBIAN_FRONTEND=noninteractive', 'apt-get', 'install', '-y', '-q', path], capture_output=True, text=True)
                if p.returncode in (126, 127):
                    err = ''
                elif p.returncode != 0:
                    err = (p.stdout + p.stderr).strip().splitlines()[-1:] or ['apt-get']
                    err = err[0]
            except Exception as e:  # noqa: BLE001
                err = str(e)

            def finish():
                self.busy = False
                if err is None:
                    notify(t('HemWeb CMS %s is installed.', 'HemWeb CMS %s is geïnstalleerd.') % r['tag'])
                    os.execv(sys.executable, [sys.executable] + sys.argv)  # the new version of this icon
                elif err:
                    message(t('The update failed: ', 'De update is mislukt: ') + err, 'error')
                self.refresh()
                return False
            self.GLib.idle_add(finish)
        threading.Thread(target=work, daemon=True).start()

    def uninstall(self):
        if uninstall_dialog():
            self.Gtk.main_quit()


def main(argv):
    if len(argv) >= 3 and argv[1] == '--selftest':
        return selftest(argv[2])
    if len(argv) >= 2 and argv[1] == '--uninstall':
        uninstall_dialog()
        return 0
    if not (os.environ.get('DISPLAY') or os.environ.get('WAYLAND_DISPLAY')):
        print(t('No desktop here: use hemweb-cms-setup in the terminal.', 'Geen bureaublad hier: gebruik hemweb-cms-setup in de terminal.'))
        return 1
    # one icon per user
    lock = os.path.join(os.environ.get('XDG_RUNTIME_DIR') or tempfile.gettempdir(), 'hemweb-cms-tray.lock')
    import fcntl
    fd = os.open(lock, os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return 0
    try:
        Tray()
    except (ValueError, ImportError) as e:
        print('HemWeb CMS tray: no AppIndicator (%s); install gir1.2-ayatanaappindicator3-0.1' % e, file=sys.stderr)
        return 1
    Gtk, _ = gtk()
    Gtk.main()
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))

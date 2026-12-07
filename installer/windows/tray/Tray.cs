// HemWeb CMS tray app for Windows (C# 5, .NET Framework 4.x: built with the csc.exe every Windows has).
//
// A notification-area icon that shows whether the CMS runs and offers: open the admin or the website, restart / stop /
// start the server, updates (the newest release on GitHub: download, check its SHA-256, install the MSI), settings
// (domain, email, port, HTTPS), the mail server (set up, repair, DNS records, restart), the logs, and uninstalling.
// Actions that change the server run tools\setup.ps1 elevated (Windows asks for permission). It reads only what any
// user may read: %ProgramData%\HemWeb CMS\info.json and setup-status.json (the site's .env stays locked).
//
//   HemWebCMS-Tray.exe                   the icon (started at sign-in for every user)
//   HemWebCMS-Tray.exe --uninstall       the uninstall window (Start menu: Uninstall HemWeb CMS)
//   HemWebCMS-Tray.exe --selftest FILE   writes what the icon would show as JSON (for tests)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.ServiceProcess;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace HemWeb
{
    static class L
    {
        public static readonly bool Nl = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "nl";
        public static string T(string en, string nl) { return Nl ? nl : en; }
    }

    static class Paths
    {
        public static readonly string Tools = Path.GetDirectoryName(Application.ExecutablePath);
        public static readonly string Install = Path.GetDirectoryName(Tools);
        public static readonly string Data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "HemWeb CMS");
        public static readonly string Logs = Path.Combine(Data, "logs");
        public static string Setup { get { return Path.Combine(Tools, "setup.ps1"); } }
        public static string PowerShell { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), @"WindowsPowerShell\v1.0\powershell.exe"); } }
    }

    // info.json and setup-status.json, written by setup.ps1
    class Info
    {
        public string Version = "", SiteUrl = "", AdminUrl = "http://localhost:3000/admin/", Domain = "", Host = "", Email = "", Lang = "";
        public int Port = 3000;
        public bool Https, Mail;
        public string MailState = "", MailMessage = "", CmsState = "";

        static Dictionary<string, object> Read(string file)
        {
            try { return new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(file)); }
            catch { return new Dictionary<string, object>(); }
        }
        static string S(Dictionary<string, object> d, string k) { object v; return d.TryGetValue(k, out v) && v != null ? Convert.ToString(v, CultureInfo.InvariantCulture) : ""; }

        public static Info Load()
        {
            var i = new Info();
            var d = Read(Path.Combine(Paths.Data, "info.json"));
            i.Version = S(d, "version"); i.SiteUrl = S(d, "siteUrl"); i.Domain = S(d, "domain"); i.Host = S(d, "host"); i.Email = S(d, "email"); i.Lang = S(d, "lang");
            if (S(d, "adminUrl") != "") i.AdminUrl = S(d, "adminUrl");
            int p; if (int.TryParse(S(d, "port"), out p)) i.Port = p;
            i.Https = S(d, "https") == "True"; i.Mail = S(d, "mail") == "True";
            var s = Read(Path.Combine(Paths.Data, "setup-status.json"));
            i.MailState = S(s, "mail"); i.MailMessage = S(s, "mail_message"); i.CmsState = S(s, "cms");
            if (i.Version == "") { try { i.Version = (string)Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\HemWeb\HemWeb CMS", "Version", "") ?? ""; } catch { } }
            return i;
        }
        public string HostName { get { return Host != "" ? Host : Domain; } }
    }

    // the newest release on GitHub
    class Release
    {
        public const string Api = "https://api.github.com/repos/HemWebNL/hemwebcms/releases/latest";
        public string Tag = "", Page = "";
        public Version Version = new Version(0, 0);
        public Dictionary<string, string> Assets = new Dictionary<string, string>();

        public static Release Latest()
        {
            var req = (HttpWebRequest)WebRequest.Create(Api);
            req.UserAgent = "HemWebCMS-Tray"; req.Accept = "application/vnd.github+json"; req.Timeout = 20000;
            using (var res = req.GetResponse())
            using (var rd = new StreamReader(res.GetResponseStream()))
            {
                var d = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(rd.ReadToEnd());
                var r = new Release();
                r.Tag = Convert.ToString(d["tag_name"]); r.Page = Convert.ToString(d["html_url"]);
                Version.TryParse(r.Tag.TrimStart('v', 'V'), out r.Version);
                if (r.Version == null) r.Version = new Version(0, 0);
                foreach (object o in (System.Collections.ArrayList)d["assets"])
                {
                    var a = (Dictionary<string, object>)o;
                    r.Assets[Convert.ToString(a["name"])] = Convert.ToString(a["browser_download_url"]);
                }
                return r;
            }
        }
    }

    class TrayApp : ApplicationContext
    {
        readonly NotifyIcon icon = new NotifyIcon();
        readonly ContextMenuStrip menu = new ContextMenuStrip();
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
        readonly Icon running, stopped;
        readonly Window ui;
        ToolStripMenuItem statusItem, restartItem, startStopItem, siteItem, mailSetup, mailDns, mailRestart, updateItem;
        Release pending;
        bool busy;
        DateTime lastUpdateCheck = DateTime.MinValue;

        public TrayApp()
        {
            ui = new Window(this);
            running = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            stopped = Grey(running);
            BuildMenu();
            icon.ContextMenuStrip = menu;
            icon.Icon = running; icon.Text = "HemWeb CMS"; icon.Visible = true;
            icon.DoubleClick += delegate { Open(Info.Load().AdminUrl); };
            icon.BalloonTipClicked += delegate { if (pending != null) InstallUpdate(pending); };
            timer.Interval = 10000; timer.Tick += delegate { Refresh(); };
            timer.Start();
            Refresh();
            // updates: shortly after the start, then once a day
            var t = new System.Windows.Forms.Timer { Interval = 60000 };
            t.Tick += delegate { if ((DateTime.Now - lastUpdateCheck).TotalHours >= 24) CheckUpdates(false); };
            t.Start();
            ThreadPool.QueueUserWorkItem(delegate { Thread.Sleep(30000); ui.BeginInvoke((MethodInvoker)delegate { CheckUpdates(false); }); });
        }

        static Icon Grey(Icon ico)
        {
            var bmp = ico.ToBitmap();
            for (int y = 0; y < bmp.Height; y++)
                for (int x = 0; x < bmp.Width; x++)
                {
                    var c = bmp.GetPixel(x, y);
                    int g = (int)(c.R * 0.3 + c.G * 0.59 + c.B * 0.11);
                    bmp.SetPixel(x, y, Color.FromArgb(c.A, g, g, g));
                }
            return Icon.FromHandle(bmp.GetHicon());
        }

        ToolStripMenuItem Item(ToolStripItemCollection to, string text, EventHandler click)
        {
            var i = new ToolStripMenuItem(text);
            if (click != null) i.Click += click;
            to.Add(i);
            return i;
        }

        void BuildMenu()
        {
            var open = Item(menu.Items, L.T("Open HemWeb CMS", "HemWeb CMS openen"), delegate { Open(Info.Load().AdminUrl); });
            open.Font = new Font(open.Font, FontStyle.Bold);
            siteItem = Item(menu.Items, L.T("Open the website", "De website openen"), delegate { var i = Info.Load(); Open(i.SiteUrl != "" ? i.SiteUrl : i.AdminUrl.Replace("/admin/", "/")); });
            menu.Items.Add(new ToolStripSeparator());
            statusItem = Item(menu.Items, "", null); statusItem.Enabled = false;
            restartItem = Item(menu.Items, L.T("Restart the server", "De server herstarten"), delegate { RunSetup("restart", null, L.T("The server has restarted.", "De server is herstart.")); });
            startStopItem = Item(menu.Items, "", delegate
            {
                if (ServiceState() == ServiceControllerStatus.Running) RunSetup("stop", null, L.T("The server has stopped.", "De server is gestopt."));
                else RunSetup("start", null, L.T("The server runs.", "De server draait."));
            });
            menu.Items.Add(new ToolStripSeparator());
            updateItem = Item(menu.Items, L.T("Check for updates…", "Controleren op updates…"), delegate { CheckUpdates(true); });
            Item(menu.Items, L.T("Settings…", "Instellingen…"), delegate { ShowSettings(); });
            var mail = Item(menu.Items, L.T("Mail server", "Mailserver"), null);
            mailSetup = Item(mail.DropDownItems, "", delegate { SetUpMail(); });
            mailDns = Item(mail.DropDownItems, L.T("DNS records for mail", "DNS-records voor de mail"), delegate { OpenFile(Path.Combine(Paths.Data, "dns-records.txt")); });
            mailRestart = Item(mail.DropDownItems, L.T("Restart the mail server", "De mailserver herstarten"), delegate { RunSetup("mail-restart", null, L.T("The mail server has restarted.", "De mailserver is herstart.")); });
            var logs = Item(menu.Items, L.T("Logs", "Logboeken"), null);
            Item(logs.DropDownItems, L.T("Setup log", "Installatielog"), delegate { OpenFile(Path.Combine(Paths.Logs, "setup.log")); });
            Item(logs.DropDownItems, L.T("Server log", "Serverlog"), delegate { OpenFile(NewestLog("hemweb-cms*.out.log")); });
            Item(logs.DropDownItems, L.T("Server errors", "Serverfouten"), delegate { OpenFile(NewestLog("hemweb-cms*.err.log")); });
            Item(logs.DropDownItems, L.T("Open the logs folder", "De map met logboeken openen"), delegate { Open(Paths.Logs); });
            menu.Items.Add(new ToolStripSeparator());
            Item(menu.Items, L.T("Uninstall HemWeb CMS…", "HemWeb CMS verwijderen…"), delegate { if (UninstallForm.Ask()) ExitThread(); });
            Item(menu.Items, L.T("Close this icon", "Dit pictogram sluiten"), delegate { ExitThread(); });
            menu.Opening += delegate { Refresh(); };
        }

        static ServiceControllerStatus? ServiceState()
        {
            try { using (var sc = new ServiceController("hemweb-cms")) return sc.Status; }
            catch { return null; }
        }

        void Refresh()
        {
            var st = ServiceState();
            var info = Info.Load();
            string state;
            if (st == null) state = L.T("not installed", "niet geïnstalleerd");
            else if (st == ServiceControllerStatus.Running) state = L.T("running", "draait");
            else if (st == ServiceControllerStatus.Stopped) state = L.T("stopped", "gestopt");
            else state = L.T("busy", "bezig");
            if (busy) state = L.T("busy…", "bezig…");
            statusItem.Text = L.T("Server: ", "Server: ") + state + (info.Version != "" ? "  (" + info.Version + ")" : "");
            var tip = "HemWeb CMS: " + state;
            icon.Text = tip.Length > 63 ? tip.Substring(0, 63) : tip;
            icon.Icon = st == ServiceControllerStatus.Running ? running : stopped;
            startStopItem.Text = st == ServiceControllerStatus.Running ? L.T("Stop the server", "De server stoppen") : L.T("Start the server", "De server starten");
            restartItem.Enabled = startStopItem.Enabled = st != null && !busy;
            siteItem.Enabled = st == ServiceControllerStatus.Running;
            bool hmail = HmailInstalled();
            mailSetup.Text = info.Mail && hmail ? L.T("Repair the mail server", "De mailserver herstellen") : L.T("Set up a mail server…", "Een mailserver instellen…");
            mailDns.Enabled = File.Exists(Path.Combine(Paths.Data, "dns-records.txt"));
            mailRestart.Enabled = hmail;
            if (pending != null) updateItem.Text = L.T("Install update ", "Update installeren ") + pending.Tag + "…";
        }

        static bool HmailInstalled()
        {
            try { using (var sc = new ServiceController("hMailServer")) { var s = sc.Status; return true; } }
            catch { return false; }
        }

        static string NewestLog(string pattern)
        {
            try
            {
                string best = null; DateTime t = DateTime.MinValue;
                foreach (var f in Directory.GetFiles(Paths.Logs, pattern)) { var w = File.GetLastWriteTime(f); if (w > t) { t = w; best = f; } }
                return best;
            }
            catch { return null; }
        }

        static void Open(string target)
        {
            try { Process.Start(target); } catch (Exception e) { MessageBox.Show(e.Message, "HemWeb CMS"); }
        }
        static void OpenFile(string file)
        {
            if (file == null || !File.Exists(file)) { MessageBox.Show(L.T("This file isn't there yet.", "Dit bestand is er nog niet."), "HemWeb CMS"); return; }
            Process.Start("notepad.exe", "\"" + file + "\"");
        }

        static string Quote(string s) { return "\"" + (s ?? "").Replace("\"", "") + "\""; }

        // setup.ps1 as administrator (Windows asks), in the background; a balloon says how it went
        public void RunSetup(string phase, string extra, string doneText)
        {
            if (busy) return;
            var args = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File " + Quote(Paths.Setup) + " -Phase " + phase + " -InstallDir " + Quote(Paths.Install) + (extra ?? "");
            var psi = new ProcessStartInfo(Paths.PowerShell, args) { Verb = "runas", UseShellExecute = true, WindowStyle = ProcessWindowStyle.Hidden };
            Process p;
            try { p = Process.Start(psi); }
            catch (System.ComponentModel.Win32Exception) { return; } // permission refused
            busy = true; Refresh();
            icon.ShowBalloonTip(5000, "HemWeb CMS", L.T("Working on it…", "Bezig…"), ToolTipIcon.Info);
            ThreadPool.QueueUserWorkItem(delegate
            {
                p.WaitForExit();
                int code = p.ExitCode;
                string err = "";
                try { var f = Path.Combine(Path.GetTempPath(), "hemweb-cms-last-error.txt"); if (code != 0 && File.Exists(f)) { err = File.ReadAllText(f); File.Delete(f); } } catch { }
                ui.BeginInvoke((MethodInvoker)delegate
                {
                    busy = false; Refresh();
                    if (code == 0) icon.ShowBalloonTip(5000, "HemWeb CMS", doneText, ToolTipIcon.Info);
                    else icon.ShowBalloonTip(10000, "HemWeb CMS", L.T("That didn't work: ", "Dat is niet gelukt: ") + (err != "" ? err : L.T("see the setup log.", "zie het installatielog.")), ToolTipIcon.Error);
                });
            });
        }

        void ShowSettings()
        {
            var i = Info.Load();
            using (var f = new SettingsForm(i))
            {
                if (f.ShowDialog() != DialogResult.OK) return;
                var extra = " -Domain " + Quote(f.Domain) + " -AdminEmail " + Quote(f.Email) + " -Port " + f.Port + " -Https " + (f.Https ? "1" : "0") + " -Lang " + Quote(i.Lang);
                RunSetup("settings", extra, L.T("The settings are saved and the server has restarted.", "De instellingen zijn opgeslagen en de server is herstart."));
            }
        }

        void SetUpMail()
        {
            var i = Info.Load();
            if (i.HostName == "")
            {
                MessageBox.Show(L.T("Set the website's domain name under Settings first.", "Stel eerst onder Instellingen de domeinnaam van de website in."), "HemWeb CMS");
                return;
            }
            if (!(i.Mail && HmailInstalled()))
            {
                var q = L.T("Install a mail server (hMailServer) for " + i.HostName + "?\n\nIt gets DKIM, noreply@ for the CMS and postmaster@ forwarded to you. The DNS records to make are shown afterwards.",
                            "Een mailserver (hMailServer) installeren voor " + i.HostName + "?\n\nHij krijgt DKIM, noreply@ voor de CMS en postmaster@ doorgestuurd naar jou. De DNS-records die je moet maken zie je daarna.");
                if (MessageBox.Show(q, "HemWeb CMS", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
            }
            RunSetup("mail-now", null, L.T("The mail server is ready. Make the DNS records under Mail server → DNS records.", "De mailserver is klaar. Maak de DNS-records onder Mailserver → DNS-records."));
        }

        // ---- updates
        void CheckUpdates(bool asked)
        {
            lastUpdateCheck = DateTime.Now;
            ThreadPool.QueueUserWorkItem(delegate
            {
                Release r = null; string error = null;
                try { r = Release.Latest(); } catch (Exception e) { error = e.Message; }
                ui.BeginInvoke((MethodInvoker)delegate
                {
                    Version have;
                    if (!Version.TryParse(Info.Load().Version, out have)) have = new Version(0, 0);
                    if (r == null)
                    {
                        if (asked) MessageBox.Show(L.T("Could not check for updates: ", "Controleren op updates lukte niet: ") + error, "HemWeb CMS");
                        return;
                    }
                    if (r.Version > have)
                    {
                        pending = r; Refresh();
                        if (asked) InstallUpdate(r);
                        else icon.ShowBalloonTip(15000, "HemWeb CMS", L.T("Version " + r.Tag + " is available. Click here to install it.", "Versie " + r.Tag + " is er. Klik hier om hem te installeren."), ToolTipIcon.Info);
                    }
                    else if (asked) MessageBox.Show(L.T("HemWeb CMS is up to date (" + have + ").", "HemWeb CMS is bijgewerkt (" + have + ")."), "HemWeb CMS");
                });
            });
        }

        void InstallUpdate(Release r)
        {
            var name = "HemWebCMS-" + r.Tag.TrimStart('v', 'V') + "-" + (L.Nl ? "nl" : "en") + ".msi";
            if (!r.Assets.ContainsKey(name)) { Open(r.Page); return; }
            var q = L.T("Install HemWeb CMS " + r.Tag + " now?\n\nThe server restarts during the update; the website's data and settings stay.",
                        "HemWeb CMS " + r.Tag + " nu installeren?\n\nDe server herstart tijdens de update; de gegevens en instellingen van de website blijven.");
            if (MessageBox.Show(q, "HemWeb CMS", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
            busy = true; Refresh();
            icon.ShowBalloonTip(5000, "HemWeb CMS", L.T("Downloading " + r.Tag + "…", r.Tag + " wordt gedownload…"), ToolTipIcon.Info);
            ThreadPool.QueueUserWorkItem(delegate
            {
                string file = Path.Combine(Path.GetTempPath(), name), error = null;
                try
                {
                    using (var wc = new WebClient())
                    {
                        wc.Headers[HttpRequestHeader.UserAgent] = "HemWebCMS-Tray";
                        wc.DownloadFile(r.Assets[name], file);
                        string sums = r.Assets.ContainsKey("SHA256SUMS.txt") ? wc.DownloadString(r.Assets["SHA256SUMS.txt"]) : "";
                        string want = null;
                        foreach (var line in sums.Split('\n')) { var t = line.Trim(); if (t.EndsWith("  " + name)) want = t.Substring(0, 64).ToLowerInvariant(); }
                        if (want == null) throw new Exception(L.T("the release has no checksum for " + name, "de release heeft geen controlegetal voor " + name));
                        string have;
                        using (var sha = SHA256.Create()) using (var fs = File.OpenRead(file)) have = BitConverter.ToString(sha.ComputeHash(fs)).Replace("-", "").ToLowerInvariant();
                        if (have != want) throw new Exception(L.T("the download is damaged (checksum)", "de download is beschadigd (controlegetal)"));
                    }
                }
                catch (Exception e) { error = e.Message; }
                ui.BeginInvoke((MethodInvoker)delegate
                {
                    busy = false; Refresh();
                    if (error != null) { MessageBox.Show(L.T("The update failed: ", "De update is mislukt: ") + error, "HemWeb CMS"); return; }
                    // Windows Installer asks for permission itself; afterwards this icon starts again (not as administrator)
                    var cmd = "$p = Start-Process msiexec.exe -ArgumentList '/i', '" + file.Replace("'", "''") + "', '/qb', '/norestart' -Wait -PassThru; " +
                              "Start-Process '" + Application.ExecutablePath.Replace("'", "''") + "'";
                    Process.Start(new ProcessStartInfo(Paths.PowerShell, "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command \"" + cmd + "\"") { UseShellExecute = false, CreateNoWindow = true });
                    ExitThread();
                });
            });
        }

        public void Quit() { ExitThread(); }

        protected override void ExitThreadCore()
        {
            icon.Visible = false; icon.Dispose();
            base.ExitThreadCore();
        }
    }

    // a window that is never shown: it carries the background work back to the menu's thread, and closes the app when
    // Windows Installer asks it to (WM_CLOSE) or Windows signs out
    class Window : Form
    {
        readonly TrayApp app;
        public Window(TrayApp a) { app = a; ShowInTaskbar = false; FormBorderStyle = FormBorderStyle.None; Opacity = 0; CreateHandle(); }
        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x0010 || m.Msg == 0x0016) { app.Quit(); return; } // WM_CLOSE, WM_ENDSESSION
            base.WndProc(ref m);
        }
        protected override void SetVisibleCore(bool value) { base.SetVisibleCore(false); }
    }

    class SettingsForm : Form
    {
        readonly TextBox domain = new TextBox(), email = new TextBox();
        readonly NumericUpDown port = new NumericUpDown { Minimum = 1, Maximum = 65535 };
        readonly CheckBox https = new CheckBox();
        public string Domain { get { return domain.Text.Trim(); } }
        public string Email { get { return email.Text.Trim(); } }
        public int Port { get { return (int)port.Value; } }
        public bool Https { get { return https.Checked; } }

        public SettingsForm(Info i)
        {
            Text = L.T("HemWeb CMS settings", "Instellingen van HemWeb CMS");
            FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = MinimizeBox = false; StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.Font; Font = SystemFonts.MessageBoxFont; ClientSize = new Size(470, 300);
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            var y = 16;
            Func<string, int, Label> label = (t, top) => { var l = new Label { Text = t, Left = 16, Top = top, AutoSize = true }; Controls.Add(l); return l; };
            label(L.T("Domain name of the website (empty: only on this computer)", "Domeinnaam van de website (leeg: alleen op deze computer)"), y);
            domain.SetBounds(16, y + 20, 436, 24); domain.Text = i.HostName; Controls.Add(domain); y += 58;
            label(L.T("Your email address", "Je e-mailadres"), y);
            email.SetBounds(16, y + 20, 436, 24); email.Text = i.Email; Controls.Add(email); y += 58;
            label(L.T("Port without HTTPS", "Poort zonder HTTPS"), y);
            port.SetBounds(16, y + 20, 100, 24); port.Value = Math.Max(1, Math.Min(65535, i.Port)); Controls.Add(port); y += 58;
            https.Text = L.T("HTTPS with Let's Encrypt on ports 80 and 443 (you accept the Let's Encrypt Subscriber Agreement)",
                             "HTTPS met Let's Encrypt op poort 80 en 443 (je gaat akkoord met de Let's Encrypt Subscriber Agreement)");
            https.SetBounds(16, y, 436, 40); https.Checked = i.Https; Controls.Add(https); y += 52;
            var ok = new Button { Text = L.T("Save and restart", "Opslaan en herstarten"), DialogResult = DialogResult.OK, AutoSize = true };
            var cancel = new Button { Text = L.T("Cancel", "Annuleren"), DialogResult = DialogResult.Cancel, AutoSize = true };
            ok.SetBounds(220, y, 140, 30); cancel.SetBounds(368, y, 84, 30);
            Controls.Add(ok); Controls.Add(cancel); AcceptButton = ok; CancelButton = cancel;
            ClientSize = new Size(470, y + 46);
            ok.Click += delegate
            {
                if (https.Checked && Domain == "")
                {
                    MessageBox.Show(L.T("HTTPS needs a domain name.", "HTTPS heeft een domeinnaam nodig."), Text); DialogResult = DialogResult.None;
                }
            };
        }
    }

    class UninstallForm : Form
    {
        readonly CheckBox data = new CheckBox(), mail = new CheckBox();

        UninstallForm()
        {
            Text = L.T("Uninstall HemWeb CMS", "HemWeb CMS verwijderen");
            FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = MinimizeBox = false; StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.Font; Font = SystemFonts.MessageBoxFont;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            var text = new Label
            {
                Left = 16, Top = 16, Width = 440, Height = 52,
                Text = L.T("This removes HemWeb CMS: the server, its service and this icon. The website's data is kept unless you choose otherwise below.",
                           "Dit verwijdert HemWeb CMS: de server, de service en dit pictogram. De gegevens van de website blijven, tenzij je hieronder iets anders kiest.")
            };
            Controls.Add(text);
            data.Text = L.T("Also delete the website's data (database, uploads, settings). This can't be undone.",
                            "Ook de gegevens van de website verwijderen (database, uploads, instellingen). Dit kan niet ongedaan worden.");
            data.SetBounds(16, 76, 440, 40); Controls.Add(data);
            mail.Text = L.T("Also remove the mail server (hMailServer)", "Ook de mailserver (hMailServer) verwijderen");
            mail.SetBounds(16, 120, 440, 24);
            bool hmail = false;
            try { using (var sc = new ServiceController("hMailServer")) { var s = sc.Status; hmail = true; } } catch { }
            mail.Enabled = hmail; Controls.Add(mail);
            var ok = new Button { Text = L.T("Uninstall", "Verwijderen"), DialogResult = DialogResult.OK };
            var cancel = new Button { Text = L.T("Cancel", "Annuleren"), DialogResult = DialogResult.Cancel };
            ok.SetBounds(256, 160, 110, 30); cancel.SetBounds(372, 160, 84, 30);
            Controls.Add(ok); Controls.Add(cancel); AcceptButton = cancel; CancelButton = cancel;
            ClientSize = new Size(472, 206);
            ok.Click += delegate
            {
                if (data.Checked && MessageBox.Show(L.T("Really delete the website's data? Make a backup first if you want to keep anything.",
                    "De gegevens van de website echt verwijderen? Maak eerst een back-up als je iets wilt bewaren."), Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes)
                    DialogResult = DialogResult.None;
            };
        }

        // asks, then starts the removal (as administrator, from a copy of setup.ps1); true when it started
        public static bool Ask()
        {
            using (var f = new UninstallForm())
            {
                if (f.ShowDialog() != DialogResult.OK) return false;
                var copy = Path.Combine(Path.GetTempPath(), "hemweb-cms-uninstall.ps1");
                File.Copy(Paths.Setup, copy, true);
                var args = "-NoProfile -ExecutionPolicy Bypass -File \"" + copy + "\" -Phase uninstall-all -InstallDir \"" + Paths.Install + "\"" +
                           (f.data.Checked ? " -RemoveData" : "") + (f.mail.Checked ? " -RemoveMail" : "");
                try { Process.Start(new ProcessStartInfo(Paths.PowerShell, args) { Verb = "runas", UseShellExecute = true, WindowStyle = ProcessWindowStyle.Minimized }); }
                catch (System.ComponentModel.Win32Exception) { return false; }
                return true;
            }
        }
    }

    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; // TLS 1.2
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            if (args.Length >= 2 && args[0] == "--selftest") return SelfTest(args[1]);
            if (args.Length >= 1 && args[0] == "--uninstall") { UninstallForm.Ask(); return 0; }
            bool first;
            using (var m = new Mutex(true, @"Local\HemWebCMSTray", out first))
            {
                if (!first) return 0;
                Application.Run(new TrayApp());
            }
            return 0;
        }

        static int SelfTest(string file)
        {
            var i = Info.Load();
            var d = new Dictionary<string, object>();
            d["version"] = i.Version; d["adminUrl"] = i.AdminUrl; d["siteUrl"] = i.SiteUrl; d["host"] = i.HostName; d["https"] = i.Https; d["mail"] = i.Mail;
            d["mailState"] = i.MailState; d["cmsState"] = i.CmsState;
            try { using (var sc = new ServiceController("hemweb-cms")) d["service"] = sc.Status.ToString(); } catch (Exception e) { d["service"] = "error: " + e.Message; }
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(i.AdminUrl.Replace("localhost", "127.0.0.1")); req.Timeout = 20000; req.AllowAutoRedirect = false;
                using (var res = (HttpWebResponse)req.GetResponse()) d["adminHttp"] = (int)res.StatusCode;
            }
            catch (WebException e) { d["adminHttp"] = e.Response != null ? (object)(int)((HttpWebResponse)e.Response).StatusCode : e.Message; }
            try { var r = Release.Latest(); d["latest"] = r.Tag; d["assets"] = string.Join(",", new List<string>(r.Assets.Keys).ToArray()); }
            catch (Exception e) { d["latest"] = "error: " + e.Message; }
            File.WriteAllText(file, new JavaScriptSerializer().Serialize(d), new UTF8Encoding(false));
            return 0;
        }
    }
}

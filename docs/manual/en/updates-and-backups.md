# Updates and backups

Everything here is under **System** (permission `system.update`).

## CMS updates

**CMS updates** keeps the XMS itself up to date.

- New versions are checked every day; a new version is a notification. **Check for updates** checks straight away.
- **Update now** runs in the background with a live log: it fetches the new version, builds it, checks that it loads, and then does a **trial start** of the new version on a copy of your database. Only when the trial works is it put in place and the site restarted.
- If the new version doesn’t start three times in a row, the previous version is put back by itself. **Restore previous version** does the same by hand.
- You can let new versions install by themselves at night.
- Your data, `.env`, your own themes and your own modules are always kept.

An XMS installed with the Windows MSI, the Ubuntu package or Docker is updated by its installer instead: the tray icon, the newest MSI or `.deb`, or `install.sh --update`. The screen tells you which.

## Website updates

A site can have code of its own (its own modules, theme and pages), kept in its own Git repository. **Website updates** updates that code apart from the XMS, each with its own check, log and way back:

- Link the site to its repository with a **deploy key**: read access to that one repository, and no passwords on your server.
- Only fast-forward updates: changes made on the server itself are never overwritten.
- When the site doesn’t start after an update, the previous version comes back.

## Database migrations

When a new version changes the database, the change runs once at the next start, after a copy of the database is made. **System** shows the migrations that ran and any that are waiting; **Run migrations** runs waiting ones by hand. A database written by a newer version is never opened by an older one.

## Backups

- **Database backups**: a copy of the database is made before every update and migration. **Create backup** makes one now; download or delete them from the list.
- **Full backup**: the database, uploads and your site’s own files in one zip. **Make a full backup** runs in the background; download it when it is ready.

Keep a backup somewhere else too (another computer or cloud storage), together with the secrets in `data/secrets.json` or `.env`. A Docker install keeps everything in `/opt/hemweb-xms`: back up that folder.

## Tests

**Tests and security** runs the built-in tests: the parts of the XMS, your site as visitors use it, and a crawler that finds broken links and missing files. **Run the full test suite** runs them now; switch on **Nightly** to run them every night (you get a notification when something fails). The full **report** (tests, security and vulnerable packages) downloads as HTML or PDF.

## Restarting

**Restart server** restarts the XMS. The service (Windows, systemd or Docker) starts it again; visitors notice at most a few seconds.

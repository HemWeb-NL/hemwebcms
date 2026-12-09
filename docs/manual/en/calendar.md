# Calendar

**Calendar** is a calendar for the whole team: your own appointments, team calendars, the opening hours, and the calendars of other parts of your site, in one place. It syncs with the calendar on your phone and computer.

## Views

Switch between **Month**, **Week**, **Day** and **Agenda** (a list). The mini calendar on the left jumps to a date; **Today** comes back. Search finds events by title, place or description.

| Key | Does |
|---|---|
| <kbd>T</kbd> | today |
| <kbd>J</kbd> / <kbd>K</kbd> | next / previous |
| <kbd>M</kbd> <kbd>W</kbd> <kbd>D</kbd> <kbd>A</kbd> | month, week, day, agenda |
| <kbd>N</kbd> | new event |

## Planning by dragging

- **Drag** in the week or day view to make an event for that time.
- Drag an event to **move** it; drag its bottom edge to make it **longer or shorter**. In the month view, drag it to another day.
- Click an event to see it; **Edit event** to change everything.

## An event

An event has a title, a time (or *all day*), a place, a description, a link, a colour and a calendar. You can also set:

- **Repeat**: every day, week, weekday, month or year, or your own rule (every 2 weeks on Monday and Wednesday, the last Friday of the month …) with an end date or a number of times. A repeating event keeps its local time when the clocks change. When you change one occurrence, you choose: **this event** only, **this and the following events**, or **all events**.
- **Guests**: colleagues (they get a notification, and an email if they want) or anyone by email (an invitation with the event attached, so their mail program offers to add it). Colleagues answer **yes**, **maybe** or **no**, and you hear it. Moving the event tells the guests.
- **Reminders**: a notification, an email or both, from minutes to a week before. For an all-day event, on the day or days before at 09:00. Each person sets their own.
- **Busy or free**, and **private**: a private event shows as “Busy” to people who may only read the calendar.

## Calendars

On the left are your calendars. Tick them on or off, choose your own colour, or hide one you don’t need.

- **Your own calendar**: everyone has one.
- **Team calendars** (made by calendar managers): everyone sees them; sharing says who may change them.
- **Calendars of your site**: other parts of your site keep their own calendar here, such as a school’s lessons or a project’s planning. Moving such an event in the calendar is passed on to them, and they may refuse a change that isn’t possible, saying why.
- **Subscriptions**: another calendar by its address (`.ics` or `webcal://`), such as public holidays or a colleague’s calendar elsewhere; refreshed every hour.

**Share** a calendar with colleagues or roles, to see or to change its events. **Import (.ics)** reads an `.ics` file; **Export (.ics)** downloads a calendar as one.

## Opening hours

The opening hours (from **Settings**, or the shop’s own hours) are shown behind the week and day views: closed time is shaded, the hours are above each day, and holidays and other exceptions show with their note. Switch them on or off with **Opening hours** on the left.

## Sync with your phone and computer

**Sync with apps** gives you two ways:

1. **CalDAV** (two-way): for Apple Calendar on iPhone and Mac, DAVx⁵ on Android, Thunderbird and Evolution. Make an **app password** there; then add a CalDAV account in your app with your site’s address, your email address as the user name and the app password. Changes go both ways.
2. **A subscription address** (read-only): for Google Calendar and Outlook. Choose which calendars go in it, and whether the opening hours do too. Add the address in Google Calendar (*Other calendars → From URL*) or Outlook (*Add calendar → Subscribe from web*).

App passwords and subscription addresses are shown once; remove one and it stops working at once. After ten failed sign-ins an address is locked for 15 minutes.

> **Tip:** On an iPhone: *Settings → Calendar → Accounts → Add Account → Other → Add CalDAV Account*. Server: your site’s address, for example `www.example.com`.

## Settings (calendar managers)

**Calendar settings** hold the time zone, the first day of the week, the hours of the working day shown in the week view, the default reminder and whether invitations go out by email. Managers (permission `calendar.manage`) also add team calendars and subscriptions for everyone.

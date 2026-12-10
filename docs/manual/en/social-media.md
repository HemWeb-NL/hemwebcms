# Social media

Everything for social media sits in two places:

- **Settings → Social media**: the addresses of your pages on Facebook, Instagram, LinkedIn, TikTok, Reddit, Snapchat, X and YouTube, the icons in the footer and the picture for shared links (see [Settings](settings.md#social-media)).
- **Social media** (under Content, permission `social.manage`): the connections with the platforms and what they make possible. Videos from YouTube and reviews from Google and Facebook on your site, posts from your pages on your site, and posting to them from the XMS.

The **Share buttons** and **Social media links** blocks need no connection at all (see [Blocks](blocks.md#sharing-and-social-media)). Every page also gets the tags that give a shared link its preview (see [Search and SEO](search-and-seo.md)).

## Connections

**Social media → Connections** lists every platform with its state: not set up, not signed in, choose a page, connected, or the last error. A platform is connected with the keys of an app of your own on that platform; the page of each platform tells you step by step where to get them, and [Connecting platforms](social-connections.md) has the same steps.

1. Open the platform and paste its keys. Click **Save**. Keys and secrets are stored encrypted and are never shown again; to change one, type a new one.
2. For platforms you sign in to (Google Business Profile, Facebook, Instagram, LinkedIn, X and others), the page shows the address to give the platform as its **redirect URI**. Then click **Connect with …**: a new tab opens where you sign in and allow access.
3. If the sign-in gives you several pages, channels or places, choose the one to use and click **Use this one**.
4. **Test the connection** checks that everything works. **Disconnect** removes the sign-in but keeps the keys.

When a platform stops working (a password changed, access withdrawn), its card shows the error, and the other platforms keep working.

The **Overview** tab shows which platforms are connected and opens each part.

## Reviews

**Social media → Reviews** lists every review your site knows about.

- **Where they come from.** Every connected platform that has reviews (Google, Facebook and others) is asked for new reviews every 6 hours. Click **Refresh now** to fetch them at once.
- **Nothing gets lost.** A review stays here even when the platform stops showing it. Google only gives its 5 newest reviews at a time, so your list grows with every refresh.
- **Per platform** you see the average, the number of reviews kept here, when they were last fetched and any error. When Google sends its own total (for example 37 reviews), that number is shown too.
- **Hide** a review to keep it off your website. It stays hidden, also after the next refresh. Click **Show** to bring it back.
- **Pin** a review to show it first in the block.
- **Filter** the list by source, by stars, or by shown, hidden and pinned.

### Adding a review yourself

Got a nice review by letter, by email or on a site that isn't connected? Click **Add a review** and fill in the name, the stars, the text and the date. You can change or delete these reviews later. Reviews from a platform can only be hidden, not changed. Only add what a customer really wrote.

## The Reviews block

Add the **Reviews** block to a page to show the reviews. Its settings:

| Setting | What it does |
|---|---|
| **Heading** and **Intro** | The text above the reviews. |
| **Reviews from** | The platforms to show, and **Added by hand**. Tick nothing to show all of them. |
| **Minimum stars** | Only reviews with this many stars or more. Reviews without stars (such as Facebook recommendations) only show with **Any**. |
| **Only reviews with a text** | Leaves out reviews that are just stars. |
| **Pinned reviews first** and **Order** | Pinned reviews at the front, then the newest or the ones with the most stars. |
| **How many** | The number of reviews in the block. |
| **Show** | The average and the number of reviews (“4.8 out of 5 · 37 reviews on Google”), the photo of the reviewer, the date, the platform icon and your replies. |
| **Button to write a review** | A button that takes visitors to the page where they write a review. |
| **Button text** and **Button address** | Leave them empty for a button per platform (“Write a review on Google”). Google needs the place ID of your business in its connection; Facebook uses your chosen Page. Fill in your own text and address to use one button of your own. |
| **Layout** | A grid, a carousel with arrows or a list, with its own layout on phones. |

Long reviews are cut off after a few lines with **Read more**. Photos of reviewers are kept on your own site, so visitors never load anything from Google or Facebook.

**Why no stars in Google's search results?** Google doesn't show review stars for reviews a business shows about itself on its own website. It calls those “self-serving”, and marking them up for search engines anyway can count against your site. So the block shows the reviews to your visitors, but doesn't add review markup for search engines. Your stars in Google come from your Google Business Profile itself.

## Videos

### The Videos tab

**Social media → Videos** holds the videos your site can show.

| Part | What it does |
|---|---|
| **Channel** | Shows the connected channel and when the videos were last refreshed. **Refresh now** fetches them at once; otherwise this happens every hour. **Channel and API key** takes you to the connection. |
| **What to import** | **The videos of the channel**: your uploads. **Playlists of the channel**: tick the playlists to import (only with an API key). **Other playlists**: the address or ID of a playlist, one per line, also of another channel. **Videos per list**: how many videos to keep per list; without an API key YouTube gives at most 15. |
| **Add a video** | Paste the address of any YouTube video, also of another channel. It stays until you delete it. |
| **Videos on the site** | Every video with its thumbnail, date and length. **Hide** keeps a video off the site; **Show** brings it back. **Pin** puts a video first; the last one you pin comes first. Videos you added by hand can be deleted. Filter with **All**, **Pinned** and **Hidden**. |

Thumbnails are stored on your own site, so visitors never load pictures from YouTube.

### The YouTube videos block

The **YouTube videos** block shows the videos from the Videos tab on a page.

| Setting | What it does |
|---|---|
| **Heading** and **Intro** | Text above the videos. Leave empty for none. |
| **Videos** | **All imported videos**, **A playlist** or **Pinned videos only**. Pinned videos always come first; hidden videos are never shown. |
| **Playlist (address or ID)** | With **A playlist**: the playlist to show. It must be one you import on the Videos tab. |
| **How many** | The number of videos, at most 50. |
| **Show the titles** and **Show the dates** | Text under each video. |
| **Clicking a video** | **Plays it on the page**: the video plays in place. **Opens it on YouTube**: the video opens on youtube.com in a new tab. |
| Layout | A grid (1 to 6 next to each other), a carousel with arrows or a list, with its own layout on phones: below each other, two side by side, a swipe carousel or sideways scrolling. |

Visitors see a thumbnail with a play button. YouTube is only contacted after the visitor clicks play, and then through YouTube’s privacy-enhanced address (youtube-nocookie.com). Under the videos a short line says so.

Without a connection or videos, the block shows nothing to visitors. While you edit the page, it shows a hint instead.
## Posts

**Social media → Posts** (under Content, permission `social.manage`) puts a post on the platforms you connected: Facebook, Instagram, LinkedIn, X, Reddit, Pinterest, TikTok, Telegram, Bluesky, Mastodon and Threads. You write it once and choose where it goes, now or at a set time.

A platform appears here once it is connected under **Social media → Connections** (see [Connecting platforms](social-connections.md#platforms-for-posting)).

### Writing a post

1. Choose **New post**.
2. Write the **text**.
3. Optionally add a **link**: an https address, or a page of your own site (`/contact`). Where a platform can, it shows the link as a preview with a picture; elsewhere it is added to the text.
4. Optionally fill in a **title**. Reddit, Pinterest and TikTok use it, and it is the title of a link preview. Without one, Reddit takes the first line of the text.
5. Tick **images** from the media library, or fill in the address of an image. Upload new images under **Media** first.
6. Tick the platforms under **Post on**.
7. Choose **When**: **Now**, **At** a date and time (your site’s time zone), or **Keep as a draft**.
8. Choose **Save**.

### Starting from a practice question, a product, …

Some modules of your site offer things to post, with pictures they make themselves: a practice question, a product, a blog post. They appear at the top of **New post** under **Start from**.

1. Choose **New post**, then under **Start from** the kind of thing to post. **Write it yourself** is the usual empty post.
2. Set the choices (for example the language or the category), search if you like, and page through the list.
3. Choose **Use this** next to the one you want.
4. The text is filled in from the module's template, with the question, the category and the link in it. Change it as you like.
5. The pictures are made for you: upright (4:5) for Facebook, Instagram and most platforms, tall (9:16) for TikTok and stories. Each platform gets the ones that fit. Untick a picture to leave it out, or choose **Make the images again**. You can still add images from the media library.
6. Tick the platforms and choose **When**, as for any post.

The post remembers what it was made from: the list of posts shows it (for example “Practice questions: What does this sign mean?”). Pictures made for posts are removed after 30 days, unless a post that still waits or failed needs them.

Another page of the module may have a button that opens the composer with its item already chosen.

### Characters and images

Every platform has its own limits. The table under the text shows, per platform, how many characters the post has and how many are allowed, counted the way that platform posts it: with the link where it adds it to the text. X and Mastodon count every link as 23 characters.

| Platform | Characters | Images |
|---|---|---|
| X | 280 | up to 4 |
| Bluesky | 300 | up to 4 (1 MB each) |
| Threads | 500 | up to 20 |
| Mastodon | 500 (unless your server allows more) | up to 4 |
| Pinterest | 800 | 1, needed |
| LinkedIn | 3,000 | up to 20 |
| TikTok | 4,000 | up to 35, needed |
| Telegram | 4,096 | up to 10 |
| Reddit | a title of 300 | none |

Choose **Check** to count again without saving. A post that is too long for a platform, or has no image for a platform that needs one (Pinterest, TikTok, Instagram), is not saved: the screen says what to change. Drafts are always saved.

Some platforms fetch the images from your site, so your site needs its **public address** on https (under **Settings**). The composer warns you when it does not have one.

### Publishing now or later

- **Now** posts straight away. The post then shows, per platform, whether it worked and a link to the post there.
- **At** schedules it. It is posted within a minute of that time.
- A scheduled post or a draft can still be changed (**Edit**), posted at once (**Publish now**) or deleted.
- **Duplicate** makes a draft copy of any post, for example to post it again later.

The list has three parts: **Upcoming** (drafts and scheduled posts), **Failed** and **Published**.

### When posting fails

When a platform is busy or down, the XMS tries again after 2 and after 10 minutes, three times at most. The post shows **Waiting** with the error and the time of the next try.

When a platform refuses the post (a wrong key, an expired sign-in, a text that is too long), it is not tried again. The post is listed under **Failed** with the platform’s own message. Fix the cause, often under **Connections**, and choose **Try again**: only the platforms that failed are tried again.

A post is never sent to a platform twice. If the server stopped while a post was being sent, that platform is marked failed with a note to check: look on the platform first, then choose **Try again** only if the post is not there.

Deleting a published post only removes it from this list. To remove it from a platform, delete it there.

### Sharing new blog posts automatically

Under **Share blog posts automatically** you tick the platforms and write the text. `{title}` is the title of the blog post, `{url}` its address and `{excerpt}` its summary. The default is `{title} {url}`.

From then on, every blog post you publish for the first time is posted on those platforms, with its cover photo. A blog post with a publish date in the future is shared on that date. Editing a published blog post does not share it again, and blog posts from before you switched this on are not shared. When the text is too long for a platform, the summary and then the title are shortened.

## Automatic posting

**Social media → Automatic** holds schedules that post on their own. Every post a schedule makes is a normal post under **Posts**, with its result per platform, and is tried again when a platform is busy.

### Making a schedule

1. Choose **New schedule** and give it a name.
2. Under **What to post**, choose a module (such as practice questions): each time, it picks an item for you, usually the one posted longest ago. Or choose **The same text every time**, for example for “Opening hours this week”; then fill in the text, a link and images.
3. With a module, set its choices (language, category, …). Leave **Text** empty to use the module's own text, or write your own with its words in braces, such as `{vraag}` or `{link}`.
4. Tick the platforms under **Post on**.
5. Under **When**, choose every so many hours, days, weeks or months, the time, and for weeks the day of the week, for months the day of the month. Times are in your site's time zone; summer and winter time are taken care of. The 31st means the last day in a shorter month.
6. Choose **Save**.

The list says each schedule in plain words, such as “Every Monday at 10:00 an item of “Practice questions” goes to Facebook and Instagram”, with the next time.

### The next post, now, skip, off

- **Preview and details** shows what the next post will be: the text and the pictures, without posting anything. **Choose another item** picks again.
- **Post one now** posts one at once; the next planned one stays as it was.
- **Skip the next one** leaves out the next planned post.
- **Turn off** stops the schedule until you **Turn on** again. **Delete** removes it; the posts it made stay.

When the server was off at a planned time, the schedule posts once when it is back, and then follows its times again. When nothing can be posted (no item matches the choices, or no platform is connected), the schedule says so under **Last time**.

## Feeds

**Social media → Feeds** shows the latest posts of every connected platform that has them (Instagram, Facebook and others).

- New posts are fetched every 30 minutes. Click **Refresh now** to fetch them at once.
- Per platform you see how many posts are kept, when they were last fetched and any error.
- **Hide** a post to keep it off your website. It stays hidden after the next refresh.
- The newest 200 posts per platform are kept.

## The Social media posts block

Add the **Social media posts** block to show your latest posts on a page. Each post links to the post on the platform and opens in a new tab.

| Setting | What it does |
|---|---|
| **Heading** and **Intro** | The text above the posts. |
| **Posts from** | The platforms to show. Tick nothing to show all of them. A platform appears here once it is connected. |
| **How many** | The number of posts. |
| **Show** | The text, the date, the likes and comments, and the platform icon. |
| **Buttons to the profiles** | “Follow us on Instagram” buttons, to your pages from **Settings → Social media**. |
| **Layout** | A grid, a carousel, columns where photos keep their own height, or a list. |

Photos are kept on your own site, so visitors never load anything from the platforms. When there are no posts yet, the block shows nothing to visitors; in the editor you see a short note instead.

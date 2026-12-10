# Connecting platforms

Every platform is connected under **Social media → Connections** with the keys of an app of your own on that platform (see [Social media](social-media.md#connections) for how the page works). These are the steps per platform.

## Google reviews

Under **Social media** (permission `social.manage`) you connect your site with Google and YouTube. Each connection uses keys of your own, made in the Google Cloud Console. Keys and secrets are stored encrypted and are never shown again; to change one, type a new one.

Google reviews can be connected in two ways. Choose one, or both:

| Connection | What you get | What you need |
|---|---|---|
| **Google Maps (Places API)** | The rating of your business and at most 5 reviews, the ones Google finds most relevant. | An API key. No approval from Google. |
| **Google Business Profile** | Every review of your business, with your replies. | A verified Google Business Profile, an OAuth client, and access to the Business Profile API, which Google grants on request. |

### Google reviews with an API key (Places API)

1. Go to console.cloud.google.com and create a project (or choose one).
2. Link a billing account to the project. Google asks for one for the Places API and gives a free amount every month.
3. Under **APIs & Services → Library**, enable **Places API (New)**.
4. Under **APIs & Services → Credentials**, choose **Create credentials → API key**.
5. Edit the key. Under **API restrictions** choose **Restrict key** and tick only **Places API (New)**. Under **Application restrictions** choose **IP addresses** and add the address of your site’s server. Do not choose **Websites**: your site asks Google from the server, not from the visitor’s browser.
6. In the XMS, go to **Social media → Connections → Google Maps (Places API)**. Paste the key, type the name and town of your business (for example “Bakkerij Jansen Delft”) and click **Save**. You can also paste the Place ID.
7. A list of matching places appears. Choose your business and click **Use this one**.
8. Click **Test the connection**. You see the rating, the number of reviews and how many reviews can be shown.

**Language of the reviews** is optional. Fill in a language code such as `nl` and Google translates the reviews into that language. Leave it empty to show the reviews as they were written.

### Google reviews with Google Business Profile

1. Go to console.cloud.google.com and create a project (or choose one).
2. Ask Google for access to the Business Profile APIs for that project, with the form on developers.google.com/my-business/content/prereqs. Google answers by email. Until then the connection gives an error.
3. Under **APIs & Services → Library**, enable **My Business Account Management API**, **My Business Business Information API** and **Google My Business API**.
4. Under **Google Auth Platform** (the OAuth consent screen), fill in a name for the app and your email address, add the scope `…/auth/business.manage` and publish the app. While the app is in testing mode, the sign-in expires after 7 days.
5. Under **APIs & Services → Credentials**, create an **OAuth client ID** of the type **Web application**. Under **Authorised redirect URIs**, add the address the XMS shows on **Social media → Connections → Google Business Profile**.
6. Paste the client ID and the client secret in the XMS and click **Save**.
7. Click **Connect with Google Business Profile**. A new tab opens; sign in with the Google account that manages your business and allow access.
8. Back in the XMS, choose the location to use (with only one location this happens by itself) and click **Test the connection**. You see the number of reviews and the average rating.

**Disconnect** removes the sign-in but keeps the keys, so you can connect again later.

## YouTube

1. Go to **Social media → Connections → YouTube**.
2. Fill in your channel: its address (`https://www.youtube.com/@yourchannel`), its `@name` or its channel ID (starts with `UC`). Click **Save**.
3. Click **Test the connection**. You see the name of the channel and how many videos were found.

That is enough for the newest 15 videos of the channel. For more videos, the length of each video and a list of your playlists, add a **YouTube Data API key**. It is free:

1. Go to console.cloud.google.com and create a project (or choose one).
2. Under **APIs & Services → Library**, enable **YouTube Data API v3**.
3. Under **APIs & Services → Credentials**, choose **Create credentials → API key**.
4. Edit the key. Under **API restrictions** choose **Restrict key** and tick only **YouTube Data API v3**. Under **Application restrictions** choose **IP addresses** and add the address of your site’s server.
5. Paste the key in the XMS and click **Save**.

Google gives 10,000 units a day for free. Refreshing the videos every hour uses a few dozen. If the key stops working (for example when the daily amount is used up), the site still gets the newest videos without it.

## Facebook and Instagram

Under **Social media → Connections** (permission `social.manage`) you connect your site with your Facebook Page and your Instagram account. You do that with an app of your own at Meta, the company behind Facebook and Instagram. The app is free; making it takes about fifteen minutes.

### What you need

- A Facebook account that manages your Page (full control, or a task on the Page).
- For Instagram: a professional account (Business or Creator) that is linked to that Page. In Instagram you find this under **Settings → Account type and tools**; in Facebook under the Page's settings → **Linked accounts**.

### Make the Meta app

1. Go to [developers.facebook.com](https://developers.facebook.com/apps) and log in with the Facebook account that manages your Page.
2. Choose **My Apps → Create App**. Pick the use case **Manage everything on your Page** (or the app type **Business**) and link your business portfolio if Meta asks.
3. Add the product **Facebook Login for Business** (or **Facebook Login**).
4. Open the Facebook or Instagram card under **Social media → Connections** on your site. It shows an address under **redirect URI**. Paste it in the app at Meta under the Login product's settings, as a **Valid OAuth Redirect URI**, and save. Facebook and Instagram each have their own address: add both.
5. Under **App settings → Basic** you find the **App ID** and the **App secret**. Copy them into the card on your site and press **Save**. You can use the same app for Facebook and Instagram.
6. Press **Test the connection**. The site checks the keys with Meta.

The App secret is stored encrypted and never shown again. To replace it, type a new one.

### Permissions

The site asks for these permissions when you connect:

| Platform | Permissions | What for |
|---|---|---|
| Facebook | `pages_show_list`, `pages_read_engagement` | Find your Page and read its posts. |
| Facebook | `pages_manage_posts` | Post on your Page. |
| Facebook | `pages_read_user_content` | Read the reviews of your Page. |
| Instagram | `instagram_basic`, `pages_show_list`, `pages_read_engagement`, `business_management` | Find your Instagram account and read its posts. |
| Instagram | `instagram_content_publish` | Post on Instagram. |

With **Facebook Login for Business**, Meta wants a **configuration**: under Facebook Login for Business → Configurations, make one with the token type **User access token** and the permissions above. Paste its **Configuration ID** in the card. Without a Configuration ID the site asks for the permissions by name. When your Page belongs to a business portfolio, Meta may also want `ads_management` and `ads_read` for posting on Instagram: add them to the configuration.

### Connect and choose

1. Press **Connect with Facebook** (or **Connect with Instagram**). Meta opens in a new tab.
2. Log in, choose your Page and allow every permission asked.
3. Back on your site, choose the **Facebook Page** or **Instagram account** to use. With only one, the site chooses it for you.
4. Press **Test the connection**. The answer also names any permission you did not allow.

The connection then keeps working on its own; the Page's access is stored encrypted and does not expire. Changed your Facebook password, or removed the app? Connect again. **Disconnect** keeps your keys, so you can connect again at any time.

### Development mode, App Review and Business Verification

A new app is in **development mode**. It then only works for people with a role on the app (admins, developers, testers). That is enough when you connect your own Page with your own account.

Want more, such as Pages of other people or a live app? Then Meta requires **App Review** of each permission and **Business Verification** of your business. You request both in the app at Meta. That can take a few days to a few weeks.

### What you can then do

- **Reviews**: show the reviews and recommendations of your Facebook Page on your site. A recommendation counts as five stars, "not recommended" as one. Meta often leaves out the reviewer's name for privacy; the review then shows without a name. Note: Meta stopped giving Page reviews to apps in the newer versions of its API. If Meta refuses them, the site says so; then show reviews from another platform, such as Google.
- **Posts on your site**: show the latest posts of your Facebook Page or Instagram account, with picture, likes and comments.
- **Posting**: post from the admin on your Facebook Page (text, a link, one or up to ten photos) and on Instagram (always with a picture; several pictures become a carousel).

Instagram only takes JPEG pictures, and at most 100 posts a day through apps. A post on Instagram can contain text up to 2,200 characters; links in it are not clickable.

### Instagram without a Facebook Page

Meta also has the **Instagram API with Instagram Login**, which works without a Facebook Page. The site does not use it: it needs separate Instagram keys and a sign-in that has to be renewed every 60 days. Link your Instagram account to a Page instead.
## Platforms for posting

Each platform is connected with an app or key of your own. Open **Social media → Connections**, choose the platform and follow the steps on its page. That page also shows the **redirect address** to give the platform. Keys are stored encrypted and never shown again.

### LinkedIn

Make an app at linkedin.com/developers/apps. Add the products **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect** to post as yourself. Both are free and granted at once. To post as a company page, request the **Community Management API**. LinkedIn reviews it, which takes days to weeks, and wants it in an app of its own. Then type `yes` under **Company pages**. Give the app the redirect address, copy the Client ID and secret, connect and choose who posts. A sign-in lasts 60 days.

### X (Twitter)

Posting on X costs money. X bills per use: at the end of 2026 about $0.015 per post and about $0.20 for a post with a link. Buy credits in the X Developer Console first. Make a project and an app there, choose OAuth 2.0 as a **Web App**, with **Read and write**. Give it the redirect address, copy the OAuth 2.0 Client ID and secret, and connect.

### Reddit

Reddit only lets new apps use its API after approval. Request access first, under Reddit’s Responsible Builder Policy. Non-commercial use is free. Then make a **web app** at reddit.com/prefs/apps with the redirect address. Fill in its ID and secret, your Reddit username and the subreddit to post in, and connect. Posts become link posts (with a link) or text posts. Images are not posted. Keep to the rules of the subreddit.

### Pinterest

You need a Pinterest business account. Make an app at developers.pinterest.com/apps with the redirect address. Pinterest reviews new apps. A new app has **Trial access**: its pins only go to Pinterest’s sandbox, where only you see them. Type `yes` under **Sandbox** until Pinterest upgrades the app to **Standard access** (you send a short video of signing in). Connect and choose the board. Every pin needs an image.

### TikTok

Make an app at developers.tiktok.com (free) with **Login Kit** and **Content Posting API**. Give it the redirect address and verify your site’s domain: TikTok only takes photos from verified addresses.

Choose **How to post**:

- **Send to TikTok as a draft (you finish it in the app)**: ask for `user.info.basic` and `video.upload`. The photos arrive in your TikTok inbox; open the notification in the TikTok app, add music if you like and post. This works before TikTok has audited your app. TikTok allows 5 waiting drafts a day.
- **Post directly**: switch on Direct Post and ask for `user.info.basic` and `video.publish`. Until TikTok has audited the app, it can only post to a private account, and only you see the posts. After the audit you choose who sees them.

After changing **How to post**, connect again. If your sign-in only allows drafts, posts go as drafts even with **Post directly**; the TikTok page under Connections says so. TikTok gets the tall (9:16) pictures of a post made from a module. Posts are photo posts with at least one image; videos are not posted from here.

### Telegram

Send `/newbot` to @BotFather in Telegram and copy the token. Add the bot to your channel or group as an administrator that may post. Fill in the token and the channel (`@name`, or the number of a private channel). Free.

### Bluesky

In Bluesky, open Settings → Privacy and security → **App passwords** and add one. Fill in your handle and that app password, never your real password. Free.

### Mastodon

On your Mastodon server, open Preferences → Development → **New application**. Tick only `write:statuses` and `write:media`, save and copy the access token. Fill in the server’s address and the token. Free.

### Threads

Make an app at developers.facebook.com/apps with the use case **Access the Threads API** and the permissions `threads_basic` and `threads_content_publish`. Give it the redirect address and copy the Threads app ID and secret. Until Meta has reviewed the app, add your Threads profile as a **Threads Tester** and accept the invitation in Threads. Free.

### Not possible

Snapchat has no way for other sites to post on a profile. YouTube only takes video uploads, which are not posted from here.

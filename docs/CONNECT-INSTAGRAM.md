# Connect Instagram

About 15 minutes, once. The same steps, with your own values and copy buttons, are in ChatOS under **Settings → Brands**. Below, `YOUR-ADDRESS` is where your ChatOS runs, for example `https://chatos.you.workers.dev`.

ChatOS uses Meta's official Instagram API with Unified login. Meta changes its dashboard often, so a label may differ slightly.

## 1. Tell people who you are

In ChatOS, enter your name or business and a contact email. They appear on the privacy page Meta asks for.

## 2. Create your Meta app

1. In the Instagram app, switch to a **Professional** account (Creator or Business).
2. Turn on **Settings → Messages and story replies → Message controls → Connected tools → Allow access to messages**.
3. At [developers.facebook.com/apps](https://developers.facebook.com/apps/), create an app with the use case **Manage messaging & content on Instagram**.
4. Attach a **business portfolio**. Creating one is free. Without one, the Unified login page doesn't appear.

## 3. Create the login configuration

1. Open **Use cases → Manage messaging & content on Instagram → Customize → API setup with Unified login**.
2. Under **Configure your app**, choose **Create new configuration**.
   - Token: **System-user access token**. Expiration: **Never**.
   - Keep `instagram_basic`, `instagram_manage_messages` and `instagram_manage_comments`. ChatOS doesn't use the ads or publishing permissions, so remove them if Meta lets you.
3. Set the **Redirect URL** to `YOUR-ADDRESS/auth/instagram/callback` and save.
4. Note the **Configuration ID**: the number after `config_id=` in the Login URL.

## 4. Paste your app details into ChatOS

From **App settings → Basic** in Meta, copy the **App ID** and **App secret** into ChatOS, together with the Configuration ID. Save.

## 5. Turn on live events

On the same Unified login page, open **Configure webhooks**:

- **Callback URL:** `YOUR-ADDRESS/webhook/instagram`
- **Verify token:** copy it from ChatOS

Choose **Verify and save**, then subscribe to: `messages`, `messaging_postbacks`, `messaging_seen`, `messaging_referral`, `message_reactions`, `comments`, `live_comments`, `mentions`.

## 6. Add the policy links and go live

In **App settings → Basic**:

- **Privacy policy:** `YOUR-ADDRESS/privacy`
- **Terms of service:** `YOUR-ADDRESS/terms`
- **Data deletion callback URL:** `YOUR-ADDRESS/meta/data-deletion`

Add an app icon and a category, save, and switch the app to **Live**.

## 7. Log in with Instagram

In ChatOS, choose **Log in with Instagram**. Pick your business portfolio, tick your Instagram account and allow everything. You return to ChatOS with the account connected.

## Test it

1. Publish the "Comment keyword → DM link" template.
2. From a **different** Instagram account, comment the keyword on one of your posts.
3. The DM and the public reply should arrive within seconds.

If something doesn't work, see [Troubleshooting](TROUBLESHOOTING.md).

## Other people's accounts

Standard Access covers accounts of people who have a role on your Meta app. To connect clients' accounts, Meta requires **App Review** (Advanced Access).

## Already have an older Meta app?

If your app uses "API setup with Instagram login", leave the Configuration ID empty. Use the Instagram app ID and secret from that page, and the same redirect and webhook URLs. In the field list, `messaging_reactions` replaces `message_reactions`, and there is no `mentions`.

## Moving from Manychat

Build and publish the automation in ChatOS, turn off the matching one in Manychat, then test. While both tools are connected, people can get two DMs, or Instagram can refuse one tool's messages.

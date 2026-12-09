# Live chat

The live chat puts a chat button on every page of your site. An AI answers visitors straight away from your own site’s content, and a person can take over.

## Switching it on

Open **Chat** in the menu, then its settings:

- **Turn the chat on.**
- **AI provider**: *HemWeb AI* (no key needed, on sites linked to HemWeb), your own **Anthropic (Claude)** key or your own **OpenAI (ChatGPT)** key, with an optional model. Keys are stored encrypted and never sent to the browser.
- **Let the AI answer automatically**, or only people.
- **Greeting**: the first message visitors see, per language.
- **When no one is available**: the message when no person is online, and whether to **ask for an email address** so you can answer later.
- **Visitors can ask for a person in the chat**: switch it off for a chat that only the AI answers. The AI then points to your contact options instead of handing over.

## What the AI knows

The AI answers from your site’s published pages and products, and nothing else. It only reads: it has no way to change your site. A site with modules of its own can give it more to answer from (for example opening hours or a menu).

## Answering yourself

**Chat** lists the conversations, newest first. Open one to read it, **Take over** from the AI and reply. You get a notification when a visitor writes, and when a visitor asks for a person.

Visitors see you as available only when you switch yourself **online for chat** (under your name at the top right). Signing out switches you offline again. When nobody is online, the visitor gets the away message and, if you want, is asked for an email address.

## Tickets

On a site where customers sign in (with a module that supports it, such as a customer portal), a chat with a signed-in customer can become a **ticket** in their account: when the AI or you decide it needs follow-up, the conversation is handed over as a ticket and the customer sees it in their account.

## Your own chat buttons

Any element on a page with `data-hw-chat-open` opens the chat (the round button then stays away). With `data-hw-chat-message` it starts with that message, and `data-hw-chat-context` tells the AI what the visitor is looking at, for example a product.

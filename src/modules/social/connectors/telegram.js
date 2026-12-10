'use strict';
// Telegram: posts in a channel or group through a bot of the site's own (Bot API). No sign-in: the bot's token and the
// channel. Photos are given to Telegram as addresses on this site; Telegram fetches them.
const API = () => String(process.env.HEMWEB_SOCIAL_TELEGRAM_API || 'https://api.telegram.org').replace(/\/+$/, '');
const err = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });

const CAPTION = 1024;   // a photo's caption; a longer text goes in a message of its own

// a Bot API method; Telegram's own error text ("Bad Request: chat not found") instead of the raw answer
async function call(conn, method, json) {
  const token = conn.creds.bot_token;
  if (!/^\d+:[\w-]{20,}$/.test(token || '')) throw err(400, 'Telegram: the bot token looks wrong (it is like 123456789:AA…, from @BotFather)');
  try {
    const r = await conn.http(`${API()}/bot${token}/${method}`, { method: 'POST', json: json || {} });
    if (!r || r.ok !== true) throw err(502, `Telegram: ${(r && r.description) || 'no answer'}`);
    return r.result;
  } catch (e) {
    const d = e.data && typeof e.data === 'object' ? e.data : null;
    // the token is part of the address: never let it end up in a message
    if (d && d.description) throw err(e.status, `Telegram: ${d.description}`, { upstream: e.upstream, retryAfter: d.parameters && d.parameters.retry_after });
    throw Object.assign(e, { message: String(e.message || '').split(token).join('…') });
  }
}
// "@name", "-100…" or a t.me address → what the Bot API takes as chat_id
function chatId(v) {
  const s = String(v || '').trim().replace(/^https?:\/\/(www\.)?t(elegram)?\.me\//i, '@').replace(/\/+$/, '');
  if (/^-?\d{5,}$/.test(s)) return s;
  if (/^@?[A-Za-z][\w]{3,}$/.test(s)) return s.startsWith('@') ? s : '@' + s;
  throw err(400, 'Telegram: fill in the channel as @name (or its number, like -1001234567890)');
}
const withLink = (text, link) => (link && !String(text || '').includes(link) ? [text, link].filter(Boolean).join('\n\n') : String(text || ''));

module.exports = {
  id: 'telegram', name: 'Telegram', brand: 'telegram',
  docs: 'https://core.telegram.org/bots/features#botfather',
  help: 'In Telegram, talk to @BotFather: send /newbot, give it a name and copy the token it gives you.\n' +
    'Add the bot to your channel (or group) as an administrator that may post messages.\n' +
    'Fill in the token and the channel: @name for a public channel, or its number (like -1001234567890) for a private one.\n' +
    'Free; no approval needed.',
  fields: [
    { name: 'bot_token', label: 'Bot token', secret: true, placeholder: '123456789:AA…' },
    { name: 'chat', label: 'Channel or group', placeholder: '@yourchannel', hint: '@name of a public channel, or the number of a private channel or group' },
  ],
  limits: { text: 4096, images: 10, link: false },
  compose: (post) => withLink(post.text, post.link),

  async test(conn) {
    const me = await call(conn, 'getMe');
    const chat = await call(conn, 'getChat', { chat_id: chatId(conn.creds.chat) });
    const member = await call(conn, 'getChatMember', { chat_id: chat.id, user_id: me.id }).catch(() => null);
    const name = chat.title || chat.username || chat.id;
    if (member && chat.type === 'channel' && member.status !== 'creator' && !(member.status === 'administrator' && member.can_post_messages !== false)) {
      throw err(400, `Telegram: @${me.username} is in “${name}” but may not post there. Make it an administrator that may post messages.`);
    }
    return { message: `Telegram: @${me.username} can post in “${name}”.` };
  },

  async publish(conn, post) {
    const chat = chatId(conn.creds.chat);
    const text = withLink(post.text, post.link);
    const images = (post.images && post.images.length ? post.images : post.image ? [post.image] : []).slice(0, 10);
    let msg;
    if (!images.length) {
      msg = await call(conn, 'sendMessage', { chat_id: chat, text, link_preview_options: { is_disabled: false } });
    } else {
      const caption = text.length <= CAPTION ? text : '';
      if (images.length === 1) msg = await call(conn, 'sendPhoto', { chat_id: chat, photo: images[0], ...(caption ? { caption } : {}) });
      else msg = (await call(conn, 'sendMediaGroup', { chat_id: chat, media: images.map((u, i) => ({ type: 'photo', media: u, ...(i === 0 && caption ? { caption } : {}) })) }))[0];
      if (text && !caption) msg = await call(conn, 'sendMessage', { chat_id: chat, text, reply_parameters: { message_id: msg.message_id }, link_preview_options: { is_disabled: !!post.link } });
    }
    // a public channel has addresses for its messages; a private one does not
    const user = (msg.chat && msg.chat.username) || (/^@/.test(chat) ? chat.slice(1) : '');
    return { id: String(msg.message_id), url: user ? `https://t.me/${user}/${msg.message_id}` : '' };
  },
};

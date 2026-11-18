'use strict';
// Blocks for video and music.
//  video: a video from the media library (with its thumbnail, subtitles, autoplay/loop/sound/controls, start time,
//         shape and width), or a YouTube video. YouTube loads after a click by default (privacy-enhanced address,
//         thumbnail stored on this site), so visitors only contact YouTube when they press play.
//  audio: music or a podcast: a list of tracks with a cover; one plays at a time and the next follows.
const av = () => require('../media/av');

const ASPECTS = { '16:9': '16 / 9', '4:3': '4 / 3', '1:1': '1 / 1', '9:16': '9 / 16', '21:9': '21 / 9' };
const upload = (u) => /^\/uploads\/[^/?#"'<>]+$/.test(String(u || '')) ? String(u) : '';
const seconds = (v) => {
  const s = String(v || '').trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) return +s;
  const p = s.split(':').map(Number);
  return p.some((x) => !Number.isFinite(x)) ? 0 : p.reduce((a, x) => a * 60 + x, 0);
};
const clock = (sec) => { sec = Math.round(+sec || 0); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
const PLAY = '<svg viewBox="0 0 68 48" aria-hidden="true"><path class="b-video__play-bg" d="M66.5 7.7a8.5 8.5 0 0 0-6-6C55.2.3 34 .3 34 .3s-21.2 0-26.5 1.4a8.5 8.5 0 0 0-6 6C.3 13 .3 24 .3 24s0 11 1.2 16.3a8.5 8.5 0 0 0 6 6C12.8 47.7 34 47.7 34 47.7s21.2 0 26.5-1.4a8.5 8.5 0 0 0 6-6C67.7 35 67.7 24 67.7 24s0-11-1.2-16.3z"/><path d="M27 34.5l18-10.5-18-10.5z" fill="#fff"/></svg>';

const video = {
  label: 'Video', icon: 'video', group: 'Content', description: 'A video from the media library or YouTube, with a thumbnail',
  fields: [
    { name: 'source', type: 'select', label: 'Video', options: [['upload', 'A video from the media library'], ['youtube', 'A YouTube video']], default: 'upload' },
    { name: 'src', type: 'video', label: 'Video file', when: { field: 'source', is: ['upload'] } },
    { name: 'youtube', type: 'youtube', label: 'YouTube address', placeholder: 'https://www.youtube.com/watch?v=…', when: { field: 'source', is: ['youtube'] }, hint: 'Paste the address of the video; the thumbnail and title are filled in.' },
    { name: 'poster', type: 'image', label: 'Thumbnail (shown before playing)', hint: 'Empty: the thumbnail of the video itself (Media → the video → Thumbnail).' },
    { name: 'title', type: 'text', label: 'Title (for screen readers and the play button)' },
    { name: 'caption', type: 'text', label: 'Caption under the video' },
    { name: 'aspect', type: 'select', label: 'Shape', options: [['auto', 'As the video'], ['16:9', 'Wide (16:9)'], ['4:3', 'Classic (4:3)'], ['1:1', 'Square (1:1)'], ['9:16', 'Upright (9:16, e.g. Shorts)'], ['21:9', 'Cinema (21:9)']], default: 'auto' },
    { name: 'size', type: 'select', label: 'Width', options: [['narrow', 'Narrow'], ['normal', 'Normal'], ['wide', 'Wide'], ['full', 'Full width']], default: 'normal' },
    { name: 'start', type: 'text', label: 'Start at (e.g. 1:30)', placeholder: '0:00' },
    { name: 'autoplay', type: 'checkbox', label: 'Play automatically (without sound)' },
    { name: 'loop', type: 'checkbox', label: 'Repeat' },
    { name: 'muted', type: 'checkbox', label: 'Without sound', when: { field: 'source', is: ['upload'] } },
    { name: 'controls', type: 'checkbox', label: 'Show the play controls', default: true },
    { name: 'subtitles', type: 'subtitles', label: 'Subtitles (.vtt)', when: { field: 'source', is: ['upload'] } },
    { name: 'subtitles_lang', type: 'text', label: 'Language of the subtitles (e.g. nl or en)', when: { field: 'source', is: ['upload'] }, default: 'nl' },
    { name: 'consent', type: 'select', label: 'Loading YouTube', options: [['click', 'After a click (privacy-friendly)'], ['auto', 'Right away (YouTube can place cookies)']], default: 'click', when: { field: 'source', is: ['youtube'] } },
  ],
  defaults: { source: 'upload', src: '', youtube: '', poster: '', title: '', caption: '', aspect: 'auto', size: 'normal', start: '', autoplay: false, loop: false, muted: false, controls: true, subtitles: '', subtitles_lang: 'nl', consent: 'click' },
  render(d, { f, h, t, edit }) {
    const size = ['narrow', 'normal', 'wide', 'full'].includes(d.size) ? d.size : 'normal';
    const wrap = size === 'full' ? 'b-video__full' : size === 'wide' ? 'wrap wrap-wide' : size === 'narrow' ? 'wrap wrap-narrow' : 'wrap';
    const start = seconds(d.start);
    const title = String(d.title || '').trim();
    let ratio = ASPECTS[d.aspect] || '';
    let frame;
    if (d.source === 'youtube') {
      const v = av().youtube(d.youtube);
      if (!ratio) ratio = '16 / 9';
      if (!v) frame = `<div class="b-video__frame b-video__empty" style="aspect-ratio:${ratio}"><span class="cms-ph">${edit ? t('Paste a YouTube address in the panel') : ''}</span></div>`;
      else {
        const q = new URLSearchParams({ rel: '0', playsinline: '1', modestbranding: '1' });
        if (start || v.start) q.set('start', String(start || v.start));
        if (d.loop) { q.set('loop', '1'); q.set('playlist', v.id); }
        if (d.controls === false) q.set('controls', '0');
        const auto = new URLSearchParams(q); auto.set('autoplay', '1');
        if (d.autoplay) { q.set('autoplay', '1'); q.set('mute', '1'); }
        const base = `https://www.youtube-nocookie.com/embed/${v.id}?`;
        const label = title || t('YouTube video');
        const poster = upload(d.poster) || av().youtubePoster(v.id);
        if (d.consent === 'auto' && !edit) frame = `<div class="b-video__frame" style="aspect-ratio:${ratio}"><iframe src="${h.esc(base + q)}" title="${h.esc(label)}" loading="lazy" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;
        else frame = `<div class="b-video__frame b-video__yt" style="aspect-ratio:${ratio}" data-yt-src="${h.esc(base + auto)}" data-yt-title="${h.esc(label)}">` +
          (poster ? `<img src="${h.esc(poster)}" alt="" loading="lazy">` : '') +
          `<button type="button" class="b-video__play" data-yt-load aria-label="${h.esc(t('Play: {}', label))}">${PLAY}</button>` +
          `${title ? `<span class="b-video__title">${h.esc(title)}</span>` : ''}<small class="b-video__note">${t('Playing loads the video from YouTube.')}</small></div>`;
      }
    } else {
      const src = upload(d.src);
      const m = src ? av().find(src) : null;
      if (!ratio && m && m.width && m.height) ratio = `${m.width} / ${m.height}`;
      // an upright video (a phone recording) is not stretched to the full width
      const tall = m && m.width && m.height && m.height > m.width && !ASPECTS[d.aspect];
      if (!src) frame = `<div class="b-video__frame b-video__empty" style="aspect-ratio:${ratio || '16 / 9'}"${f('src', 'video')}><span class="cms-ph">${t('Click to choose a video, or drop one here')}</span></div>`;
      else {
        const poster = upload(d.poster) || (m && upload(m.poster)) || '';
        const auto = d.autoplay && !edit;
        const muted = d.muted || d.autoplay;
        const subs = upload(d.subtitles);
        const lang = /^[a-z]{2,3}(-[A-Za-z]{2})?$/.test(d.subtitles_lang || '') ? d.subtitles_lang : 'nl';
        frame = `<div class="b-video__frame${ratio ? '' : ' b-video__natural'}${tall ? ' b-video__tall' : ''}"${ratio ? ` style="aspect-ratio:${ratio}"` : ''}${f('src', 'video')}>` +
          `<video${d.controls === false && auto ? '' : ' controls'} playsinline preload="${poster ? 'none' : 'metadata'}"${poster ? ` poster="${h.esc(poster)}"` : ''}${auto ? ' autoplay' : ''}${muted ? ' muted' : ''}${d.loop ? ' loop' : ''}${title ? ` title="${h.esc(title)}" aria-label="${h.esc(title)}"` : ''}>` +
          `<source src="${h.esc(src)}${start ? '#t=' + start : ''}"${m && m.mime ? ` type="${h.esc(m.mime === 'video/quicktime' ? 'video/mp4' : m.mime)}"` : ''}>` +
          (subs ? `<track kind="subtitles" src="${h.esc(subs)}" srclang="${h.esc(lang)}" label="${h.esc(lang.toUpperCase())}" default>` : '') +
          `<a href="${h.esc(src)}">${t('Download the video')}</a></video></div>`;
      }
    }
    return `<section class="sec b-video b-video--${size}"><figure class="${wrap}">${frame}${d.caption || f('caption') ? `<figcaption${f('caption')}>${h.esc(d.caption)}</figcaption>` : ''}</figure></section>`;
  },
};

const audio = {
  label: 'Music / audio', icon: 'music', group: 'Content', description: 'Music, a podcast or a recording: tracks with a cover',
  fields: [
    { name: 'title', type: 'text', label: 'Heading' },
    { name: 'lead', type: 'textarea', label: 'Intro' },
    { name: 'cover', type: 'image', label: 'Cover (square works best)' },
    { name: 'tracks', type: 'list', label: 'Tracks', max: 50, fields: [
      { name: 'src', type: 'audio', label: 'Audio file' },
      { name: 'title', type: 'text', label: 'Title' },
      { name: 'artist', type: 'text', label: 'Artist / speaker' },
    ] },
    { name: 'next', type: 'checkbox', label: 'Play the next track automatically', default: true },
    { name: 'download', type: 'checkbox', label: 'Visitors may download the tracks' },
  ],
  defaults: { title: '', lead: '', cover: '', tracks: [], next: true, download: false },
  render(d, { f, h, t, edit }) {
    const tracks = (Array.isArray(d.tracks) ? d.tracks : []).map((x, i) => ({ ...x, i, src: upload(x.src) })).filter((x) => x.src || edit);
    const rows = tracks.map((x) => {
      const m = x.src ? av().find(x.src) : null;
      const name = x.title || (m && (m.alt || String(m.original || '').replace(/\.[a-z0-9]+$/i, ''))) || t('Track {}', x.i + 1);
      return `<li class="b-audio__track"><div class="b-audio__info"><span class="b-audio__nr">${x.i + 1}</span><span class="b-audio__name"><b${f(`tracks.${x.i}.title`)}>${h.esc(name)}</b>${x.artist || f(`tracks.${x.i}.artist`) ? `<span${f(`tracks.${x.i}.artist`)}>${h.esc(x.artist)}</span>` : ''}</span>` +
        `${m && m.duration ? `<span class="b-audio__time">${clock(m.duration)}</span>` : ''}</div>` +
        (x.src ? `<audio controls preload="none" src="${h.esc(x.src)}"${d.download ? '' : ' controlslist="nodownload"'}${f(`tracks.${x.i}.src`, 'audio')}></audio>` : `<div class="cms-ph"${f(`tracks.${x.i}.src`, 'audio')}>${t('Click to choose a sound file, or drop one here')}</div>`) +
        (d.download && x.src ? `<a class="b-audio__dl" href="${h.esc(x.src)}" download>${t('Download')}</a>` : '') + '</li>';
    }).join('');
    const cover = d.cover ? `<div class="b-audio__cover"${f('cover', 'image')}>${h.img(d.cover, d.title || '')}</div>` : (edit ? `<div class="b-audio__cover b-audio__nocover"${f('cover', 'image')}><span class="cms-ph">${t('Cover')}</span></div>` : '');
    return `<section class="sec b-audio"><div class="wrap"><div class="b-audio__box${cover ? '' : ' no-cover'}">${cover}<div class="b-audio__main">` +
      `${d.title || f('title') ? `<h2 class="b-audio__title"${f('title')}>${h.esc(d.title)}</h2>` : ''}${d.lead || f('lead') ? `<p class="b-audio__lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}` +
      (rows ? `<ol class="b-audio__list" data-audio-list${d.next ? ' data-next' : ''}>${rows}</ol>` : `<p class="cms-ph">${edit ? t('Add tracks in the panel, or drop sound files here') : ''}</p>`) +
      '</div></div></div></section>';
  },
};

module.exports = { video, audio, seconds, clock };

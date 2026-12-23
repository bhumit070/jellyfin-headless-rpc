const LISTENING = 2;
const MAX_TEXT = 128;
const MIN_TEXT = 2;
const INVISIBLE = '\u200e';
const PAUSED_ICON = 'https://i.imgur.com/wlHSvYy.png';

// Discord rejects texts shorter than 2 or longer than 128 characters
export function fitText(text) {
  const chars = [...text];
  if (text.length <= MAX_TEXT) return text.padEnd(MIN_TEXT, INVISIBLE);
  let result = '';
  for (const char of chars) {
    if (result.length + char.length > MAX_TEXT - 1) break;
    result += char;
  }
  return `${result}…`;
}

export function buildActivity(track, startedAt, { clientId, activityName, publicUrl }) {
  const by = track.artists.length ? `By ${track.artists.join(', ')}` : '';
  const state = [by, track.album, track.year].filter(Boolean).join(' · ');
  const activity = {
    application_id: clientId,
    name: activityName,
    type: LISTENING,
    platform: 'desktop',
    supported_platforms: ['desktop'],
    details: fitText(track.title),
  };
  if (state) activity.state = fitText(state);
  if (track.image && publicUrl) {
    const { id, tag } = track.image;
    activity.assets = {
      large_image: `${publicUrl}/Items/${id}/Images/Primary?fillWidth=512&quality=90&tag=${encodeURIComponent(tag)}`,
      large_text: fitText(track.album || track.title),
    };
  }
  if (track.paused) {
    activity.assets = { ...activity.assets, small_image: PAUSED_ICON, small_text: 'Paused' };
  } else {
    activity.timestamps = { start: Math.round(startedAt) };
    if (track.durationMs > 0) activity.timestamps.end = Math.round(startedAt + track.durationMs);
  }
  return activity;
}

const TICKS_PER_MS = 10_000;

export function pickTrack(sessions, username) {
  const wanted = username.toLowerCase();
  const session = sessions
    .filter((s) => s.UserName?.toLowerCase() === wanted && s.NowPlayingItem?.Type === 'Audio')
    .sort(
      (a, b) =>
        Number(a.PlayState?.IsPaused ?? false) - Number(b.PlayState?.IsPaused ?? false) ||
        String(b.LastActivityDate ?? '').localeCompare(String(a.LastActivityDate ?? '')),
    )[0];
  if (!session) return null;

  const item = session.NowPlayingItem;
  const artists = item.Artists?.length ? item.Artists : [item.AlbumArtist].filter(Boolean);
  let image = null;
  if (item.ImageTags?.Primary) image = { id: item.Id, tag: item.ImageTags.Primary };
  else if (item.AlbumId && item.AlbumPrimaryImageTag) image = { id: item.AlbumId, tag: item.AlbumPrimaryImageTag };

  return {
    id: item.Id,
    title: item.Name || 'Unknown track',
    artists,
    album: item.Album || '',
    year: item.ProductionYear || null,
    image,
    paused: session.PlayState?.IsPaused ?? false,
    positionMs: (session.PlayState?.PositionTicks ?? 0) / TICKS_PER_MS,
    durationMs: (item.RunTimeTicks ?? 0) / TICKS_PER_MS,
  };
}

export function createJellyfin(config) {
  return {
    async currentTrack() {
      const response = await fetch(`${config.url}/Sessions`, {
        headers: { authorization: `MediaBrowser Token="${config.apiKey}"` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Jellyfin answered ${response.status}`);
      return pickTrack(await response.json(), config.username);
    },
  };
}

// Nome e marca de cada player, a partir do id que o Windows dá para a sessão de mídia.
(function () {
  const PLAYERS = [
    [/spotify/i, 'Spotify', 'spotify'],
    [/chrome/i, 'Google Chrome', 'chrome'],
    [/msedge|edge/i, 'Microsoft Edge', 'edge'],
    [/firefox|308046B0AF4A39CB/i, 'Firefox', 'firefox'],
    [/opera/i, 'Opera', 'opera'],
    [/brave/i, 'Brave', 'brave'],
    [/vlc/i, 'VLC', 'vlc'],
    [/youtube/i, 'YouTube', 'youtube'],
    [/apple/i, 'Apple Music', 'applemusic'],
    [/deezer/i, 'Deezer', 'deezer'],
    [/tidal/i, 'Tidal', 'tidal'],
    [/discord/i, 'Discord', 'discord'],
    [/soundcloud/i, 'SoundCloud', 'soundcloud'],
    [/amazon/i, 'Amazon Music', 'amazonmusic'],
    [/whatsapp/i, 'WhatsApp', 'whatsapp'],
    [/telegram/i, 'Telegram', 'telegram'],
    [/steam/i, 'Steam', 'steam'],
    [/zoom/i, 'Zoom', 'zoom'],
    [/teams/i, 'Microsoft Teams', 'teams'],
    [/obs/i, 'OBS Studio', 'obs'],
    [/roblox/i, 'Roblox', 'roblox'],
    [/zune|mediaplayer|windows/i, 'Media Player', 'windows']
  ];
  window.playerInfo = function (id) {
    for (const [re, name, brand] of PLAYERS) if (re.test(id)) return { name, brand };
    let name = String(id || 'Player').replace(/^app:/, '');
    if (name.includes('!')) name = name.split('!').pop();
    name = name.replace(/\.exe$/i, '').replace(/_[a-z0-9]{10,}$/i, '').split('.').pop();
    return { name: name.charAt(0).toUpperCase() + name.slice(1), brand: null };
  };
  // SVG da marca (ou null, quando o player não tem uma marca conhecida).
  window.brandSvg = function (id) {
    const b = window.playerInfo(id).brand;
    return b && window.BRANDS && window.BRANDS[b] ? window.BRANDS[b] : null;
  };
})();

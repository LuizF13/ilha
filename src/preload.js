const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (ch, ...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch, fn) => ipcRenderer.on(ch, (_e, data) => fn(data));

contextBridge.exposeInMainWorld('ilha', {
  hit: (rects) => ipcRenderer.send('island:hit', rects),
  hover: (on) => ipcRenderer.send('island:hover', !!on),
  diag: (...parts) => ipcRenderer.send('island:diag', ...parts),
  onResync: (fn) => on('resync', fn),
  demo: () => ipcRenderer.send('island:demo'),
  onDemo: (fn) => on('demo', fn),
  onAway: (fn) => on('away', fn),
  onPointerOut: (fn) => on('pointer:out', fn),
  onNotice: (fn) => on('notice', fn),
  onDownload: (fn) => on('download', fn),
  clip: { list: () => invoke('clip:list'), copy: (i) => invoke('clip:copy', i), clear: () => invoke('clip:clear'), on: (fn) => on('clip:list', fn), onFlash: (fn) => on('clip:flash', fn) },
  dl: { open: (p) => invoke('dl:open', p), reveal: (p) => invoke('dl:reveal', p) },
  remindSnooze: () => ipcRenderer.send('remind:snooze'),
  onPet: (fn) => on('pet', fn),
  petDemo: () => ipcRenderer.send('island:petDemo'),
  seasonPreview: (k) => ipcRenderer.send('season:preview', k),
  onSeason: (fn) => on('season', fn),
  onGame: (fn) => on('game', fn),
  onDodge: (fn) => on('dodge', fn),
  weather: { get: () => invoke('weather:get'), on: (fn) => on('weather', fn) },
  support: {
    get: () => invoke('support:get'),
    open: (url) => invoke('support:open', url),
    mail: (to) => invoke('support:mail', to)
  },
  assistant: {
    get: () => invoke('assistant:get'),
    set: (patch) => invoke('assistant:set', patch),
    setKey: (key) => invoke('assistant:setKey', key),
    ask: (wav) => invoke('assistant:ask', wav),
    speak: (text, voice) => invoke('assistant:speak', text, voice),
    tryNow: () => ipcRenderer.send('assistant:try'),
    busy: (on) => ipcRenderer.send('assistant:busy', !!on),
    keyPage: () => invoke('assistant:keyPage'),
    openSite: (url) => invoke('assistant:openSite', url),
    openApp: (name) => invoke('assistant:openApp', name),
    onGo: (fn) => on('assistant:go', fn),
    on: (fn) => on('assistant', fn)
  },
  keyboard: (on) => ipcRenderer.invoke('island:keyboard', !!on),
  copyText: (t) => invoke('clip:write', t),
  sysStats: () => invoke('sys:stats'),
  share: {
    phone: () => invoke('share:phone'),
    phoneStop: () => invoke('share:phoneStop'),
    visible: (on) => invoke('share:visible', on),
    discover: (on) => invoke('share:discover', on),
    send: (id) => invoke('share:send', id),
    answer: (id, ok) => invoke('share:answer', id, ok),
    status: () => invoke('share:status'),
    openInbox: () => invoke('share:openInbox'),
    pushPick: () => invoke('share:pushPick'),
    phoneFiles: () => invoke('share:phoneFiles'),
    phoneRemove: (p) => invoke('share:phoneRemove', p),
    phoneClear: () => invoke('share:phoneClear'),
    push: (paths) => invoke('share:push', paths),
    on: (ev, fn) => on('share:' + ev, fn)
  },
  media: {
    cmd: (cmd, id, arg) => ipcRenderer.send('media:cmd', cmd, id, arg),
    focus: (id) => invoke('media:focus', id),
    sessions: () => invoke('media:sessions'),
    onState: (fn) => on('media:state', fn),
    onArt: (fn) => on('media:art', fn),
    onAudio: (fn) => on('media:audio', fn),
    audio: () => invoke('media:audio'),
    mute: (pids, on) => ipcRenderer.send('media:mute', pids, on),
    appIcon: (exe) => invoke('media:appIcon', exe),
    focusApp: (name) => invoke('media:focusApp', name)
  },
  config: { get: () => invoke('config:get'), set: (patch) => invoke('config:set', patch), on: (fn) => on('config', fn) },
  shelf: {
    add: (paths) => invoke('shelf:add', paths),
    remove: (p) => invoke('shelf:remove', p),
    clear: () => invoke('shelf:clear'),
    open: (p) => invoke('shelf:open', p),
    reveal: (p) => invoke('shelf:reveal', p),
    icon: (p) => invoke('shelf:icon', p),
    drag: (p) => ipcRenderer.send('shelf:drag', p),
    dragMany: (paths) => ipcRenderer.send('shelf:dragMany', paths),
    copyPath: (p) => invoke('shelf:copyPath', p),
    zip: (p) => invoke('shelf:zip', p),
    on: (fn) => on('shelf', fn),
    // Caminho real de um arquivo solto na ilha (o arquivo não é copiado).
    pathFor: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } }
  },
  timerDone: (label) => ipcRenderer.send('timer:done', label),
  settings: {
    open: () => ipcRenderer.send('settings:open'),
    close: () => ipcRenderer.send('settings:close'),
    minimize: () => ipcRenderer.send('settings:minimize')
  },
  update: { get: () => invoke('update:get'), check: () => invoke('update:check'), install: () => ipcRenderer.send('update:install'), on: (fn) => on('update', fn) }
});

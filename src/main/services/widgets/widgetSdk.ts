// =============================================================================
// widgetSdk — the `window.kleron` bridge injected into external widgets.
// =============================================================================
// Served at `kleron-widget://<id>/__kleron.js`. This is a *different JS world*
// from the renderer's preload `window.kleron` (which owns `{ preview }`) — the
// widget never receives Node, the app preload, or `window.kleron.preview`.
//
// The widget id and the renderer's origin are injected at serve time so the SDK
// can post to the parent with an explicit targetOrigin (never '*'). Everything
// the widget runs executes inside the sandboxed iframe on its own
// `kleron-widget://<id>` origin.
//
// Theming: the host answers `widget:ready` with `host:theme` (WidgetTheme) and
// re-sends it on every theme change. The SDK writes its vars onto `<html>` and
// sets `color-scheme` plus a `dark`/`light` class, so plain CSS can use
// `var(--ui-bg)` and Tailwind's `dark:` variant works. The colour mode is also
// injected at serve time: an iframe whose `color-scheme` differs from the
// app's paints an opaque canvas, which would flash before the theme arrives.
// =============================================================================

/** Generate the SDK JS for a given widget id and the renderer's origin. */
export function widgetSdkSource(
  id: string,
  parentOrigin: string,
  colorMode: 'light' | 'dark' = 'dark'
): string {
  const ID = JSON.stringify(id)
  const PARENT = JSON.stringify(parentOrigin)
  const MODE = JSON.stringify(colorMode)
  return `(function(){
  var ID = ${ID};
  var PARENT = ${PARENT};
  var seq = 0;
  var pending = {};
  var REQUEST_TIMEOUT_MS = 30000;
  var listeners = { refresh: [], theme: [], command: Object.create(null) };
  var root = document.documentElement;
  var themeVars = [];
  function post(msg){ parent.postMessage(msg, PARENT); }

  // Every on*() adds a listener and returns a function that removes it.
  function on(list, cb){
    list.push(cb);
    return function(){ var i = list.indexOf(cb); if (i >= 0) list.splice(i, 1); };
  }
  // One throwing listener must not stop the rest.
  function emit(list, arg){
    var copy = list.slice();
    for (var i = 0; i < copy.length; i++){
      try { copy[i](arg); } catch (err) { console.error('[kleron]', err); }
    }
  }

  function setColorMode(mode){
    root.style.colorScheme = mode;
    root.classList.toggle('dark', mode === 'dark');
    root.classList.toggle('light', mode === 'light');
  }

  function applyTheme(theme){
    if (!theme || typeof theme !== 'object' || !theme.vars || typeof theme.vars !== 'object') return;
    var vars = theme.vars;
    for (var i = 0; i < themeVars.length; i++){
      if (!Object.prototype.hasOwnProperty.call(vars, themeVars[i])) root.style.removeProperty(themeVars[i]);
    }
    themeVars = Object.keys(vars);
    for (var j = 0; j < themeVars.length; j++) root.style.setProperty(themeVars[j], String(vars[themeVars[j]]));
    setColorMode(theme.colorMode === 'light' ? 'light' : 'dark');
    kleron.theme = theme;
    emit(listeners.theme, theme);
  }

  setColorMode(${MODE});

  var kleron = {
    widgetId: ID,
    theme: null,
    setData: function(data){ post({ type:'widget:setData', widgetId: ID, data: data }); },
    createContextCard: function(payload){ post({ type:'widget:createContextCard', widgetId: ID, payload: payload }); },
    onRefresh: function(cb){ return on(listeners.refresh, cb); },
    onCommand: function(cmd, cb){
      return on(listeners.command[cmd] || (listeners.command[cmd] = []), cb);
    },
    // Replays the current theme, so registering late never misses it.
    onTheme: function(cb){ var off = on(listeners.theme, cb); if (kleron.theme) cb(kleron.theme); return off; },
    request: function(name, args){
      var requestId = ID + ':' + (++seq);
      return new Promise(function(resolve, reject){
        var timer = setTimeout(function(){
          delete pending[requestId];
          reject(new Error('timeout'));
        }, REQUEST_TIMEOUT_MS);
        pending[requestId] = {
          resolve: function(v){ clearTimeout(timer); resolve(v); },
          reject: function(err){ clearTimeout(timer); reject(err); }
        };
        post({ type:'widget:call', widgetId: ID, requestId: requestId, name: name, args: args || {} });
      });
    },
    fs: {
      read: function(path){ return kleron.request('fs.read', { path: path }); },
      write: function(path, text){ return kleron.request('fs.write', { path: path, text: text }); },
      list: function(path){ return kleron.request('fs.list', { path: path || '.' }); }
    },
    settings: {
      get: function(key){ return kleron.request('settings.get', { key: key }); }
    },
    openExternal: function(url){ return kleron.request('shell.openExternal', { url: url }); }
  };

  window.addEventListener('message', function(e){
    if (e.origin !== PARENT) return;
    var msg = e.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'widget:response'){
      var p = pending[msg.requestId];
      if (!p) return;
      delete pending[msg.requestId];
      if (msg.ok){
        var data = msg.data;
        // A capped result (fs.list) keeps its shape and carries the flag.
        if (msg.truncated === true && data && typeof data === 'object') data.truncated = true;
        p.resolve(data);
      }
      else p.reject(new Error(msg.error || 'denied'));
      return;
    }
    if (msg.widgetId !== ID) return;
    if (msg.type === 'host:refresh') emit(listeners.refresh);
    if (msg.type === 'host:command' && typeof msg.command === 'string') emit(listeners.command[msg.command] || [], msg.command);
    if (msg.type === 'host:theme') applyTheme(msg.theme);
  });

  window.kleron = kleron;
  post({ type:'widget:ready', widgetId: ID });
})();`
}

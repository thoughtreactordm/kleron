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
// =============================================================================

/** Generate the SDK JS for a given widget id and the renderer's origin. */
export function widgetSdkSource(id: string, parentOrigin: string): string {
  const ID = JSON.stringify(id)
  const PARENT = JSON.stringify(parentOrigin)
  return `(function(){
  var ID = ${ID};
  var PARENT = ${PARENT};
  var seq = 0;
  var pending = {};
  function post(msg){ parent.postMessage(msg, PARENT); }

  var kleron = {
    widgetId: ID,
    setData: function(data){ post({ type:'widget:setData', widgetId: ID, data: data }); },
    createContextCard: function(payload){ post({ type:'widget:createContextCard', widgetId: ID, payload: payload }); },
    onRefresh: function(cb){ this._refreshCb = cb; },
    onCommand: function(cmd, cb){ this._commandCbs = this._commandCbs || {}; this._commandCbs[cmd] = cb; },
    onTheme: function(cb){ this._themeCb = cb; },
    request: function(name, args){
      var requestId = ID + ':' + (++seq);
      return new Promise(function(resolve, reject){
        pending[requestId] = { resolve: resolve, reject: reject };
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
    openExternal: function(url){ return kleron.request('shell.openExternal', { url: url }); },
    _refreshCb: null,
    _commandCbs: {},
    _themeCb: null
  };

  window.addEventListener('message', function(e){
    if (e.origin !== PARENT) return;
    var msg = e.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'widget:response'){
      var p = pending[msg.requestId];
      if (!p) return;
      delete pending[msg.requestId];
      if (msg.ok) p.resolve(msg.data);
      else p.reject(new Error(msg.error || 'denied'));
      return;
    }
    if (msg.widgetId !== ID) return;
    if (msg.type === 'host:refresh' && kleron._refreshCb) kleron._refreshCb();
    if (msg.type === 'host:command' && kleron._commandCbs[msg.command]) kleron._commandCbs[msg.command]();
    if (msg.type === 'host:theme' && kleron._themeCb) kleron._themeCb(msg.theme);
  });

  window.kleron = kleron;
  post({ type:'widget:ready', widgetId: ID });
})();`
}

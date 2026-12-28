// The `window.kleron` bridge served to external widgets at `kleron-widget://<id>/__kleron.js`. It is
// a different JS world from the renderer's preload `window.kleron`: a widget never receives Node, the
// app preload or `window.kleron.preview`.
//
// The widget id and the renderer's origin are injected at serve time so the SDK posts to the parent
// with an explicit targetOrigin, never '*'. Inbound messages are accepted only from the parent window
// itself (`e.source === parent`), with the origin it posts from (inboundOrigin).
//
// The colour mode is injected at serve time too: an iframe whose `color-scheme` differs from the
// app's paints an opaque canvas, which would flash before the theme arrives.

export function widgetSdkSource(
  id: string,
  parentOrigin: string,
  colorMode: 'light' | 'dark' = 'dark',
  apiVersion: number = 1,
  devMode: boolean = false
): string {
  const ID = JSON.stringify(id)
  const PARENT = JSON.stringify(parentOrigin)
  const INBOUND = JSON.stringify(inboundOrigin(parentOrigin))
  const MODE = JSON.stringify(colorMode)
  const v2 = apiVersion >= 2 ? V2_MEMBERS : ''
  const v3 = apiVersion >= 3 ? V3_MEMBERS : ''
  const dev = devMode ? DEV_MEMBERS : ''
  return `(function(){
  var ID = ${ID};
  var PARENT = ${PARENT};
  var INBOUND = ${INBOUND};
  var seq = 0;
  var pending = {};
  var REQUEST_TIMEOUT_MS = 30000;
  var listeners = { refresh: [], theme: [], command: Object.create(null) };
  var root = document.documentElement;
  var themeVars = [];
  var onHostMessage = null;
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
    request: function(name, args, timeoutMs){
      var requestId = ID + ':' + (++seq);
      var ms = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : REQUEST_TIMEOUT_MS;
      return new Promise(function(resolve, reject){
        var timer = setTimeout(function(){
          delete pending[requestId];
          reject(new Error('timeout'));
        }, ms);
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
    openExternal: function(url){ return kleron.request('shell.openExternal', { url: url }); },
    log: function(){}
  };
${v2}${v3}${dev}

  window.addEventListener('message', function(e){
    // The sender must be the parent window itself, not just share its origin:
    // a file:// parent's origin is the opaque "null" that every sandboxed frame
    // also reports, so the origin alone can't tell the host from a stranger.
    if (e.source !== parent || e.origin !== INBOUND) return;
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
    if (msg.type === 'host:command'){
      var cmd = typeof msg.command === 'string' ? msg.command : (typeof msg.id === 'string' ? msg.id : null);
      if (cmd) emit(listeners.command[cmd] || [], cmd);
    }
    if (msg.type === 'host:theme') applyTheme(msg.theme);
    if (onHostMessage) onHostMessage(msg);
  });

  window.kleron = kleron;
  post({ type:'widget:ready', widgetId: ID });
})();`
}

/**
 * A renderer loaded from a file: URL posts with the opaque origin, serialised "null"; every other
 * parent posts with its own origin. Opaque origins look alike, so the SDK also requires `e.source
 * === parent`.
 */
export function inboundOrigin(parentOrigin: string): string {
  return parentOrigin === 'file://' ? 'null' : parentOrigin
}

/**
 * Model calls go through `request`, and main checks each type id against the manifest. `subscribe`
 * keeps one host subscription per type however many callbacks share it, dropping it with the last
 * callback.
 */
const V2_MEMBERS = `
  var modelListeners = Object.create(null);
  var paramsListeners = [];
  var spaceListeners = [];
  function plainRef(ref){
    return ref && typeof ref === 'object' ? { typeId: ref.typeId, recordId: ref.recordId } : ref;
  }
  kleron.apiVersion = 2;
  kleron.space = null;
  kleron.panel = {
    id: null,
    params: {},
    // Replays the current params, so registering late never misses them.
    onParams: function(cb){ var off = on(paramsListeners, cb); cb(kleron.panel.params); return off; }
  };
  kleron.onSpace = function(cb){ var off = on(spaceListeners, cb); if (kleron.space) cb(kleron.space); return off; };
  kleron.model = {
    types: function(){ return kleron.request('model.types', {}); },
    query: function(q){ return kleron.request('model.query', { query: q }); },
    get: function(ref){ return kleron.request('model.get', { ref: plainRef(ref) }); },
    subscribe: function(typeId, cb){
      var list = modelListeners[typeId];
      if (!list){
        list = modelListeners[typeId] = [];
        kleron.request('model.subscribe', { typeId: typeId }).catch(function(err){ console.error('[kleron]', err); });
      }
      var off = on(list, cb);
      return function(){
        off();
        if (modelListeners[typeId] === list && list.length === 0){
          delete modelListeners[typeId];
          kleron.request('model.unsubscribe', { typeId: typeId }).catch(function(){});
        }
      };
    }
  };
  kleron.select = function(ref){ return kleron.request('select', { ref: plainRef(ref) }); };
  onHostMessage = function(msg){
    if (msg.type === 'host:space'){
      kleron.space = msg.space && typeof msg.space === 'object' ? { id: String(msg.space.id), name: String(msg.space.name) } : null;
      emit(spaceListeners, kleron.space);
    }
    if (msg.type === 'host:params' && msg.panel && typeof msg.panel === 'object'){
      kleron.panel.id = typeof msg.panel.id === 'string' ? msg.panel.id : null;
      kleron.panel.params = msg.panel.params && typeof msg.panel.params === 'object' ? msg.panel.params : {};
      emit(paramsListeners, kleron.panel.params);
    }
    if (msg.type === 'host:model-change' && Array.isArray(msg.changes)){
      var byType = Object.create(null);
      for (var i = 0; i < msg.changes.length; i++){
        var c = msg.changes[i];
        if (c && typeof c.typeId === 'string') (byType[c.typeId] = byType[c.typeId] || []).push(c);
      }
      for (var t in byType) emit(modelListeners[t] || [], byType[t]);
    }
  };
`

/**
 * The apiVersion 3 members, spliced in after the v2 object. Usage snapshots, interactive chat
 * drafts, bounded read-only delegate jobs, and companion backend JSON-RPC calls and events go
 * through the main dispatcher and host bridge.
 */
const V3_MEMBERS = `
  var DELEGATE_AWAIT_TIMEOUT_MS = 135000;
  var BACKEND_CALL_TIMEOUT_MS = 65000;
  var backendEventListeners = Object.create(null);
  var backendStatusListeners = [];
  var lastBackendStatus = null;
  kleron.apiVersion = 3;
  kleron.usage = {
    get: function(brand){ return kleron.request('usage.get', { brand: brand }); },
    getAll: function(){ return kleron.request('usage.getAll', {}); }
  };
  kleron.chat = {
    draft: function(req){
      var payload = req && typeof req === 'object' ? { prompt: req.prompt } : {};
      if (req && typeof req === 'object' && req.contextCards !== undefined) payload.contextCards = req.contextCards;
      return kleron.request('chat.draft', payload);
    }
  };
  kleron.delegate = {
    run: function(req){
      var payload = req && typeof req === 'object' ? { prompt: req.prompt } : {};
      if (req && typeof req === 'object'){
        if (req.taskClass !== undefined) payload.taskClass = req.taskClass;
        if (req.maxTier !== undefined) payload.maxTier = req.maxTier;
        if (req.timeoutSeconds !== undefined) payload.timeoutSeconds = req.timeoutSeconds;
      }
      return kleron.request('delegate.run', payload);
    },
    await: function(jobId){
      return kleron.request('delegate.await', { jobId: jobId }, DELEGATE_AWAIT_TIMEOUT_MS);
    },
    status: function(jobId){
      var payload = jobId !== undefined ? { jobId: jobId } : {};
      return kleron.request('delegate.status', payload);
    },
    cancel: function(jobId){
      return kleron.request('delegate.cancel', { jobId: jobId });
    }
  };
  kleron.backend = {
    call: function(method, args, timeoutMs){
      var payload = { method: method };
      if (args !== undefined) payload.args = args;
      if (typeof timeoutMs === 'number' && timeoutMs > 0) payload.timeoutMs = timeoutMs;
      var reqTimeout = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs + 5000 : BACKEND_CALL_TIMEOUT_MS;
      return kleron.request('backend.call', payload, reqTimeout);
    },
    onEvent: function(event, cb){
      if (typeof event !== 'string' || !event || typeof cb !== 'function') return function(){};
      var list = backendEventListeners[event] || (backendEventListeners[event] = []);
      return on(list, cb);
    },
    status: function(){
      return kleron.request('backend.status', {}).then(function(s){
        if (s && typeof s === 'object') lastBackendStatus = s;
        return s;
      });
    },
    onStatus: function(cb){
      if (typeof cb !== 'function') return function(){};
      var off = on(backendStatusListeners, cb);
      if (lastBackendStatus) { try { cb(lastBackendStatus); } catch (err) { console.error('[kleron]', err); } }
      return off;
    }
  };
  var prevV2HostMessage = onHostMessage;
  onHostMessage = function(msg){
    if (prevV2HostMessage) prevV2HostMessage(msg);
    if (msg.type === 'host:backend-event' && typeof msg.event === 'string'){
      emit(backendEventListeners[msg.event] || [], msg.payload);
    }
    if (msg.type === 'host:backend-status' && msg.status && typeof msg.status === 'object'){
      lastBackendStatus = msg.status;
      emit(backendStatusListeners, msg.status);
      emit(backendEventListeners['backend:status'] || [], msg.status);
    }
  };
`

/**
 * Dev mode only: format console arguments so main's console capture reads
 * them, and make `kleron.log` write to the console.
 */
const DEV_MEMBERS = `
  function fmt(v){
    if (typeof v === 'string') return v;
    if (v instanceof Error) return v.stack || String(v);
    try { var json = JSON.stringify(v); return json === undefined ? String(v) : json; }
    catch (err) { return String(v); }
  }
  ['log', 'info', 'warn', 'error', 'debug'].forEach(function(level){
    var original = console[level];
    if (typeof original !== 'function') return;
    console[level] = function(){
      var args = [];
      for (var i = 0; i < arguments.length; i++) args.push(fmt(arguments[i]));
      return original.apply(console, args);
    };
  });
  kleron.log = function(){ console.log.apply(console, arguments); };
  kleron.devMode = true;
`

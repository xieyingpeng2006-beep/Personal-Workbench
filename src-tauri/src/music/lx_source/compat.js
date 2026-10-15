(function (emit, poll, now, cryptoApi, codec, config, diagnostics) {
  'use strict';
  const parse = JSON.parse, stringify = JSON.stringify;
  const {inited:markInited,error:reportError,console:reportConsole,consoleEnabled} = diagnostics;
  const text = String, slice = Function.prototype.call.bind(String.prototype.slice);
  let reported = false;
  function report(cause) {
    if (reported) return;
    reported = true;
    let name = 'ThrownValue', message = '', stack = '';
    // Broken error getters must not replace the original fixed IPC error code.
    try { if (typeof cause?.name === 'string') name = slice(cause.name,0,64); } catch {}
    try { message = slice(typeof cause?.message === 'string' ? cause.message : text(cause),0,512); } catch { message = 'Unreadable exception'; }
    try { if (typeof cause?.stack === 'string') stack = slice(cause.stack,0,2048); } catch {}
    try { reportError(name,message,stack); } catch {}
  }
  const requests = new Map(), timers = new Map();
  let sequence = 0, timerId = 0, initialized = false, handler, search, sources;
  let launched = false, done = false, result, error;
  const fail = code => { error = code; done = true; };
  function request(url, options, callback) {
    if (typeof options === 'function') { callback = options; options = {}; }
    options ??= {};
    // Preserve the previous diagnostic Promise helper as a nonstandard overload.
    if (callback === undefined) return new Promise((resolve, reject) => {
      request(url, options, (err, response) => err ? reject(err) : resolve(response.body));
    });
    if (typeof url !== 'string' || typeof callback !== 'function') throw Error('invalid_request');
    if (++sequence > 8) throw Error('request_limit');
    const id = sequence;
    const method = String(options.method || 'GET').toUpperCase();
    const headers = { ...(options.headers || {}) };
    let body = options.body;
    if (options.formData !== undefined) throw new TypeError('Unsupported API: lx.request options.formData');
    if (options.form !== undefined) {
      if (body !== undefined) throw Error('invalid_request');
      body = Object.entries(options.form).map(([k,v]) => encodeURIComponent(k)+'='+encodeURIComponent(String(v))).join('&');
      headers['content-type'] = 'application/x-www-form-urlencoded';
    }
    if (body !== undefined && typeof body !== 'string') throw Error('invalid_body');
    // Retain the plugin call site: a later HTTP callback otherwise has only drive's stack.
    const callsite = new Error('lx.request');
    const blockedHeaders = Object.keys(headers).filter(key => !['accept','content-type','referer','user-agent','x-request-key'].includes(key.toLowerCase()));
    requests.set(id, {callback, stack:callsite.stack, blockedHeaders});
    emit(stringify({sequence:id,url,options:{method,headers,body,timeout:options.timeout}}));
    return () => { if (requests.delete(id)) emit(stringify({cancel:id})); };
  }
  const buffer = Object.freeze({
    from(value, format='utf8') {
      if (Array.isArray(value) || value instanceof Uint8Array) {
        if (value.length > 262144) throw Error('buffer_limit');
        return Uint8Array.from(value);
      }
      if (typeof value !== 'string') throw Error('invalid_buffer');
      return Uint8Array.from(parse(codec('from',value,format)));
    },
    bufToString(value, format='utf8') {
      if (!value || value.length > 262144) throw Error('buffer_limit');
      return codec('to',stringify(Array.from(value)),format);
    },
  });
  Object.defineProperty(globalThis,'lx',{value:Object.freeze({
    version:'2.0.0', env:'desktop', currentScriptInfo:Object.freeze(config.metadata),
    EVENT_NAMES:Object.freeze({inited:'inited',request:'request',updateAlert:'updateAlert'}),
    on(event, fn) { if(event!=='request'||typeof fn!=='function'||handler) throw Error('invalid_handler'); handler=fn; },
    send(event, data) {
      if(event==='updateAlert') return; // never opens a URL or installs an update
      if(event!=='inited'||initialized||!data||data.status===false) throw Error('init_error');
      initialized=true; sources=data.sources; markInited();
    },
    request,
    wb:Object.freeze({version:1,registerSearch(fn){if(search||typeof fn!=='function')throw Error('invalid_handler');search=fn;}}),
    utils:Object.freeze({buffer,crypto:cryptoApi,zlib:Object.freeze({})}),
  }),writable:false,configurable:false});
  // Bounded developer milestones, never recursively serialize plugin objects.
  const descriptor = Object.getOwnPropertyDescriptor;
  const ErrorCtor = Error;
  let consoleCount = 0;
  function consoleValue(value) {
    if (typeof value === 'string') return value.length > 256 ? '[long string omitted]' : value;
    if (value === null || ['number','boolean','undefined'].includes(typeof value)) return text(value);
    // API response status is useful; bodies, musicInfo, getters and toJSON are not inspected.
    let status = '';
    try {
      for (const key of ['code','statusCode']) {
        const field = descriptor(value,key);
        if (field && typeof field.value === 'number') status += ' '+key+'='+text(field.value);
      }
    } catch {}
    return '[object omitted'+status+']';
  }
  function consoleWrite(level,args) {
    if (!consoleEnabled || consoleCount >= 32) return;
    if (level === 'assert' && args[0]) return;
    consoleCount++;
    try {
      const message = args.slice(level === 'assert' ? 1 : 0,8).map(consoleValue).join(' ');
      // Redact before truncation so a credential marker cannot be separated from its value.
      const safe = /cookie|authorization|api[_-]?key|x-request-key|password|token|bearer|secret/i.test(message)
        ? '[redacted credential detail]'
        : message.replace(/\S*:\/\/\S*/g,'[url omitted]');
      reportConsole(level,slice(safe,0,512),slice(new ErrorCtor().stack || '',0,2048));
    } catch {} // Logging must not change source execution.
  }
  Object.defineProperty(globalThis,'console',{value:Object.freeze(Object.fromEntries(
    ['log','warn','error','info','debug','trace','dir','dirxml','table','assert','clear',
      'group','groupCollapsed','groupEnd','count','countReset','time','timeLog','timeEnd']
      .map(name=>[name,(...args)=>consoleWrite(name,args)]))) });
  globalThis.setTimeout = (fn, delay=0, ...args) => {
    if(typeof fn!=='function'||timers.size>=32) throw Error('timer_limit');
    const id=++timerId; timers.set(id,{at:now()+Math.max(0,Math.min(15000,Number(delay)||0)),fn,args});return id;
  };
  globalThis.clearTimeout = id => timers.delete(id);
  function drive() {
    try {
      for (const reply of parse(poll())) {
        const pending=requests.get(reply.sequence); if(!pending) continue;
        requests.delete(reply.sequence);
        let body=reply.body;
        if(reply.headers?.['content-type']?.toLowerCase().includes('json') && body) {
          try {body=parse(body);} catch (cause) {report(cause);throw Error('http_json');}
        }
        let failure = null;
        if (reply.error) {
          failure = new Error(reply.error);
          if (reply.error === 'header_forbidden' && pending.blockedHeaders.length) {
            failure.name = 'UnsupportedAPIError';
            // Header names only; values may be secrets. Bound and sanitize even names.
            const names = pending.blockedHeaders.slice(0,8).map(key => /^[a-z0-9-]{1,40}$/i.test(key) ? key : '[invalid header name]');
            failure.message = 'Unsupported API: lx.request headers ' + names.join(', ') + ' (header_forbidden)';
          }
          failure.stack = pending.stack;
        }
        pending.callback(failure, {statusCode:reply.status,headers:reply.headers,body}, body);
      }
      for(const [id,timer] of Array.from(timers)) if(timer.at<=now()) {
        timers.delete(id);timer.fn(...timer.args);
      }
      if(initialized && !launched) {
        launched=true;
        if(!handler) return stringify({error:'init_error'});
        const op=config.operation;
        if(op.kind==='probe') {result={sources,extensions:search?['wb.search.v1']:[]};done=true;}
        else {
          if(!sources || !Object.hasOwn(sources,op.catalog)) return stringify({error:'unsupported_capability'});
          if(op.kind==='search' && !search) return stringify({error:'unsupported_capability'});
          if(op.kind==='resolve' && (!sources[op.catalog].actions?.includes('musicUrl') ||
              (op.catalog!=='local' && !sources[op.catalog].qualitys?.includes(op.quality)))) return stringify({error:'unsupported_capability'});
          const pending = op.kind==='search' ? search({source:op.catalog,query:op.query,cursor:op.cursor}) :
            handler({source:op.catalog,action:'musicUrl',info:{type:op.catalog==='local'?null:op.quality,musicInfo:op.music_info}});
          if(!pending || typeof pending.then!=='function') return stringify({error:'invalid_result'});
          Promise.resolve(pending).then(value=>{result=value;done=true;},cause=>{report(cause);fail('script_error');});
        }
      }
      if(done) return stringify(error ? {error} : {result});
      return '';
    } catch (cause) { report(cause);return stringify({error:initialized?'script_error':'init_error'}); }
  }
  return {drive,report};
})

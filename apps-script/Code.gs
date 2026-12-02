/**
 * EIM Results Grapher – photo reader.
 * The page (https://tadosolutions.github.io/results-grapher/) posts a photo of a results table;
 * this reads it with Gemini and returns the tables as JSON. Nothing is stored.
 * It also passes a graph from a student's phone to their laptop: the phone sends its table data ('put') and gets a
 * 5-character code; the laptop sends the code ('get'). The data sits in the script cache for 20 minutes only.
 *
 * Setup (Project Settings → Script properties):
 *   GEMINI_API_KEY  key from https://aistudio.google.com/apikey   (required, never put it in the page)
 *   GEMINI_MODEL    optional; tried first. Otherwise the MODELS list below is tried in order and the first one that answers is remembered
 *   PER_MINUTE      optional, max photos per minute for everyone together (default 20)
 * Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone.
 */
// Current Gemini models, best fit for reading tables first (Google limits the 2.5 models to older projects since Sept 2026).
var MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3-flash-preview', 'gemini-2.5-flash'];

function doGet() {
  return json_({ ok: true, service: 'EIM Results Grapher photo reader' });
}

function doPost(e) {
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (req.action === 'put' || req.action === 'get') return handoff_(req);
    if (req.action !== 'ocr') return json_({ ok: false, error: 'bad_action' });

    var image = String(req.image || '');
    if (!image || image.length > 6000000 || !/^[A-Za-z0-9+/=]+$/.test(image)) return json_({ ok: false, error: 'bad_image' });
    var mime = /^image\/(jpeg|png|webp)$/.test(req.mime) ? req.mime : 'image/jpeg';
    var name = String(req.name || 'instrumentation practical').slice(0, 120);
    var cols = (Array.isArray(req.cols) ? req.cols : []).slice(0, 20).map(function (c) { return String(c).slice(0, 60); });

    var props = PropertiesService.getScriptProperties();
    var key = props.getProperty('GEMINI_API_KEY');
    if (!key) return json_({ ok: false, error: 'no_key' });
    var perMinute = Number(props.getProperty('PER_MINUTE')) || 20;

    // shared limit so a busy class can't run up the Gemini quota
    var cache = CacheService.getScriptCache(), slot = 'n' + Math.floor(Date.now() / 60000);
    var used = Number(cache.get(slot) || 0);
    if (used >= perMinute) return json_({ ok: false, error: 'busy' });
    cache.put(slot, String(used + 1), 120);

    var parts = [{ text: prompt_(name, cols) }, { inline_data: { mime_type: mime, data: image } }];
    var tried = {}, list = [cache.get('model'), props.getProperty('GEMINI_MODEL')].concat(MODELS).filter(function (m) { if (!m || tried[m]) return false; tried[m] = 1; return true; });
    var last = 'no_model';
    for (var i = 0; i < list.length; i++) {
      var r = gemini_(list[i], key, parts, true);
      if (r.code === 400) r = gemini_(list[i], key, parts, false);   // model that rejects the JSON schema: ask for JSON in words only
      if (r.code === 429 || r.code === 503) return json_({ ok: false, error: 'busy' });
      if (r.code === 404 || r.code === 400 || r.code === 403) { last = 'gemini_' + r.code; continue; }
      if (r.code !== 200) return json_({ ok: false, error: 'gemini_' + r.code });
      cache.put('model', list[i], 21600);
      var text = r.text.replace(/^```(?:json)?\s*|\s*```$/g, '');
      var parsed = JSON.parse(text || '{}');
      return json_({ ok: true, tables: clean_(parsed.tables), model: list[i] });
    }
    return json_({ ok: false, error: last });
  } catch (err) {
    return json_({ ok: false, error: 'server' });
  }
}

/* Phone → laptop hand-off through the script cache (20 minutes, never written to Drive). */
var CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no 0/O, 1/I/L
function handoff_(req) {
  var cache = CacheService.getScriptCache(), minute = Math.floor(Date.now() / 60000);
  var slot = (req.action === 'put' ? 'p' : 'g') + minute, used = Number(cache.get(slot) || 0);
  if (used >= (req.action === 'put' ? 60 : 120)) return json_({ ok: false, error: 'busy' });
  cache.put(slot, String(used + 1), 120);
  if (req.action === 'put') {
    var data = String(req.data || '');
    if (!data || data.length > 90000) return json_({ ok: false, error: 'bad_data' });
    var code = '';
    for (var t = 0; t < 6; t++) {
      code = ''; for (var i = 0; i < 5; i++) code += CODE_CHARS.charAt(Math.floor(Math.random() * CODE_CHARS.length));
      if (!cache.get('x' + code)) break;
    }
    cache.put('x' + code, data, 1200);
    return json_({ ok: true, code: code, minutes: 20 });
  }
  var c = String(req.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length !== 5) return json_({ ok: false, error: 'bad_code' });
  var d = cache.get('x' + c);
  return d ? json_({ ok: true, data: d }) : json_({ ok: false, error: 'not_found' });
}

function gemini_(model, key, parts, schema) {
  var cfg = { temperature: 0, responseMimeType: 'application/json' };
  if (schema) cfg.responseSchema = SCHEMA;
  var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
    method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key },
    payload: JSON.stringify({ contents: [{ role: 'user', parts: parts }], generationConfig: cfg }), muteHttpExceptions: true
  });
  var code = res.getResponseCode(), text = '';
  if (code === 200) {
    var out = JSON.parse(res.getContentText());
    var ps = (out.candidates && out.candidates[0] && out.candidates[0].content && out.candidates[0].content.parts) || [];
    text = ps.filter(function (p) { return !p.thought; }).map(function (p) { return p.text || ''; }).join('');
  }
  return { code: code, text: text };
}

/* The same reading rules the page used with Claude. */
function prompt_(name, cols) {
  return "This image is a photo or screenshot of an apprentice's instrumentation practical results sheet (assessment: " + name + "). " +
    "The sheet's results table normally has these " + cols.length + " columns, in this order: " + cols.join(' | ') + ". " +
    "Read every results table in the image exactly as written, handwriting included, and include every column even if it will not be graphed. " +
    "If there are separate As Found and As Left tables, return both. " +
    "If a table matches the columns above, use those exact names as headers in that order and put \"\" in any blank cell; otherwise use the headers as written. " +
    "Return only JSON: {\"tables\":[{\"name\":\"AS FOUND or AS LEFT or Results\",\"headers\":[\"...\"],\"rows\":[[\"0\",\"3.79\"]]}]}. " +
    "Rows hold the cell text without units, numbers as written, one value per column.";
}

var SCHEMA = {
  type: 'OBJECT',
  properties: {
    tables: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          headers: { type: 'ARRAY', items: { type: 'STRING' } },
          rows: { type: 'ARRAY', items: { type: 'ARRAY', items: { type: 'STRING' } } }
        },
        required: ['headers', 'rows']
      }
    }
  },
  required: ['tables']
};

/* Only plain, short text goes back to the page. */
function clean_(tables) {
  if (!Array.isArray(tables)) return [];
  var s = function (v, n) { return String(v == null ? '' : v).slice(0, n); };
  return tables.slice(0, 6).map(function (t) {
    return {
      name: s(t && t.name, 40),
      headers: (Array.isArray(t && t.headers) ? t.headers : []).slice(0, 20).map(function (h) { return s(h, 60); }),
      rows: (Array.isArray(t && t.rows) ? t.rows : []).slice(0, 60).map(function (r) {
        return (Array.isArray(r) ? r : []).slice(0, 20).map(function (c) { return s(c, 30); });
      })
    };
  }).filter(function (t) { return t.rows.length; });
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

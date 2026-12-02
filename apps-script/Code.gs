/**
 * EIM Results Grapher – photo reader.
 * The page (https://tadosolutions.github.io/results-grapher/) posts a photo of a results table;
 * this reads it with Gemini and returns the tables as JSON. Nothing is stored.
 *
 * Setup (Project Settings → Script properties):
 *   GEMINI_API_KEY  key from https://aistudio.google.com/apikey   (required, never put it in the page)
 *   GEMINI_MODEL    optional, default below; change it if Google retires the model
 *   PER_MINUTE      optional, max photos per minute for everyone together (default 20)
 * Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone.
 */
var DEFAULT_MODEL = 'gemini-2.5-flash';

function doGet() {
  return json_({ ok: true, service: 'EIM Results Grapher photo reader' });
}

function doPost(e) {
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (req.action !== 'ocr') return json_({ ok: false, error: 'bad_action' });

    var image = String(req.image || '');
    if (!image || image.length > 6000000 || !/^[A-Za-z0-9+/=]+$/.test(image)) return json_({ ok: false, error: 'bad_image' });
    var mime = /^image\/(jpeg|png|webp)$/.test(req.mime) ? req.mime : 'image/jpeg';
    var name = String(req.name || 'instrumentation practical').slice(0, 120);
    var cols = (Array.isArray(req.cols) ? req.cols : []).slice(0, 20).map(function (c) { return String(c).slice(0, 60); });

    var props = PropertiesService.getScriptProperties();
    var key = props.getProperty('GEMINI_API_KEY');
    if (!key) return json_({ ok: false, error: 'no_key' });
    var model = props.getProperty('GEMINI_MODEL') || DEFAULT_MODEL;
    var perMinute = Number(props.getProperty('PER_MINUTE')) || 20;

    // shared limit so a busy class can't run up the Gemini quota
    var cache = CacheService.getScriptCache(), slot = 'n' + Math.floor(Date.now() / 60000);
    var used = Number(cache.get(slot) || 0);
    if (used >= perMinute) return json_({ ok: false, error: 'busy' });
    cache.put(slot, String(used + 1), 120);

    var body = {
      contents: [{ role: 'user', parts: [{ text: prompt_(name, cols) }, { inline_data: { mime_type: mime, data: image } }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA }
    };
    var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
      method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key },
      payload: JSON.stringify(body), muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    if (code === 429 || code === 503) return json_({ ok: false, error: 'busy' });
    if (code !== 200) return json_({ ok: false, error: 'gemini_' + code });

    var out = JSON.parse(res.getContentText());
    var parts = (out.candidates && out.candidates[0] && out.candidates[0].content && out.candidates[0].content.parts) || [];
    var text = parts.map(function (p) { return p.text || ''; }).join('');
    var parsed = JSON.parse(text || '{}');
    return json_({ ok: true, tables: clean_(parsed.tables) });
  } catch (err) {
    return json_({ ok: false, error: 'server' });
  }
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

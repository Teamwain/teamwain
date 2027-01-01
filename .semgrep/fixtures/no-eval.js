// ruleid: no-eval
eval(location.hash);
// ruleid: no-eval
new Function(location.hash);
// ok: no-eval
eval("1 + 1");
// ok: no-eval
JSON.parse(location.hash);
